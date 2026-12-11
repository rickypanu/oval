import asyncio

import fakeredis
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.engine.tracker import RunTracker
from app.geo.ground import Ground, GroundConfig
from app.live.backends import RedisLive
from app.live.hub import LiveHub
from app.main import app
from tests.sim import simulate_run

GROUND = Ground(GroundConfig())


# ---------------------------------------------------------------- Redis scale-out
def test_two_workers_share_one_run_through_redis():
    async def scenario():
        server = fakeredis.FakeServer()
        settings = get_settings()
        worker_a = LiveHub(GROUND, settings, RedisLive(fakeredis.FakeAsyncRedis(server=server)))
        worker_b = LiveHub(GROUND, settings, RedisLive(fakeredis.FakeAsyncRedis(server=server)))
        pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=4.0, laps=2.05, seed=4)

        await worker_a.start("run1", "u1", "Aman")
        # batches land on whichever worker the load balancer picks
        for i in range(0, len(pings), 10):
            worker = worker_a if (i // 10) % 2 == 0 else worker_b
            snap = await worker.feed("run1", pings[i:i + 10])

        single = RunTracker(GROUND)
        for p in pings:
            single.add(p)
        assert snap["laps"] == len(single.laps) == 2
        assert snap["distance_m"] == pytest.approx(single.distance_m, abs=0.5)

        # a viewer connected to worker B sees the runner fed mostly through worker A
        seen = await worker_b.positions()
        assert [r["name"] for r in seen] == ["Aman"] and seen[0]["lane"] == 1

        # second runner gets the next free lane, from the other worker
        await worker_b.start("run2", "u2", "Simran")
        await worker_b.feed("run2", pings[:5])
        assert sorted(r["lane"] for r in await worker_a.positions()) == [1, 2]

        await worker_a.stop("run1")
        assert [r["name"] for r in await worker_b.positions()] == ["Simran"]

    asyncio.run(scenario())


def test_redis_lock_serialises_concurrent_batches():
    async def scenario():
        server = fakeredis.FakeServer()
        hubs = [LiveHub(GROUND, get_settings(), RedisLive(fakeredis.FakeAsyncRedis(server=server))) for _ in range(3)]
        pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=4.0, laps=0.5, seed=5)
        await hubs[0].start("r", "u", "Riya")
        batches = [pings[i:i + 5] for i in range(0, len(pings), 5)]
        # sent in order but processed concurrently by three workers: the lock keeps them consistent
        for i in range(0, len(batches), 3):
            await asyncio.gather(*(hubs[j].feed("r", b) for j, b in enumerate(batches[i:i + 3])))
        loaded = await hubs[1].backend.load("r", GROUND)
        assert loaded[1].accepted == len(pings)

    asyncio.run(scenario())


def test_shared_notification_throttle():
    async def scenario():
        server = fakeredis.FakeServer()
        a, b = RedisLive(fakeredis.FakeAsyncRedis(server=server)), RedisLive(fakeredis.FakeAsyncRedis(server=server))
        assert await a.allow_once("to:u1", 60)
        assert not await b.allow_once("to:u1", 60)     # other worker respects it

    asyncio.run(scenario())


# ---------------------------------------------------------------- anti-cheat over the API
@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def login(client, name):
    data = client.post("/auth/dev", json={"name": name}).json()
    return {"Authorization": f"Bearer {data['token']}"}


def send_run(client, h, speed, laps, cadence=None, mocked_every=0, seed=1):
    run_id = client.post("/runs/start", headers=h).json()["id"]
    pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=speed, laps=laps, seed=seed)
    snap = None
    for i in range(0, len(pings), 3):           # like the app: a batch every ~3 s
        batch = pings[i:i + 3]
        body = {"points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts * 1000,
                            "mocked": bool(mocked_every and (i + k) % mocked_every == 0)} for k, p in enumerate(batch)]}
        if cadence is not None:
            body["motion"] = [{"ts": batch[-1].ts * 1000, "steps": int((batch[-1].ts - pings[0].ts) * cadence / 60)}]
        snap = client.post(f"/runs/{run_id}/points", json=body, headers=h).json()
    return run_id, snap, client.post(f"/runs/{run_id}/end", headers=h).json()


def test_verified_run_with_steps(client):
    h = login(client, "Verified")
    _, snap, done = send_run(client, h, speed=4.0, laps=1.5, cadence=170)
    assert snap["cadence_spm"] == pytest.approx(170, abs=8)
    assert done["verification"]["verdict"] == "verified"
    assert done["flagged"] is False and done["best_400m_s"] is not None


def test_cyclist_is_flagged_and_kept_off_leaderboard(client):
    h = login(client, "Cyclist")
    _, _, done = send_run(client, h, speed=6.5, laps=2.05, cadence=5)
    assert done["flagged"] is True
    assert "no_steps_while_moving" in done["verification"]["flags"]
    assert done["new_prs"] == []
    assert client.get("/leaderboards?metric=best_400m", headers=h).json() == []


def test_fake_gps_flagged_then_admin_clears(client):
    h = login(client, "Spoofer")
    run_id, _, done = send_run(client, h, speed=4.0, laps=1.05, mocked_every=50)
    assert "mock_location" in done["verification"]["flags"]

    admin = {"X-Admin-Key": "change-me-admin"}
    assert client.get("/admin/runs", headers={"X-Admin-Key": "nope"}).status_code == 403
    queue = client.get("/admin/runs", headers=admin).json()
    assert [r["id"] for r in queue] == [run_id]
    r = client.post(f"/admin/runs/{run_id}/review", json={"decision": "clear", "note": "tested, phone bug"}, headers=admin).json()
    assert r["new_prs"] == ["best_400m_s"]
    assert client.get("/admin/runs", headers=admin).json() == []
    assert client.get("/leaderboards?metric=best_400m", headers=h).json()[0]["name"] == "Spoofer"


def test_api_in_redis_mode(client):
    server = fakeredis.FakeServer()
    client.app.state.hub.backend = RedisLive(fakeredis.FakeAsyncRedis(server=server))
    client.app.state.notifier.throttle = client.app.state.hub.backend
    h = login(client, "RedisRunner")
    _, snap, done = send_run(client, h, speed=4.0, laps=1.05, cadence=165)
    assert snap["laps"] == 1 and done["verification"]["verdict"] == "verified"
