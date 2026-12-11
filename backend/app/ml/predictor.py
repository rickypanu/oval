"""Race-time prediction and fitness trend.

1. Best efforts: fastest 400 m, 800 m, 1 km, 1600 m, 3 km, 5 km, 10 km inside each run.
2. Personal fatigue curve: runners slow down predictably with distance,
   T = a * D^b (Riegel; b = 1.06 for an average runner). With best efforts at
   2+ distances we fit b for THIS runner by weighted least squares on
   log T = log a + b log D (recent efforts weigh more), clamped to 1.01-1.20.
   Sprinters get a higher b (fade more), endurance runners a lower one.
3. Prediction for a target distance uses the nearest anchor effort (in log
   distance) and the fitted exponent; the error band grows with how far we
   extrapolate and how well the curve fits.
4. Fitness trend: Jack Daniels' VDOT (a VO2max estimate from a performance)
   for efforts of 1 km+, best per week, with a linear trend per month.
"""
import math
from dataclasses import dataclass

EFFORT_DISTANCES = [400, 800, 1000, 1600, 3000, 5000, 10000]
PREDICT_DISTANCES = [400, 800, 1600, 3000, 5000, 10000, 21097]
RIEGEL_B = 1.06
B_MIN, B_MAX = 1.01, 1.20
HALF_LIFE_DAYS = 30.0
VDOT_MIN_DISTANCE = 1000


@dataclass
class Effort:
    distance_m: float
    time_s: float
    age_days: float       # how long ago (for recency weighting)
    run_id: str = ""


def best_efforts(series: list[tuple[float, float]], distances=EFFORT_DISTANCES) -> dict[str, float]:
    """Fastest time to cover each distance anywhere in a (t, cumulative distance) series."""
    out: dict[str, float] = {}
    if not series:
        return out
    total = series[-1][1] - series[0][1]
    for target in distances:
        if total < target:
            break
        best, i = None, 0
        for j in range(len(series)):
            while i + 1 < j and series[j][1] - series[i + 1][1] >= target:
                i += 1
            if series[j][1] - series[i][1] >= target:
                # interpolate the exact start point inside [i, i+1] for a fairer time
                (ti, di), (tn, dn) = series[i], series[i + 1]
                over = series[j][1] - series[i][1] - target
                frac = min(1.0, over / (dn - di)) if dn > di else 0.0
                t = series[j][0] - (ti + frac * (tn - ti))
                best = t if best is None or t < best else best
        if best is not None:
            out[str(target)] = round(best, 1)
    return out


def riegel(time_s: float, from_m: float, to_m: float, b: float = RIEGEL_B) -> float:
    return time_s * (to_m / from_m) ** b


def best_per_distance(efforts: list[Effort]) -> list[Effort]:
    best: dict[float, Effort] = {}
    for e in efforts:
        if e.distance_m not in best or e.time_s < best[e.distance_m].time_s:
            best[e.distance_m] = e
    return sorted(best.values(), key=lambda e: e.distance_m)


def fit_exponent(efforts: list[Effort]) -> tuple[float, float, str]:
    """Returns (b, residual_std_of_log_time, method)."""
    pts = best_per_distance(efforts)
    if len(pts) < 2 or pts[-1].distance_m / pts[0].distance_m < 2:
        return RIEGEL_B, 0.04, "riegel"
    xs = [math.log(e.distance_m) for e in pts]
    ys = [math.log(e.time_s) for e in pts]
    ws = [0.5 ** (e.age_days / HALF_LIFE_DAYS) for e in pts]
    sw = sum(ws)
    mx = sum(w * x for w, x in zip(ws, xs)) / sw
    my = sum(w * y for w, y in zip(ws, ys)) / sw
    sxx = sum(w * (x - mx) ** 2 for w, x in zip(ws, xs))
    sxy = sum(w * (x - mx) * (y - my) for w, x, y in zip(ws, xs, ys))
    b = sxy / sxx if sxx > 0 else RIEGEL_B
    b = min(B_MAX, max(B_MIN, b))
    a = my - b * mx
    resid = math.sqrt(sum(w * (y - (a + b * x)) ** 2 for w, x, y in zip(ws, xs, ys)) / sw)
    return b, resid, "personal"


def predict(efforts: list[Effort], targets=PREDICT_DISTANCES) -> dict:
    pts = best_per_distance(efforts)
    if not pts:
        return {"method": None, "exponent": None, "predictions": []}
    b, resid, method = fit_exponent(efforts)
    preds = []
    for d in targets:
        anchor = min(pts, key=lambda e: abs(math.log(d / e.distance_m)))
        t = riegel(anchor.time_s, anchor.distance_m, d, b)
        span = abs(math.log2(d / anchor.distance_m))
        rel = min(0.25, 0.015 + 0.025 * span + resid + (0.02 if method == "riegel" else 0.0))
        preds.append({
            "distance_m": d,
            "time_s": round(t, 1),
            "low_s": round(t * (1 - rel), 1),
            "high_s": round(t * (1 + rel), 1),
            "pace_s_per_km": round(t * 1000 / d),
            "from_distance_m": anchor.distance_m,
            "confidence": "high" if rel < 0.05 else "medium" if rel < 0.10 else "low",
        })
    return {"method": method, "exponent": round(b, 3), "predictions": preds}


def vdot(distance_m: float, time_s: float) -> float:
    """Jack Daniels' VDOT from a race-like effort."""
    t = time_s / 60
    v = distance_m / t                       # metres per minute
    vo2 = -4.60 + 0.182258 * v + 0.000104 * v * v
    pct = 0.8 + 0.1894393 * math.exp(-0.012778 * t) + 0.2989558 * math.exp(-0.1932605 * t)
    return vo2 / pct


def fitness_trend(weekly: list[tuple[int, float]]) -> dict:
    """weekly: (weeks_ago, best VDOT that week). Linear fit -> change per month."""
    if len(weekly) < 2:
        return {"per_month": None, "direction": "not_enough_data"}
    xs = [-w for w, _ in weekly]
    ys = [v for _, v in weekly]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx if sxx else 0.0
    per_month = slope * 4.345
    direction = "improving" if per_month > 0.3 else "declining" if per_month < -0.3 else "steady"
    return {"per_month": round(per_month, 2), "direction": direction}
