import pytest
from fastapi.testclient import TestClient

from app.geo.ground import Ground, GroundConfig
from app.main import app
from tests.sim import simulate_run

GROUND = Ground(GroundConfig())


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def login(client, name):
    data = client.post("/auth/dev", json={"name": name}).json()
    return data["user"]["id"], {"Authorization": f"Bearer {data['token']}"}


def add_token(client, h, n):
    r = client.post("/me/push-token", json={"token": f"ExponentPushToken[device{n}]"}, headers=h)
    assert r.status_code == 200


def sent(client):
    return client.app.state.notifier.sender.sent


def do_run(client, h, speed=4.0, laps=1.05, seed=1):
    run_id = client.post("/runs/start", headers=h).json()["id"]
    pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=speed, laps=laps, seed=seed)
    for i in range(0, len(pings), 50):
        client.post(f"/runs/{run_id}/points", headers=h, json={
            "points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts} for p in pings[i:i + 50]]})
    return run_id, client.post(f"/runs/{run_id}/end", headers=h).json()


def test_push_token_validation_and_prefs(client):
    _, h = login(client, "Aman")
    assert client.post("/me/push-token", json={"token": "not-a-token"}, headers=h).status_code == 422
    add_token(client, h, 1)
    me = client.patch("/me/notifications", json={"competition": False}, headers=h).json()
    assert me["notify"] == {"ground_activity": True, "competition": False, "social": True}


def test_run_started_notifies_others_once(client):
    aman, h_aman = login(client, "Aman")
    _, h_simran = login(client, "Simran")
    _, h_riya = login(client, "Riya")
    add_token(client, h_aman, 1)
    add_token(client, h_simran, 2)
    add_token(client, h_riya, 3)
    client.patch("/me/notifications", json={"ground_activity": False}, headers=h_riya)

    client.post("/runs/start", headers=h_aman)
    msgs = sent(client)
    assert [m["to"] for m in msgs] == ["ExponentPushToken[device2]"]          # not Aman himself, not Riya (opted out)
    assert msgs[0]["title"] == "Aman is running at the ground"
    assert msgs[0]["data"]["type"] == "run_started"
    assert msgs[0]["data"]["user_id"] == aman          # tapping it follows Aman on the 3D ground

    client.post("/runs/start", headers=h_aman)          # same active run again: no repeat
    assert len(sent(client)) == 1


def test_ghost_runner_not_announced(client):
    _, h_ghost = login(client, "Ghost")
    _, h_other = login(client, "Other")
    add_token(client, h_other, 9)
    client.patch("/me/privacy", json={"show_live": False}, headers=h_ghost)
    client.post("/runs/start", headers=h_ghost)
    assert sent(client) == []


def test_overtaken_notification(client):
    _, h_simran = login(client, "Simran")
    _, h_aman = login(client, "Aman")
    _, h_slow = login(client, "Slow")
    add_token(client, h_simran, 1)
    add_token(client, h_slow, 2)
    client.patch("/me/notifications", json={"ground_activity": False}, headers=h_simran)
    client.patch("/me/notifications", json={"ground_activity": False}, headers=h_slow)

    do_run(client, h_slow, speed=3.0, seed=3)      # 400 m in ~133 s
    do_run(client, h_simran, speed=4.0, seed=1)    # ~100 s: beats Slow
    first = [m for m in sent(client) if m["data"]["type"] == "overtaken"]
    assert [m["to"] for m in first] == ["ExponentPushToken[device2]"]
    assert first[0]["title"] == "Simran just beat your 400 m time"

    sent(client).clear()
    do_run(client, h_aman, speed=5.0, seed=2)      # ~80 s: beats both
    targets = sorted(m["to"] for m in sent(client) if m["data"]["type"] == "overtaken")
    assert targets == ["ExponentPushToken[device1]", "ExponentPushToken[device2]"]
    assert "Take it back" in sent(client)[0]["body"]


def test_splits_endpoint(client):
    _, h = login(client, "Splits")
    run_id, done = do_run(client, h, speed=4.0, laps=2.05)
    data = client.get(f"/runs/{run_id}/splits", headers=h).json()
    assert data["split_m"] == 200
    full = [s for s in data["splits"] if not s.get("partial")]
    assert len(full) == 4
    for s in full:
        assert s["time_s"] == pytest.approx(50, abs=4)          # 200 m at 4 m/s
    assert len(data["laps"]) == 2
    assert len(data["path"]) > 50
    paces = [p["pace_s_per_km"] for p in data["pace"] if p["pace_s_per_km"]]
    assert sum(paces) / len(paces) == pytest.approx(250, abs=20)
    km = client.get(f"/runs/{run_id}/splits?split_m=400", headers=h).json()
    assert km["split_m"] == 400 and len([s for s in km["splits"] if not s.get("partial")]) == 2


def test_google_login(client, monkeypatch):
    from google.oauth2 import id_token

    def fake_verify(token, request):
        if token != "good":
            raise ValueError("bad")
        return {"sub": "g-123", "aud": "test-web-client.apps.googleusercontent.com",
                "given_name": "Ricky", "email": "ricky@example.com"}

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)
    assert client.post("/auth/google", json={"id_token": "bad"}).status_code == 401
    first = client.post("/auth/google", json={"id_token": "good"}).json()
    second = client.post("/auth/google", json={"id_token": "good"}).json()
    assert first["user"]["id"] == second["user"]["id"]            # same account on every login
    assert first["user"]["name"] == "Ricky" and first["user"]["google"] is True
