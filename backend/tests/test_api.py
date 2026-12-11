import json

import pytest
from fastapi.testclient import TestClient

from app.geo.ground import Ground, GroundConfig
from app.main import app
from tests.sim import simulate_run, walk_loop_latlng


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def login(client, name="Ricky"):
    r = client.post("/auth/dev", json={"name": name})
    assert r.status_code == 200
    data = r.json()
    return data["token"], {"Authorization": f"Bearer {data['token']}"}


def test_full_run_flow(client):
    token, h = login(client)
    assert client.get("/me", headers=h).json()["name"] == "Ricky"
    ground = Ground(GroundConfig())
    pings = simulate_run(ground, ground.tracks["track400"], speed_ms=4.0, laps=3.05, noise_m=3.0)

    run = client.post("/runs/start", headers=h).json()
    run_id = run["id"]
    # same run is returned if start is pressed twice
    assert client.post("/runs/start", headers=h).json()["id"] == run_id

    for i in range(0, len(pings), 3):                       # phone sends batches every ~3 s
        batch = [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts * 1000} for p in pings[i:i + 3]]
        snap = client.post(f"/runs/{run_id}/points", json={"points": batch}, headers=h).json()
    assert snap["status"] == "on_track"
    assert snap["laps"] == 3

    done = client.post(f"/runs/{run_id}/end", headers=h).json()
    assert done["status"] == "done"
    assert len(done["laps"]) == 3
    assert done["distance_m"] == pytest.approx(1220, rel=0.03)
    assert set(done["new_prs"]) == {"best_400m_s", "best_1k_s"}
    assert client.post(f"/runs/{run_id}/points", json={"points": batch}, headers=h).status_code == 409

    board = client.get("/leaderboards?metric=best_400m", headers=h).json()
    assert board[0]["name"] == "Ricky" and board[0]["value"] == pytest.approx(100, abs=4)
    assert len(client.get("/runs/me", headers=h).json()) == 1


def test_other_user_cannot_post_to_my_run(client):
    _, h1 = login(client, "Aman")
    _, h2 = login(client, "Simran")
    run_id = client.post("/runs/start", headers=h1).json()["id"]
    r = client.post(f"/runs/{run_id}/points", json={"points": [{"lat": 30.76, "lng": 76.76, "accuracy": 5, "ts": 1}]}, headers=h2)
    assert r.status_code == 404


def test_live_view_requires_being_at_ground(client):
    token, h = login(client, "Viewer")
    _, runner_h = login(client, "Runner")
    ground = Ground(GroundConfig())
    run_id = client.post("/runs/start", headers=runner_h).json()["id"]
    pings = simulate_run(ground, ground.tracks["track400"], speed_ms=4.0, laps=0.2)
    client.post(f"/runs/{run_id}/points", headers=runner_h, json={
        "points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts} for p in pings]})

    with client.websocket_connect(f"/ws/live?token={token}") as ws:
        # far away (about 1 km north) -> locked
        ws.send_text(json.dumps({"type": "viewer_location", "lat": 30.77, "lng": 76.768, "accuracy": 10}))
        assert json.loads(ws.receive_text()) == {"type": "access", "allowed": False}
        msg = json.loads(ws.receive_text())
        assert msg["type"] == "locked" and msg["runners_count"] == 1

        # 15 m outside the boundary -> still allowed (20 m buffer)
        lat, lng = ground.proj.to_latlng(0, -36.8 - 15)
        ws.send_text(json.dumps({"type": "viewer_location", "lat": lat, "lng": lng, "accuracy": 8}))
        assert json.loads(ws.receive_text())["allowed"] is True
        while (msg := json.loads(ws.receive_text()))["type"] != "positions":
            pass
        runner = msg["runners"][0]
        assert runner["name"] == "Runner" and runner["track_id"] == "track400" and runner["lane"] == 1


def test_bad_token_rejected_on_ws(client):
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/live?token=nope") as ws:
            ws.receive_text()


def test_workouts_and_pushup_leaderboard(client):
    _, h = login(client, "Gym")
    client.post("/workouts", json={"type": "Pushups", "reps": 20, "sets": 3, "source": "manual"}, headers=h)
    client.post("/workouts", json={"type": "pushups", "reps": 15, "source": "camera"}, headers=h)
    feed = client.get("/workouts/feed", headers=h).json()
    assert feed[0]["source"] == "camera"
    board = client.get("/leaderboards?metric=pushups", headers=h).json()
    assert board[0]["value"] == 75


def test_calibration_moves_ground(client):
    truth = Ground(GroundConfig(origin_lat=30.7590, origin_lng=76.7701, angle_deg=15))
    walk = walk_loop_latlng(truth, truth.tracks["track400"])
    r = client.post("/ground/calibrate", json={"track_id": "track400", "points": walk}, headers={"X-Admin-Key": "wrong"})
    assert r.status_code == 403
    r = client.post("/ground/calibrate", json={"track_id": "track400", "points": walk},
                    headers={"X-Admin-Key": "change-me-admin"})
    g = r.json()
    assert g["calibrated"] is True
    assert g["origin"]["lat"] == pytest.approx(30.7590, abs=2e-5)
    assert client.get("/ground").json()["tracks"][0]["length_m"] == pytest.approx(400, abs=0.1)


def test_ghost_mode_hides_runner(client):
    _, h = login(client, "Ghost")
    ground = Ground(GroundConfig())
    run_id = client.post("/runs/start", headers=h).json()["id"]
    pings = simulate_run(ground, ground.tracks["track400"], speed_ms=4.0, laps=0.1)
    client.post(f"/runs/{run_id}/points", headers=h, json={
        "points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts} for p in pings]})
    assert client.get("/live/now").json()["runners_count"] == 1
    client.patch("/me/privacy", json={"show_live": False}, headers=h)
    assert client.get("/live/now").json()["runners_count"] == 0


def test_camera_workouts_only_for_supported_exercises(client):
    _, h = login(client, "Cam")
    for ex in ["pushups", "squats", "situps", "jumping_jacks", "lunges"]:
        assert client.post("/workouts", json={"type": ex, "reps": 10, "source": "camera"}, headers=h).status_code == 200
    assert client.post("/workouts", json={"type": "Jumping Jacks", "reps": 5, "source": "camera"}, headers=h).json()["type"] == "jumping_jacks"
    assert client.post("/workouts", json={"type": "football", "reps": 3, "source": "camera"}, headers=h).status_code == 422
    assert client.post("/workouts", json={"type": "football", "duration_min": 40, "source": "manual"}, headers=h).status_code == 200
    board = client.get("/leaderboards?metric=jumping_jacks", headers=h).json()
    assert board[0]["value"] == 15
