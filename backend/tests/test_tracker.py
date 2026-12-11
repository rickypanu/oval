import pytest

from app.engine.tracker import RunTracker
from app.geo.ground import Ground, GroundConfig, TrackConfig
from tests.sim import at_xy, irregular_loop, simulate_run


@pytest.fixture
def ground():
    return Ground(GroundConfig())


def run_all(ground, pings):
    tr = RunTracker(ground)
    for p in pings:
        tr.add(p)
    return tr


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_three_noisy_laps_on_400m(ground, seed):
    track = ground.tracks["track400"]
    pings = simulate_run(ground, track, speed_ms=4.0, laps=3.05, noise_m=3.0, seed=seed)
    tr = run_all(ground, pings)
    s = tr.summary()
    assert len(s["laps"]) == 3
    assert s["distance_m"] == pytest.approx(1220, rel=0.03)
    for lap in s["laps"]:
        assert lap["time_s"] == pytest.approx(100, abs=4)
    assert s["best_400m_s"] == pytest.approx(100, abs=4)
    assert s["best_1k_s"] == pytest.approx(250, abs=10)
    assert s["flags"] == []


def test_clockwise_runner_also_counts_laps(ground):
    track = ground.tracks["track400"]
    pings = simulate_run(ground, track, speed_ms=5.0, laps=2.05, clockwise=True, start_s=200)
    tr = run_all(ground, pings)
    assert len(tr.laps) == 2


def test_live_snapshot_while_running(ground):
    track = ground.tracks["track400"]
    pings = simulate_run(ground, track, speed_ms=4.0, laps=0.5)
    tr = run_all(ground, pings)
    snap = tr.snapshot()
    assert snap["status"] == "on_track"
    assert snap["track_id"] == "track400"
    assert snap["pace_s_per_km"] == pytest.approx(250, abs=40)   # 4 m/s = 4:10 /km, 10 s window


def test_gps_teleport_is_rejected(ground):
    tr = RunTracker(ground)
    t0 = 1_700_000_000
    assert tr.add(at_xy(ground, 0, -36.8, t0))
    assert tr.add(at_xy(ground, 4, -36.8, t0 + 1))
    assert not tr.add(at_xy(ground, 60, 20, t0 + 2))        # 66 m in 1 s
    assert tr.add(at_xy(ground, 8, -36.8, t0 + 3))
    assert tr.distance_m == pytest.approx(8, abs=2)


def test_bad_accuracy_and_outside_ground_rejected(ground):
    tr = RunTracker(ground)
    t0 = 1_700_000_000
    assert not tr.add(at_xy(ground, 0, -36.8, t0, acc=45))
    assert not tr.add(at_xy(ground, 0, 300, t0 + 1))        # far outside + 20 m buffer
    assert tr.status == "outside"


def test_standing_in_the_middle_is_on_field(ground):
    tr = RunTracker(ground)
    t0 = 1_700_000_000
    for k in range(10):
        tr.add(at_xy(ground, 0.5 * (k % 2), 0, t0 + k))
    assert tr.status == "on_field"
    assert tr.distance_m == 0


def test_impossible_lap_flagged(ground):
    track = ground.tracks["track400"]
    pings = simulate_run(ground, track, speed_ms=11.5, laps=1.2, noise_m=1.0)
    tr = run_all(ground, pings)
    assert "impossible_lap" in tr.summary()["flags"]


def test_outer_polyline_track_laps():
    base = Ground(GroundConfig())
    walked = [list(base.proj.to_latlng(x, y)) for x, y in irregular_loop()]
    cfg = GroundConfig(tracks=[
        TrackConfig(id="track400", name="400 m track", kind="stadium"),
        TrackConfig(id="outer", name="Outer", kind="polyline", points_latlng=walked),
    ])
    ground = Ground(cfg)
    outer = ground.tracks["outer"]
    assert 500 < outer.length < 600
    pings = simulate_run(ground, outer, speed_ms=3.5, laps=2.05, noise_m=3.0, offset_m=0)
    tr = run_all(ground, pings)
    assert len(tr.laps) == 2
    assert all(lap.track_id == "outer" for lap in tr.laps)
    assert tr.distance_m == pytest.approx(2.05 * outer.length, rel=0.03)
