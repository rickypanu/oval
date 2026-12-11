import random

import pytest

from app.engine.anti_cheat import MotionSample, assess, max_sustained_speed
from app.engine.tracker import RunTracker
from app.geo.ground import Ground, GroundConfig
from tests.sim import simulate_run

GROUND = Ground(GroundConfig())
T0 = 1_700_000_000.0


def gps_run(speed, laps, seed=1):
    tr = RunTracker(GROUND)
    for p in simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=speed, laps=laps, t0=T0, seed=seed):
        tr.add(p)
    return tr


def steps(cadence_spm, duration_s, every_s=3.0, start=T0, from_s=0.0, to_s=None, jitter=0.05, seed=3):
    """Cumulative step samples as the app sends them (one per flush while the app is open)."""
    rng = random.Random(seed)
    out, total, t = [], 0.0, 0.0
    to_s = duration_s if to_s is None else to_s
    while t <= duration_s:
        if from_s <= t <= to_s:
            out.append(MotionSample(ts=start + t, steps=int(total)))
        total += cadence_spm / 60 * every_s * (1 + rng.uniform(-jitter, jitter))
        t += every_s
    return out


def run_verdict(speed, laps, cadence, **kw):
    tr = gps_run(speed, laps)
    dur = tr.t_last - tr.t_first
    motion = steps(cadence, dur, **kw) if cadence is not None else []
    return assess(tr.summary(), tr.series, motion, mocked_points=0)


def test_normal_runner_is_verified():
    r = run_verdict(4.0, 3, cadence=168)
    assert r["verdict"] == "verified"
    assert r["flags"] == []
    assert r["avg_cadence_spm"] == pytest.approx(168, abs=10)
    assert r["trust"] >= 90


def test_no_motion_data_is_gps_only_but_not_flagged():
    r = run_verdict(4.0, 2, cadence=None)
    assert r["verdict"] == "gps_only"
    assert "no_motion_data" in r["warnings"]
    assert r["flags"] == []


def test_partial_motion_data_is_gps_only():
    r = run_verdict(4.0, 3, cadence=168, to_s=60)          # app open for the first minute only
    assert r["verdict"] == "gps_only"
    assert "little_motion_data" in r["warnings"]


def test_cycling_is_flagged():
    r = run_verdict(6.0, 3, cadence=8)                     # fast, but almost no steps
    assert r["verdict"] == "flagged"
    assert "no_steps_while_moving" in r["flags"]
    assert any("cycle or vehicle" in x for x in r["reasons"])


def test_impossible_stride_is_flagged():
    r = run_verdict(6.5, 3, cadence=105)                   # 6.5 m/s at 105 spm = 3.7 m strides
    assert "stride_too_long" in r["flags"]


def test_mock_location_is_flagged():
    tr = gps_run(4.0, 1.05)
    r = assess(tr.summary(), tr.series, steps(168, 110), mocked_points=3)
    assert r["verdict"] == "flagged" and "mock_location" in r["flags"]
    assert r["trust"] <= 30


def test_sustained_superhuman_speed():
    tr = gps_run(7.6, 2.5)                                 # 1000 m at 7.6 m/s
    assert max_sustained_speed(tr.series) > 7.0
    r = assess(tr.summary(), tr.series, [], mocked_points=0)
    assert "too_fast_sustained" in r["flags"]


def test_walking_with_low_cadence_is_fine():
    r = run_verdict(1.4, 1.05, cadence=110)                # walking: below running speed, never judged on cadence
    assert r["flags"] == []
