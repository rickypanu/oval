"""Run verification: does this run look like a human running on foot?

Signals
  GPS      : impossible lap, sustained speed beyond human limits, too many bad fixes
  Phone    : "mock location" flag (fake-GPS apps), set by Android on every fix
  Motion   : step counter while the app is open. Cadence (steps/min) and stride
             length (speed / cadence) must look like running, not cycling or a
             vehicle.

Result
  verdict  : "verified"  - motion data covers enough of the run and agrees with GPS
             "gps_only"  - no / too little motion data, GPS looks fine (still counts)
             "flagged"   - at least one hard flag; kept off leaderboards
  trust    : 0-100, shown to the runner with the reasons
"""
from dataclasses import dataclass

RUNNING_SPEED_MS = 2.5        # faster than this = the person should be running (not walking)
WINDOW_S = 30.0
MIN_COVERAGE = 0.5            # share of running time with motion data needed for "verified"
NO_STEPS_SPM = 60             # running with < 60 steps/min = wheels, not feet
MAX_STRIDE_M = 2.8            # elite sprinters reach ~2.7 m; students at 4-6 m/s use ~1.2-1.8 m
BAD_SHARE = 0.25              # flag if this share of covered running time breaks a motion rule
SUSTAINED_WINDOW_S = 120.0
MAX_SUSTAINED_MS = 7.0        # 2 minutes faster than 7 m/s (2:23 /km) is beyond any student
MAX_MOTION_GAP_S = 15.0       # motion samples further apart than this = no data in between

HARD = {"impossible_lap", "mock_location", "too_fast_sustained", "no_steps_while_moving", "stride_too_long", "poor_gps"}

REASONS = {
    "impossible_lap": "A 400 m lap faster than 45 s",
    "mock_location": "A fake-GPS (mock location) app was active",
    "too_fast_sustained": "Faster than 7 m/s for 2 minutes",
    "no_steps_while_moving": "Moving at running speed with almost no steps (cycle or vehicle?)",
    "stride_too_long": "Strides longer than 2.8 m (not possible on foot)",
    "poor_gps": "Too many bad GPS fixes to trust the distance",
    "little_motion_data": "Step counter only saw part of the run (keep the app open for a verified run)",
    "no_motion_data": "No step-counter data (app was in the background or sensor unavailable)",
}


@dataclass
class MotionSample:
    ts: float
    steps: int      # cumulative steps since the run started


def _interp(series: list[tuple[float, float]], t: float) -> float | None:
    """Value of a (t, value) series at time t, linear in between; None outside."""
    if not series or t < series[0][0] or t > series[-1][0]:
        return None
    lo, hi = 0, len(series) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if series[mid][0] <= t:
            lo = mid
        else:
            hi = mid
    (ta, va), (tb, vb) = series[lo], series[hi]
    return va if tb == ta else va + (vb - va) * (t - ta) / (tb - ta)


def max_sustained_speed(distance_series: list[tuple[float, float]], window_s: float = SUSTAINED_WINDOW_S) -> float:
    best, i = 0.0, 0
    for j in range(len(distance_series)):
        while distance_series[j][0] - distance_series[i][0] > window_s:
            i += 1
        dt = distance_series[j][0] - distance_series[i][0]
        if dt >= window_s * 0.9:
            best = max(best, (distance_series[j][1] - distance_series[i][1]) / dt)
    return best


def motion_windows(distance_series: list[tuple[float, float]], motion: list[MotionSample]) -> list[dict]:
    """30 s windows where we have both GPS distance and continuous step data."""
    out = []
    if len(motion) < 2:
        return out
    steps = [(m.ts, float(m.steps)) for m in motion]
    start = max(distance_series[0][0], motion[0].ts) if distance_series else motion[0].ts
    end = min(distance_series[-1][0], motion[-1].ts) if distance_series else start
    t = start
    k = 0
    while t + WINDOW_S <= end + 1e-6:
        t2 = t + WINDOW_S
        while k + 1 < len(motion) and motion[k + 1].ts <= t:
            k += 1
        covered = all(
            motion[i + 1].ts - motion[i].ts <= MAX_MOTION_GAP_S
            for i in range(k, len(motion) - 1) if motion[i].ts < t2
        )
        d1, d2 = _interp(distance_series, t), _interp(distance_series, t2)
        s1, s2 = _interp(steps, t), _interp(steps, t2)
        if covered and None not in (d1, d2, s1, s2):
            speed = (d2 - d1) / WINDOW_S
            cadence = max(0.0, (s2 - s1) * 60 / WINDOW_S)
            out.append({"t": t, "speed": speed, "cadence": cadence,
                        "stride": speed / (cadence / 60) if cadence > 1 else None})
        t = t2
    return out


def assess(tracker_summary: dict, distance_series: list[tuple[float, float]],
           motion: list[MotionSample], mocked_points: int) -> dict:
    flags = set(tracker_summary.get("flags", []))
    warnings: set[str] = set()

    if mocked_points > 0:
        flags.add("mock_location")
    if len(distance_series) > 1 and max_sustained_speed(distance_series) > MAX_SUSTAINED_MS:
        flags.add("too_fast_sustained")

    duration = distance_series[-1][0] - distance_series[0][0] if len(distance_series) > 1 else 0.0
    windows = motion_windows(distance_series, motion) if len(distance_series) > 1 else []
    running = [w for w in windows if w["speed"] >= RUNNING_SPEED_MS]
    # how much of the time spent at running speed is covered by step data
    total_running_s = 0.0
    if len(distance_series) > 1:
        t = distance_series[0][0]
        while t + WINDOW_S <= distance_series[-1][0]:
            d1, d2 = _interp(distance_series, t), _interp(distance_series, t + WINDOW_S)
            if (d2 - d1) / WINDOW_S >= RUNNING_SPEED_MS:
                total_running_s += WINDOW_S
            t += WINDOW_S
    coverage = (len(running) * WINDOW_S / total_running_s) if total_running_s else (1.0 if windows else 0.0)

    cadence = None
    if running:
        cadence = round(sum(w["cadence"] for w in running) / len(running))
        no_steps = sum(1 for w in running if w["cadence"] < NO_STEPS_SPM)
        long_stride = sum(1 for w in running if w["stride"] and w["stride"] > MAX_STRIDE_M)
        if no_steps / len(running) > BAD_SHARE:
            flags.add("no_steps_while_moving")
        if long_stride / len(running) > BAD_SHARE:
            flags.add("stride_too_long")

    if not motion:
        warnings.add("no_motion_data")
    elif total_running_s and coverage < MIN_COVERAGE:
        warnings.add("little_motion_data")

    hard = flags & HARD
    if hard:
        verdict = "flagged"
        trust = max(0, 30 - 10 * (len(hard) - 1))
    elif warnings or not total_running_s or coverage < MIN_COVERAGE:
        verdict = "gps_only"
        trust = 70 if not motion else int(70 + 25 * min(coverage / MIN_COVERAGE, 1.0))
    else:
        verdict = "verified"
        trust = int(min(100, 85 + 15 * coverage))
    total = tracker_summary.get("gps_accepted", 0) + tracker_summary.get("gps_rejected", 0)
    if total and verdict != "flagged":
        trust = max(0, trust - int(40 * tracker_summary.get("gps_rejected", 0) / total))

    return {
        "verdict": verdict,
        "trust": trust,
        "flags": sorted(flags),
        "warnings": sorted(warnings),
        "reasons": [REASONS[f] for f in sorted(flags | warnings) if f in REASONS],
        "avg_cadence_spm": cadence,
        "motion_coverage": round(coverage, 2),
        "duration_s": round(duration, 1),
    }
