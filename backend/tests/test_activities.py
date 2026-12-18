"""Walk / run / cycle anywhere: measured by the server, fair leaderboards. PU places from OpenStreetMap."""
import math

from fastapi.testclient import TestClient

from app.api import places
from app.main import app

ADMIN = {"X-Admin-Key": "change-me-admin"}


def route(speed_ms: float, seconds: int, *, step_s: int = 2, acc: float = 6, mocked: bool = False, t0: int = 1_800_000_000_000):
    """A straight line heading north at a steady speed, one GPS point every step_s seconds."""
    pts = []
    for i in range(0, seconds + 1, step_s):
        pts.append({"lat": 30.75 + (speed_ms * i) / 110574, "lng": 76.76, "ts": t0 + i * 1000, "accuracy": acc, "mocked": mocked})
    return pts


def login(c, name):
    return {"Authorization": f"Bearer {c.post('/auth/dev', json={'name': name}).json()['token']}"}


def test_a_ride_is_measured_by_the_server():
    with TestClient(app) as c:
        h = login(c, "Rider")
        r = c.post("/activities", json={"type": "cycle", "points": route(5.0, 600)}, headers=h)
        assert r.status_code == 200, r.text
        a = r.json()
        assert abs(a["distance_m"] - 3000) < 40 and a["duration_s"] == 600 and not a["flagged"]
        assert abs(a["avg_speed_ms"] - 5.0) < 0.2 and 195 <= a["avg_pace_s_per_km"] <= 205
        assert 2 <= len(a["route"]) <= 300 and "user_id" not in a
        mine = c.get("/activities/me", headers=h).json()
        assert len(mine) == 1 and "route" not in mine[0]
        one = c.get(f"/activities/{a['id']}", headers=h).json()
        assert one["route"][0][0] == a["route"][0][0]
        assert c.get(f"/activities/{a['id']}", headers=login(c, "Other")).status_code == 404   # your own only
        assert c.get("/activities/nonsense", headers=h).status_code == 404


def test_a_car_ride_is_not_a_run_and_fake_gps_is_flagged():
    with TestClient(app) as c:
        h = login(c, "Cheater")
        car = c.post("/activities", json={"type": "run", "points": route(15.0, 300)}, headers=h).json()
        assert car["flagged"] and "vehicle" in car["flag_reason"]
        fake = c.post("/activities", json={"type": "walk", "points": route(1.4, 300, mocked=True)}, headers=h).json()
        assert fake["flagged"] and "fake" in fake["flag_reason"]
        ok = c.post("/activities", json={"type": "run", "points": route(3.0, 300)}, headers=h).json()
        assert not ok["flagged"]


def test_standing_still_and_bad_input_are_not_counted():
    with TestClient(app) as c:
        h = login(c, "Still")
        still = [{"lat": 30.75 + (i % 3) * 1e-5, "lng": 76.76, "ts": 1_800_000_000_000 + i * 2000, "accuracy": 10} for i in range(60)]
        a = c.post("/activities", json={"type": "walk", "points": still}, headers=h).json()
        assert a["distance_m"] < 5                                     # GPS jitter isn't distance
        assert c.post("/activities", json={"type": "run", "points": route(3, 10)}, headers=h).status_code == 422     # too short
        assert c.post("/activities", json={"type": "swim", "points": route(3, 60)}, headers=h).status_code == 422
        assert c.post("/activities", json={"type": "run", "points": route(3, 60)}).status_code in (401, 403)        # needs login
        noisy = route(3, 120, acc=90)                                   # every point too inaccurate
        assert c.post("/activities", json={"type": "run", "points": noisy}, headers=h).status_code == 422


def test_separate_leaderboards_per_activity():
    with TestClient(app) as c:
        a, b = login(c, "Asha"), login(c, "Bala")
        c.post("/activities", json={"type": "run", "points": route(3.0, 600)}, headers=a)            # 1.8 km
        c.post("/activities", json={"type": "run", "points": route(3.0, 300)}, headers=b)            # 0.9 km
        c.post("/activities", json={"type": "cycle", "points": route(6.0, 600)}, headers=b)          # 3.6 km
        c.post("/activities", json={"type": "run", "points": route(15.0, 300)}, headers=b)           # vehicle: left out
        run = c.get("/leaderboards?metric=act_run", headers=a).json()
        assert [r["name"] for r in run] == ["Asha", "Bala"] and abs(run[0]["value"] - 1800) < 30
        cyc = c.get("/leaderboards?metric=act_cycle", headers=a).json()
        assert [r["name"] for r in cyc] == ["Bala"]
        assert c.get("/leaderboards?metric=act_walk", headers=a).json() == []


# ---------------------------------------------------------------- PU places

OVERPASS = {"elements": [
    {"type": "node", "id": 1, "lat": 30.7600, "lon": 76.7655, "tags": {"name": "Student Centre", "amenity": "cafe"}},
    {"type": "way", "id": 2, "center": {"lat": 30.7585, "lon": 76.7660}, "tags": {"name": "Hostel No. 7", "building": "dormitory"}},
    {"type": "node", "id": 3, "lat": 30.7466, "lon": 76.7589, "tags": {"name": "UIET Main Block", "building": "university"}},
    {"type": "node", "id": 4, "lat": 30.7600, "lon": 76.7655, "tags": {"name": "Student Centre", "amenity": "cafe"}},        # duplicate
    {"type": "node", "id": 5, "lat": 30.7900, "lon": 76.8000, "tags": {"name": "Somewhere Far", "amenity": "cafe"}},        # outside PU
    {"type": "node", "id": 6, "lat": 30.7590, "lon": 76.7650, "tags": {"amenity": "bank"}},                                  # no name
    {"type": "way", "id": 7, "center": {"lat": 30.7610, "lon": 76.7640}, "tags": {"name": "Central Library", "amenity": "library"}},
    {"type": "node", "id": 8, "lat": 30.7605, "lon": 76.7645, "tags": {"name": "Sports Complex", "leisure": "sports_centre"}},
]}


def test_pu_places_are_parsed_classified_and_cached(monkeypatch):
    items = places.parse(OVERPASS)
    assert [(p["name"], p["kind"], p["area"]) for p in items] == [
        ("Central Library", "library", "Sector 14"), ("Hostel No. 7", "hostel", "Sector 14"),
        ("Sports Complex", "sports", "Sector 14"), ("Student Centre", "food", "Sector 14"), ("UIET Main Block", "department", "Sector 25")]
    calls = []

    async def fake():
        calls.append(1)
        return OVERPASS
    monkeypatch.setattr(places, "fetch_overpass", fake)
    with TestClient(app) as c:
        h = login(c, "Searcher")
        assert c.get("/places/pu").status_code in (401, 403)
        out = c.get("/places/pu", headers=h).json()
        assert out["count"] == 5 and out["items"][0]["name"] == "Central Library"
        c.get("/places/pu", headers=h)
        assert len(calls) == 1                                          # second request came from the cache
        assert c.post("/places/pu/refresh").status_code == 422
        assert c.post("/places/pu/refresh", headers=ADMIN).json()["count"] == 5 and len(calls) == 2


def test_old_places_are_served_when_openstreetmap_is_down(monkeypatch):
    from datetime import timedelta
    from fastapi import HTTPException

    async def ok():
        return OVERPASS

    async def down():
        raise HTTPException(503, "busy")
    monkeypatch.setattr(places, "fetch_overpass", ok)
    with TestClient(app) as c:
        h = login(c, "Searcher")
        c.get("/places/pu", headers=h)
        monkeypatch.setattr(places, "MAX_AGE", timedelta(seconds=0))   # everything is now "old"
        monkeypatch.setattr(places, "fetch_overpass", down)
        assert c.get("/places/pu", headers=h).json()["count"] == 5      # old list, not an error
    monkeypatch.setattr(places, "MAX_AGE", timedelta(days=7))
    with TestClient(app) as c2:                                          # nothing cached yet and the server is down
        assert c2.get("/places/pu", headers=login(c2, "New")).status_code == 503


def test_battery_is_shown_only_when_the_runner_opted_in():
    """Snapchat-style: others see your battery % on the live ground, but only if you turned it on."""
    import json

    from app.geo.ground import Ground, GroundConfig
    from tests.sim import simulate_run

    ground = Ground(GroundConfig())
    pings = simulate_run(ground, ground.tracks["track400"], speed_ms=4.0, laps=0.2)
    pts = [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts} for p in pings]

    def seen_by_viewer(c, token):
        lat, lng = ground.proj.to_latlng(0, -36.8 - 15)
        with c.websocket_connect(f"/ws/live?token={token}") as ws:
            ws.send_text(json.dumps({"type": "viewer_location", "lat": lat, "lng": lng, "accuracy": 8}))
            while (msg := json.loads(ws.receive_text()))["type"] != "positions":
                pass
            return msg["runners"][0]

    with TestClient(app) as c:
        h = login(c, "Battery Runner")
        vtoken = c.post("/auth/dev", json={"name": "Viewer"}).json()["token"]
        run_id = c.post("/runs/start", headers=h).json()["id"]

        c.post(f"/runs/{run_id}/points", json={"points": pts[:20], "battery": 64, "charging": False}, headers=h)
        assert seen_by_viewer(c, vtoken)["battery_pct"] is None          # off by default

        assert c.patch("/me/privacy", json={"show_battery": True}, headers=h).status_code == 200
        assert c.get("/me", headers=h).json()["privacy"] == {"show_live": True, "show_battery": True}
        c.post(f"/runs/{run_id}/points", json={"points": pts[20:40], "battery": 63, "charging": True}, headers=h)
        r = seen_by_viewer(c, vtoken)
        assert r["battery_pct"] == 63 and r["charging"] is True

        assert c.post(f"/runs/{run_id}/points", json={"points": pts[40:41], "battery": 150}, headers=h).status_code == 422
