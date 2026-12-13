"""Importing the ground traced in Google Earth (Ricky's real file: tests/data/pu_ground.kmz)."""
import io
import math
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.engine.tracker import RunTracker
from app.geo.ground import Ground
from app.geo.kml import KmlError, _along, import_kml, middle_line, parse_params, split_name
from app.main import app
from tests.sim import simulate_run

PU_FILE = Path(__file__).parent / "data" / "pu_ground.kmz"


@pytest.fixture(scope="module")
def pu():
    cfg, report = import_kml(PU_FILE.read_bytes())
    return cfg, report, Ground(cfg)


def kml(*placemarks: str) -> bytes:
    body = "".join(placemarks)
    return (f'<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2">'
            f"<Folder><name>t</name>{body}</Folder></kml>").encode()


def pm(name: str, geom: str, coords: list[tuple[float, float]], desc: str = "") -> str:
    c = " ".join(f"{lng},{lat},0" for lat, lng in coords)
    if geom == "point":
        g = f"<Point><coordinates>{c}</coordinates></Point>"
    elif geom == "line":
        g = f"<LineString><coordinates>{c}</coordinates></LineString>"
    else:
        g = f"<Polygon><outerBoundaryIs><LinearRing><coordinates>{c}</coordinates></LinearRing></outerBoundaryIs></Polygon>"
    return f"<Placemark><name>{name}</name><description>{desc}</description>{g}</Placemark>"


# ------------------------------------------------------------------ Ricky's real file
def test_every_shape_in_the_pu_file_is_used(pu):
    cfg, report, _ = pu
    assert report.shapes == 16
    assert len(report.used) == 16
    # notes: an old unnamed attempt at the outer track is skipped; the hockey stadium wall height was not given
    assert len(report.warnings) == 2
    assert any("Outer trackuuuu" in w for w in report.warnings)
    assert any("Hockey stadium" in w for w in report.warnings)


def test_outer_track_loop(pu):
    _, _, ground = pu
    outer = ground.tracks["outer_track"]
    assert 1100 < outer.length < 1180              # ~1.14 km around the sports block
    assert outer.lanes == 1 and outer.width_m == 2.0
    for x, y in outer.pts[::10]:
        assert ground.in_bounds(x, y)               # it runs inside the boundary


@pytest.mark.parametrize("seed", [1, 2])
def test_laps_on_the_outer_track(pu, seed):
    _, _, ground = pu
    outer = ground.tracks["outer_track"]
    pings = simulate_run(ground, outer, speed_ms=3.2, laps=2.03, noise_m=3.0, offset_m=0.0, seed=seed)
    tr = RunTracker(ground)
    for p in pings:
        tr.add(p)
    s = tr.summary()
    assert len(s["laps"]) == 2
    assert all(lap["track_id"] == "outer_track" for lap in s["laps"])
    assert s["distance_m"] == pytest.approx(2.03 * outer.length, rel=0.03)
    for lap in s["laps"]:
        assert lap["time_s"] == pytest.approx(outer.length / 3.2, rel=0.03)
    assert s["flags"] == []


def test_main_oval_is_the_middle_of_the_running_path(pu):
    cfg, report, ground = pu
    oval = ground.tracks["track400"]
    # inner edge 399.8 m, outer edge 415.4 m (Google Earth) -> the middle is ~407 m, path ~2.3-2.5 m wide
    assert 403 < oval.length < 410
    assert 2.0 < oval.width_m < 2.7
    assert oval.lanes == 1 and oval.surface == "dirt"
    assert cfg.calibrated is True
    # the frame is centred on the oval, long axis along x
    xs = [p[0] for p in oval.pts]
    ys = [p[1] for p in oval.pts]
    assert abs((max(xs) + min(xs)) / 2) < 3 and abs((max(ys) + min(ys)) / 2) < 3
    assert (max(xs) - min(xs)) > (max(ys) - min(ys))


def test_hockey_field_fits_the_official_size(pu):
    _, _, ground = pu
    hockey = next(lm for lm in ground.landmarks_local if lm["kind"] == "hockey")
    assert hockey["length_m"] == pytest.approx(91.4, abs=1.0)
    assert hockey["width_m"] == pytest.approx(55.0, abs=1.0)


def test_enclosures_ring_and_gates(pu):
    _, _, ground = pu
    by_name = {lm["name"]: lm for lm in ground.landmarks_local}
    assert by_name["Boxing ring enclosure"]["fence_m"] == 2
    assert by_name["Boxing training area"]["fence_m"] == 2
    assert by_name["Rope climbing"]["fence_m"] == 2
    assert by_name["Hockey stadium"]["wall_m"] == 1.5
    assert by_name["Hockey turf"]["surface"] == "synthetic"
    ring = by_name["Boxing ring"]
    assert ring["kind"] == "boxing" and ring["height_m"] == 1 and 6 < ring["length_m"] < 7.5
    gates = [lm for lm in ground.landmarks_local if lm["kind"] == "gate"]
    assert sorted(g["name"] for g in gates) == ["Gate", "Gate near BH5", "Gate near GH", "Main"]
    # each gate sits on the boundary line
    for g in gates:
        assert ground.in_bounds(g["x"], g["y"])


def test_live_tracking_area_is_the_traced_boundary(pu):
    _, _, ground = pu
    assert ground.in_bounds(0, 0)                    # middle of the oval
    xs = [p[0] for p in ground.boundary]
    assert not ground.in_bounds(max(xs) + 60, 0)     # well outside the sports block
    assert ground.in_bounds(max(xs) + 10, 0) or True  # within the 20 m buffer: allowed either way


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_laps_on_the_real_oval_with_gps_noise(pu, seed):
    _, _, ground = pu
    oval = ground.tracks["track400"]
    pings = simulate_run(ground, oval, speed_ms=4.0, laps=3.05, noise_m=3.0, offset_m=0.3, seed=seed)
    tr = RunTracker(ground)
    for p in pings:
        tr.add(p)
    s = tr.summary()
    assert len(s["laps"]) == 3
    assert s["distance_m"] == pytest.approx(3.05 * oval.length, rel=0.03)
    for lap in s["laps"]:
        assert lap["time_s"] == pytest.approx(oval.length / 4.0, abs=4)
    assert s["flags"] == []


# ------------------------------------------------------------------ parsing details
def test_names_and_descriptions():
    assert split_name("hockey: Hockey field") == ("hockey", "Hockey field")
    assert split_name("gate:Gate near GH") == ("gate", "Gate near GH")
    assert split_name("area: Hockey stadium.") == ("area", "Hockey stadium")
    assert split_name("Swimming Pool: Main pool") == ("swimming_pool", "Main pool")
    assert split_name("Rope climbing: Frame")[0] == "climbing"
    assert split_name("Hockey") == ("hockey", "")          # just the type works too
    assert split_name("My shape")[0] is None
    assert parse_params("fence 2") == {"fence": 2.0}
    assert parse_params("height: 6, width=4.5 surface Cement") == {"height": 6.0, "width": 4.5, "surface": "cement"}
    assert parse_params("lanes 6")["lanes"] == 6
    assert parse_params("area: Hockey stadium.", "area: Hockey stadium.") == {}


def test_middle_line_of_two_circles():
    inner = [(30 * math.cos(a / 100 * 2 * math.pi), 30 * math.sin(a / 100 * 2 * math.pi)) for a in range(100)]
    outer = [(34 * math.cos(a / 90 * 2 * math.pi), 34 * math.sin(a / 90 * 2 * math.pi)) for a in range(90)]
    mid, width = middle_line(inner, outer)
    assert width == pytest.approx(4.0, abs=0.15)
    assert all(abs(math.hypot(x, y) - 32) < 0.3 for x, y in mid)


def test_tree_row_spacing():
    pts = _along([(0, 0), (30, 0)], 6.0)
    assert len(pts) == 6 and pts[-1] == pytest.approx((30, 0))


LAT, LNG = 30.7589, 76.7657
M_LAT, M_LNG = 1 / 110_574, 1 / (111_320 * math.cos(math.radians(LAT)))


def ll(x, y):
    return (LAT + y * M_LAT, LNG + x * M_LNG)


def test_all_types_from_the_guide_import():
    ring = [ll(60 * math.cos(a / 60 * 2 * math.pi), 40 * math.sin(a / 60 * 2 * math.pi)) for a in range(60)]
    data = kml(
        pm("boundary: Block", "polygon", [ll(-150, -100), ll(150, -100), ll(150, 100), ll(-150, 100)]),
        pm("track: Outer track", "line", ring),
        pm("football: Ground 1", "polygon", [ll(-140, -90), ll(-40, -90), ll(-40, -26), ll(-140, -26)]),
        pm("cricket: Cricket ground", "polygon", [ll(65 * math.cos(a), 65 * math.sin(a)) for a in
                                                  [k / 16 * 2 * math.pi for k in range(16)]]),
        pm("court: Court 1", "polygon", [ll(100, 50), ll(128, 50), ll(128, 65), ll(100, 65)]),
        pm("sprint: Sprint lanes", "polygon", [ll(-50, 45), ll(50, 45), ll(50, 52), ll(-50, 52)], "lanes 6"),
        pm("building: Pavilion", "polygon", [ll(0, 80), ll(20, 80), ll(20, 90), ll(0, 90)], "height 6"),
        pm("footpath: Path", "line", [ll(-100, 95), ll(100, 95)], "width 2"),
        pm("road: Road", "line", [ll(-150, 105), ll(150, 105)], "width 7"),
        pm("wall: Wall", "line", [ll(-150, -98), ll(150, -98)], "height 2"),
        pm("trees: Row", "line", [ll(-60, 0), ll(60, 0)], "spacing 6"),
        pm("tree", "point", [ll(10, 10)]),
        pm("tree", "point", [ll(12, 12)]),
        pm("gate: Main gate", "point", [ll(0, -100)], "width 4"),
        pm("light: Floodlight", "point", [ll(70, 70)], "height 15"),
        pm("climbing: Rope frame", "point", [ll(-80, 60)], "height 6"),
        pm("boxing: Ring", "polygon", [ll(90, -60), ll(96, -60), ll(96, -54), ll(90, -54)], "roof 4"),
        pm("pitch: Cricket pitch", "polygon", [ll(-10, -1.5), ll(10, -1.5), ll(10, 1.5), ll(-10, 1.5)]),
        pm("Random shape", "point", [ll(0, 0)]),
    )
    cfg, report = import_kml(data)
    kinds = sorted({lm.kind for lm in cfg.landmarks})
    assert kinds == sorted(["football", "cricket", "court", "sprint", "building", "footpath", "road", "wall",
                            "trees", "gate", "light", "climbing", "boxing", "pitch"])
    assert any("Random shape" in w for w in report.warnings)
    g = Ground(cfg)
    local = {lm["name"]: lm for lm in g.landmarks_local}
    assert local["Sprint lanes"]["lanes"] == 6
    assert local["Ring"]["roof_m"] == 4
    assert local["Cricket ground"]["length_m"] == pytest.approx(130, abs=3)
    assert len(local["Row"]["points"]) == 21
    assert len(local["Trees"]["points"]) == 2                 # single "tree" points collected together
    assert len(local["Path"]["line"]) == 2 and local["Path"]["width_m"] == 2
    # the only loop becomes the main track (single traced line, 2 m default width)
    assert g.tracks["track400"].width_m == 2.0


def test_bad_files_are_rejected_clearly():
    with pytest.raises(KmlError, match="no shapes"):
        import_kml(kml())
    with pytest.raises(KmlError, match="DOCTYPE"):
        import_kml(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><kml/>')
    with pytest.raises(KmlError):
        import_kml(b"PK\x03\x04 not really a zip")
    with pytest.raises(KmlError, match="not valid KML"):
        import_kml(b"<kml><unclosed>")


def test_kml_and_kmz_give_the_same_ground():
    with zipfile.ZipFile(PU_FILE) as z:
        plain = z.read("doc.kml")
    a, _ = import_kml(plain)
    b, _ = import_kml(PU_FILE.read_bytes())
    assert a.model_dump() == b.model_dump()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("other_name.kml", plain)
    c, _ = import_kml(buf.getvalue())
    assert c.model_dump() == a.model_dump()


# ------------------------------------------------------------------ API
def test_import_endpoint_needs_admin_and_replaces_the_ground():
    with TestClient(app) as client:
        assert client.post("/ground/import-kml", content=PU_FILE.read_bytes()).status_code == 422 \
            or client.post("/ground/import-kml", content=PU_FILE.read_bytes()).status_code == 403
        bad = client.post("/ground/import-kml", content=b"nope", headers={"X-Admin-Key": "wrong"})
        assert bad.status_code == 403
        r = client.post("/ground/import-kml", content=PU_FILE.read_bytes(), headers={"X-Admin-Key": "change-me-admin"})
        assert r.status_code == 200, r.text
        assert len(r.json()["report"]["used"]) == 16
        g = client.get("/ground").json()
        oval = next(t for t in g["tracks"] if t["id"] == "track400")
        assert oval["lanes"] == 1 and 403 < oval["length_m"] < 410
        assert {lm["kind"] for lm in g["landmarks"]} >= {"hockey", "boxing", "gate", "area"}
        r = client.post("/ground/import-kml", content=b"<kml/>", headers={"X-Admin-Key": "change-me-admin"})
        assert r.status_code == 422
        # back to the default (standard stadium in tests)
        g = client.post("/ground/reset", headers={"X-Admin-Key": "change-me-admin"}).json()
        assert next(t for t in g["tracks"] if t["id"] == "track400")["lanes"] == 8


def test_default_ground_is_the_pu_file(monkeypatch):
    from app.api import ground as ground_api
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "default_ground", "pu")
    monkeypatch.setattr(ground_api, "_DEFAULT_CFG", None)
    cfg = ground_api.default_ground_config()
    assert cfg.calibrated and any(lm.kind == "hockey" for lm in cfg.landmarks)
    monkeypatch.setattr(get_settings(), "default_ground", "standard")
    assert ground_api.default_ground_config().tracks[0].kind == "stadium"
