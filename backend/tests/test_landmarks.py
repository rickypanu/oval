import io
import math
import random

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import get_settings
from app.geo.ground import Ground, GroundConfig
from app.geo.landmarks import Landmark, fit_from_walk, min_area_rect
from app.geo.osm import osm_to_landmarks
from app.geo.projection import LocalProjector
from app.main import app

LAT0, LNG0 = 30.7610, 76.7680


def rect_walk(cx_e, cy_n, angle_deg, length, width, step=2.0, noise=0.0, seed=1):
    """GPS points from walking around a rectangle (east/north metres from LAT0/LNG0)."""
    rng = random.Random(seed)
    proj = LocalProjector(LAT0, LNG0, 0.0)
    a = math.radians(angle_deg)
    c, s = math.cos(a), math.sin(a)
    corners = [(-length / 2, -width / 2), (length / 2, -width / 2), (length / 2, width / 2), (-length / 2, width / 2)]
    pts = []
    for i in range(4):
        (u0, v0), (u1, v1) = corners[i], corners[(i + 1) % 4]
        n = int(math.dist((u0, v0), (u1, v1)) / step)
        for k in range(n):
            u, v = u0 + (u1 - u0) * k / n, v0 + (v1 - v0) * k / n
            e = cx_e + u * c - v * s + rng.gauss(0, noise)
            nn = cy_n + u * s + v * c + rng.gauss(0, noise)
            pts.append(list(proj.to_latlng(e, nn)))
    return pts


def test_min_area_rect_exact():
    a = math.radians(30)
    pts = [(10 + u * math.cos(a) - v * math.sin(a), 5 + u * math.sin(a) + v * math.cos(a))
           for u, v in [(-45.7, -27.5), (45.7, -27.5), (45.7, 27.5), (-45.7, 27.5)]]
    r = min_area_rect(pts)
    assert r["length_m"] == pytest.approx(91.4, abs=0.01) and r["width_m"] == pytest.approx(55, abs=0.01)
    assert r["angle_deg"] == pytest.approx(30, abs=0.01)
    assert (r["x"], r["y"]) == pytest.approx((10, 5), abs=0.01)


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_walked_hockey_field_is_recovered_despite_gps_noise(seed):
    walk = rect_walk(120, -40, -25, 91.4, 55.0, noise=2.0, seed=seed)
    fit = fit_from_walk(walk)
    assert fit["length_m"] == pytest.approx(91.4, abs=2.0)
    assert fit["width_m"] == pytest.approx(55.0, abs=2.0)
    assert fit["angle_deg"] == pytest.approx(-25, abs=3)
    proj = LocalProjector(LAT0, LNG0, 0.0)
    e, n = proj.to_enu(fit["lat"], fit["lng"])
    assert math.dist((e, n), (120, -40)) < 1.5


def test_landmark_defaults_and_local_frame():
    lm = Landmark(kind="hockey", lat=LAT0, lng=LNG0 + 0.001, angle_deg=40)
    assert (lm.name, lm.length_m, lm.width_m) == ("Hockey turf", 91.4, 55.0)
    g = Ground(GroundConfig(origin_lat=LAT0, origin_lng=LNG0, angle_deg=15, landmarks=[lm]))
    local = g.to_dict()["landmarks"][0]
    assert local["angle_deg"] == pytest.approx(25)                 # rotated into the track's frame
    assert math.hypot(local["x"], local["y"]) == pytest.approx(0.001 * g.proj.m_per_deg_lng, rel=1e-3)
    with pytest.raises(ValueError):
        Landmark(kind="football")                                   # no position


SAMPLE_OSM = {"elements": [
    {"type": "way", "tags": {"leisure": "pitch", "sport": "field_hockey", "surface": "artificial_turf", "name": "Hockey Astroturf"},
     "geometry": [{"lat": p[0], "lon": p[1]} for p in rect_walk(150, 0, 0, 91.4, 55, step=45.7)]},
    {"type": "way", "tags": {"building": "yes", "building:levels": "2", "name": "Gymnasium Hall"},
     "geometry": [{"lat": p[0], "lon": p[1]} for p in rect_walk(-150, 60, 10, 40, 25, step=20)]},
    {"type": "way", "tags": {"leisure": "pitch", "sport": "running"}, "geometry": [{"lat": LAT0, "lon": LNG0}] * 4},
    {"type": "node", "tags": {"natural": "tree"}, "lat": LAT0 + 0.0005, "lon": LNG0},
    {"type": "node", "tags": {"natural": "tree"}, "lat": LAT0 + 0.0006, "lon": LNG0},
]}


def test_osm_conversion():
    lms = osm_to_landmarks(SAMPLE_OSM)
    kinds = {lm.kind: lm for lm in lms}
    assert set(kinds) == {"hockey", "building", "trees"}
    hockey = kinds["hockey"]
    assert hockey.name == "Hockey Astroturf" and hockey.surface == "artificial_turf"
    assert hockey.length_m == pytest.approx(91.4, abs=0.5) and hockey.width_m == pytest.approx(55, abs=0.5)
    assert kinds["building"].height_m == pytest.approx(6.4) and len(kinds["building"].polygon_latlng) >= 4
    assert len(kinds["trees"].points_latlng) == 2


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


ADMIN = {"X-Admin-Key": "change-me-admin"}


def test_landmark_api_and_satellite(client, monkeypatch):
    walk = rect_walk(140, 10, 5, 91.4, 55, noise=1.5)
    fit = client.post("/ground/landmarks/fit", json={"points": walk}, headers=ADMIN).json()
    assert fit["length_m"] == pytest.approx(91.4, abs=2.5)

    assert client.post("/ground/landmarks", json={"kind": "hockey", **fit}, headers={"X-Admin-Key": "x"}).status_code == 403
    g = client.post("/ground/landmarks", json={"kind": "hockey", "name": "Synthetic hockey turf", "surface": "synthetic", **fit}, headers=ADMIN).json()
    g = client.post("/ground/landmarks/bulk", json=[{"kind": "basketball", "lat": LAT0 + 0.0009, "lng": LNG0}], headers=ADMIN).json()
    names = [lm["name"] for lm in g["landmarks"]]
    assert names == ["Synthetic hockey turf", "Basketball court"]
    assert client.get("/ground").json()["track_surface"] == "grass"
    assert client.put("/ground/surface", json={"track_surface": "synthetic"}, headers=ADMIN).json()["track_surface"] == "synthetic"
    lm_id = g["landmarks"][1]["id"]
    assert len(client.delete(f"/ground/landmarks/{lm_id}", headers=ADMIN).json()["landmarks"]) == 1

    # satellite: off by default
    assert client.get("/ground/satellite").json() == {"available": False}
    monkeypatch.setattr(get_settings(), "satellite_tile_url", "https://tiles.example/{z}/{x}/{y}.jpg")
    calls = []

    async def fake_tile(z, x, y):
        calls.append((z, x, y))
        img = Image.new("RGB", (256, 256), ((x * 40) % 255, (y * 40) % 255, 90))
        buf = io.BytesIO()
        img.save(buf, "PNG")
        return buf.getvalue()

    client.app.state.tile_fetcher = fake_tile
    info = client.get("/ground/satellite").json()
    assert info["available"] and info["width_m"] > 200            # covers track + hockey turf + margin
    jpg = client.get(info["url"]).content
    img = Image.open(io.BytesIO(jpg))
    assert img.size[0] / img.size[1] == pytest.approx(info["width_m"] / info["height_m"], rel=0.03)
    n = len(calls)
    client.get(info["url"])
    assert len(calls) == n                                           # cached after the first build


def test_outer_loop_added_by_calibration(client):
    from tests.sim import irregular_loop
    g = Ground(GroundConfig())
    walked = [list(g.proj.to_latlng(x, y)) for x, y in irregular_loop()]
    out = client.post("/ground/calibrate", json={"track_id": "outer", "points": walked}, headers=ADMIN).json()
    outer = next(t for t in out["tracks"] if t["id"] == "outer")
    assert outer["name"] == "Outer jogging track" and 500 < outer["length_m"] < 600
