"""In-app ground editor: admin key, round trip, moving/reshaping, walks, deleting, conflicts, undo."""
import math
import random
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

ADMIN = {"X-Admin-Key": "change-me-admin"}
PU_FILE = Path(__file__).parent / "data" / "pu_ground.kmz"


@pytest.fixture
def client():
    with TestClient(app) as c:
        r = c.post("/ground/import-kml", content=PU_FILE.read_bytes(), headers=ADMIN)
        assert r.status_code == 200, r.text
        yield c
        c.post("/ground/reset", headers=ADMIN)


def as_body(edit: dict, **over) -> dict:
    """The editor document turned into a save request with nothing changed."""
    body = {
        "version": edit["version"],
        "tracks": [{"id": t["id"], "name": t["name"], "changed": False} for t in edit["tracks"]],
        "landmarks": [{**{k: v for k, v in lm.items() if v is not None}, "changed": False} for lm in edit["landmarks"]],
    }
    body.update(over)
    return body


def lm_by_name(items, name):
    return next(x for x in items if x["name"] == name)


def test_needs_the_admin_key(client):
    assert client.get("/ground/edit").status_code == 422             # header missing
    assert client.get("/ground/edit", headers={"X-Admin-Key": "nope"}).status_code == 403
    assert client.post("/ground/admin/check", headers={"X-Admin-Key": "nope"}).status_code == 403
    r = client.post("/ground/admin/check", headers=ADMIN)
    assert r.status_code == 200 and r.json()["ok"] is True


def test_editable_shapes_and_a_no_change_round_trip(client):
    before = client.get("/ground").json()
    edit = client.get("/ground/edit", headers=ADMIN).json()
    assert {t["id"] for t in edit["tracks"]} == {"track400", "outer_track"}
    oval = next(t for t in edit["tracks"] if t["id"] == "track400")
    assert oval["main"] and len(oval["points"]) == 203               # the raw traced points, not the smoothed ones
    shapes = {lm["name"]: lm["shape"] for lm in edit["landmarks"]}
    assert shapes["Hockey turf"] == "polygon" and shapes["Boxing ring"] == "rect" and shapes["Main"] == "rect"
    assert edit["kinds"]["wall"]["shape"] == "line" and edit["kinds"]["trees"]["shape"] == "points"
    assert len(edit["boundary"]) >= 3

    r = client.put("/ground/edit", headers=ADMIN, json=as_body(edit))
    assert r.status_code == 200, r.text
    after = r.json()["ground"]
    assert after["version"] == edit["version"] + 1
    for key in ("tracks", "landmarks", "boundary"):
        assert after[key] == before[key]


def test_move_rotate_rename_and_bend_the_oval(client):
    edit = client.get("/ground/edit", headers=ADMIN).json()
    body = as_body(edit)
    ring = lm_by_name(body["landmarks"], "Boxing ring")
    x0, y0 = ring["x"], ring["y"]
    ring.update(changed=True, x=x0 + 5, y=y0 - 2, angle_deg=ring["angle_deg"] + 10, name="Boxing ring (new)",
                length_m=7.0, width_m=7.0, roof_m=4.0)
    turf = lm_by_name(body["landmarks"], "Hockey turf")
    turf_before = [list(p) for p in turf["polygon"]]
    turf.update(changed=True, polygon=[[x + 3, y] for x, y in turf["polygon"]])
    # brush: push the far end of the main oval 2 m outwards
    oval = next(t for t in edit["tracks"] if t["id"] == "track400")
    bent = [[x + (2.0 if x > 60 else 0.0), y] for x, y in oval["points"]]
    body["tracks"][0 if body["tracks"][0]["id"] == "track400" else 1].update(changed=True, points=bent, surface="grass")

    r = client.put("/ground/edit", headers=ADMIN, json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    g = out["ground"]
    ring2 = lm_by_name(g["landmarks"], "Boxing ring (new)")
    assert math.isclose(ring2["x"], x0 + 5, abs_tol=0.05) and math.isclose(ring2["y"], y0 - 2, abs_tol=0.05)
    assert ring2["length_m"] == 7.0 and ring2["roof_m"] == 4.0
    assert math.isclose(ring2["angle_deg"], ring["angle_deg"], abs_tol=0.05)
    turf2 = lm_by_name(g["landmarks"], "Hockey turf")
    assert all(math.isclose(a[0], b[0] + 3, abs_tol=0.05) for a, b in zip(turf2["polygon"], turf_before))
    new_oval = next(t for t in g["tracks"] if t["id"] == "track400")
    assert new_oval["surface"] == "grass" and new_oval["length_m"] > oval["length_m"] + 2
    assert "Boxing ring (new)" in out["note"] and "Main oval" in out["note"]
    # still the exact drawn line (no extra smoothing for a drawn edit)
    assert len(out["edit"]["tracks"][0]["points"]) in (203, 572)


def test_add_court_wall_trees_and_a_walked_rectangle(client):
    edit = client.get("/ground/edit", headers=ADMIN).json()
    body = as_body(edit)
    rnd = random.Random(4)
    # walk around a 28 x 15 m basketball court (rotated 20 deg) with ~2 m GPS noise
    walk = []
    a = math.radians(20)
    corners = [(-14, -7.5), (14, -7.5), (14, 7.5), (-14, 7.5), (-14, -7.5)]
    for (x1, y1), (x2, y2) in zip(corners, corners[1:]):
        for k in range(20):
            f = k / 20
            x, y = x1 + (x2 - x1) * f, y1 + (y2 - y1) * f
            walk.append([200 + x * math.cos(a) - y * math.sin(a) + rnd.gauss(0, 0.8),
                         80 + x * math.sin(a) + y * math.cos(a) + rnd.gauss(0, 0.8)])
    body["landmarks"] += [
        {"kind": "basketball", "name": "New court", "shape": "rect", "walked": True, "polygon": walk},
        {"kind": "volleyball", "name": "Volleyball", "shape": "rect", "x": 150, "y": -60, "angle_deg": 0},
        {"kind": "wall", "name": "Back wall", "line": [[-100, 120], [0, 121], [100, 120]]},
        {"kind": "trees", "name": "Neem trees", "points": [[10, 90], [14, 92], [18, 90]]},
    ]
    r = client.put("/ground/edit", headers=ADMIN, json=body)
    assert r.status_code == 200, r.text
    lms = r.json()["ground"]["landmarks"]
    court = lm_by_name(lms, "New court")
    assert abs(court["length_m"] - 28) < 2 and abs(court["width_m"] - 15) < 2
    assert math.hypot(court["x"] - 200, court["y"] - 80) < 1.5
    vb = lm_by_name(lms, "Volleyball")
    assert vb["length_m"] == 18 and vb["width_m"] == 9          # standard size when not given
    assert len(lm_by_name(lms, "Back wall")["line"]) == 3
    assert len(lm_by_name(lms, "Neem trees")["points"]) == 3


def test_walked_track_and_boundary_and_deleting(client):
    edit = client.get("/ground/edit", headers=ADMIN).json()
    body = as_body(edit)
    rnd = random.Random(7)
    loop = [[300 + 40 * math.cos(2 * math.pi * k / 180) + rnd.gauss(0, 1),
             40 * math.sin(2 * math.pi * k / 180) + rnd.gauss(0, 1)] for k in range(180)]
    body["tracks"] = [t for t in body["tracks"] if t["id"] != "outer_track"]          # delete the outer track
    body["tracks"].append({"name": "Hostel loop", "points": loop, "walked": True, "width_m": 3})
    body["landmarks"] = [lm for lm in body["landmarks"] if lm["name"] != "Rope climbing"]   # delete
    ring = [[500 * math.cos(2 * math.pi * k / 400) + rnd.gauss(0, 1.5),
             400 * math.sin(2 * math.pi * k / 400) + rnd.gauss(0, 1.5)] for k in range(400)]
    body["boundary"] = {"points": ring, "walked": True}
    r = client.put("/ground/edit", headers=ADMIN, json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    g = out["ground"]
    ids = {t["id"] for t in g["tracks"]}
    assert "outer_track" not in ids and "hostel_loop" in ids
    hostel = next(t for t in g["tracks"] if t["id"] == "hostel_loop")
    assert 240 < hostel["length_m"] < 275 and hostel["width_m"] == 3        # 2*pi*40 = 251 m, smoothed walk
    assert all(lm["name"] != "Rope climbing" for lm in g["landmarks"])
    assert len(out["edit"]["boundary"]) < 120                              # simplified walk
    assert "removed" in out["note"] and "Rope climbing" in out["note"] and "ground boundary" in out["note"]


def test_rules(client):
    edit = client.get("/ground/edit", headers=ADMIN).json()
    # the main oval can't go
    body = as_body(edit)
    body["tracks"] = [t for t in body["tracks"] if t["id"] != "track400"]
    r = client.put("/ground/edit", headers=ADMIN, json=body)
    assert r.status_code == 422 and "main oval" in r.json()["detail"]
    # a point in another city
    body = as_body(edit)
    body["landmarks"].append({"kind": "gate", "name": "Far", "x": 9000, "y": 0})
    assert client.put("/ground/edit", headers=ADMIN, json=body).status_code == 422
    # a tiny boundary
    body = as_body(edit, boundary={"points": [[0, 0], [10, 0], [10, 10]]})
    r = client.put("/ground/edit", headers=ADMIN, json=body)
    assert r.status_code == 422 and "too small" in r.json()["detail"]
    # a new track without its loop
    body = as_body(edit)
    body["tracks"].append({"name": "Nothing"})
    assert client.put("/ground/edit", headers=ADMIN, json=body).status_code == 422
    # someone else saved in between
    assert client.put("/ground/edit", headers=ADMIN, json=as_body(edit)).status_code == 200
    r = client.put("/ground/edit", headers=ADMIN, json=as_body(edit))
    assert r.status_code == 409 and "Reload" in r.json()["detail"]


def test_history_and_undo(client):
    edit = client.get("/ground/edit", headers=ADMIN).json()
    body = as_body(edit)
    gate = lm_by_name(body["landmarks"], "Main")
    gx = gate["x"]
    gate.update(changed=True, x=gx + 10, name="Main gate")
    assert client.put("/ground/edit", headers=ADMIN, json=body).status_code == 200
    hist = client.get("/ground/history", headers=ADMIN).json()
    assert "Main gate" in hist[0]["change"]

    r = client.post("/ground/undo", headers=ADMIN)
    assert r.status_code == 200, r.text
    assert "Main gate" in r.json()["undone"]
    back = lm_by_name(r.json()["ground"]["landmarks"], "Main")
    assert math.isclose(back["x"], gx, abs_tol=0.05)
    # an editor still holding the old version must reload after an undo
    assert client.put("/ground/edit", headers=ADMIN, json=body).status_code == 409


def test_a_standard_stadium_becomes_a_drawn_loop_when_edited():
    with TestClient(app) as c:
        c.post("/ground/reset", headers=ADMIN)
        edit = c.get("/ground/edit", headers=ADMIN).json()
        oval = next(t for t in edit["tracks"] if t["id"] == "track400")
        assert oval["kind"] == "stadium" and len(oval["points"]) > 50
        body = as_body(edit)
        body["tracks"][0].update(changed=True, points=[[x * 1.01, y] for x, y in oval["points"]])
        r = c.put("/ground/edit", headers=ADMIN, json=body)
        assert r.status_code == 200, r.text
        assert next(t for t in r.json()["edit"]["tracks"] if t["id"] == "track400")["kind"] == "polyline"
        c.post("/ground/reset", headers=ADMIN)
