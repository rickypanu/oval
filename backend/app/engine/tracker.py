"""RunTracker: turns a stream of raw GPS pings into distance, laps and pace.

Pipeline per ping:
  reject bad fix -> project to metres -> geofence -> teleport check
  -> Kalman smooth -> pick nearest track (with hysteresis)
  -> snap to track (s = metres along loop) -> unwrap s -> distance, laps, pace
"""
import math
from dataclasses import dataclass, field

from ..geo.ground import Ground
from ..ml.predictor import best_efforts
from .kalman import Kalman2D

MAX_ACCURACY_M = 20.0     # ignore fixes worse than this
MAX_SPEED_MS = 12.0       # faster than any human sprint -> GPS jump
OFF_TRACK_M = 12.0        # further than this from every loop -> "on field"
SWITCH_MARGIN_M = 4.0     # another loop must be this much closer before switching
MIN_LAP_SECONDS = 45.0    # 400 m world record is 43.03 s; faster laps get flagged


@dataclass
class Ping:
    lat: float
    lng: float
    accuracy: float
    ts: float  # unix seconds


@dataclass
class Lap:
    n: int
    track_id: str
    time_s: float
    ended_at: float


@dataclass
class RunTracker:
    ground: Ground
    kf: Kalman2D = field(default_factory=Kalman2D)
    status: str = "waiting"            # waiting | on_track | on_field | outside
    track_id: str | None = None
    s: float | None = None
    seg_hint: int | None = None
    x: float | None = None
    y: float | None = None
    t_first: float | None = None
    t_last: float | None = None
    distance_m: float = 0.0
    progress_m: float = 0.0            # signed net distance on current loop since lap start ref
    track_laps: int = 0
    lap_start_t: float | None = None
    laps: list[Lap] = field(default_factory=list)
    speed_ms: float = 0.0
    accepted: int = 0
    rejected: int = 0
    flags: set[str] = field(default_factory=set)
    series: list[tuple[float, float]] = field(default_factory=list)  # (t, distance) for best efforts
    path: list[tuple[float, float, float]] = field(default_factory=list)  # (t, x, y) smoothed, for run maps
    _last_raw: tuple[float, float, float] | None = None

    # ------------------------------------------------------------------ public
    def add(self, p: Ping) -> bool:
        if p.accuracy > MAX_ACCURACY_M:
            self.rejected += 1
            return False
        if self.t_last is not None and p.ts <= self.t_last:
            return False  # duplicate or out of order
        x, y = self.ground.proj.to_xy(p.lat, p.lng)
        if not self.ground.in_bounds(x, y):
            self.status = "outside"
            self.rejected += 1
            self._break_continuity()
            return False
        if self._last_raw is not None:
            lx, ly, lt = self._last_raw
            jump = math.hypot(x - lx, y - ly)
            if jump > MAX_SPEED_MS * (p.ts - lt) + 2 * p.accuracy:
                self.rejected += 1
                return False
        self._last_raw = (x, y, p.ts)

        fx, fy = self.kf.update(x, y, p.accuracy, p.ts)
        self.x, self.y = fx, fy
        self.path.append((p.ts, fx, fy))
        if self.t_first is None:
            self.t_first = p.ts
        dt = p.ts - self.t_last if self.t_last is not None else 0.0
        self.t_last = p.ts
        self.accepted += 1

        track, proj = self._choose_track(fx, fy)
        if track is None:
            self.status = "on_field"
            self._break_continuity()
            self.series.append((p.ts, self.distance_m))
            self._update_speed(p.ts)
            return True

        if track.id != self.track_id:          # joined / switched loop
            self.track_id = track.id
            self.s = None
            self.progress_m = 0.0
            self.track_laps = 0
            self.lap_start_t = p.ts
        self.status = "on_track"
        self.seg_hint = proj.seg

        if self.s is not None and dt > 0:
            ds = track.wrap_delta(proj.s, self.s)
            if abs(ds) / dt <= MAX_SPEED_MS * 1.5:  # raw teleports already removed above
                self.distance_m += abs(ds)
                prev_progress = self.progress_m
                self.progress_m += ds
                self._count_laps(track, prev_progress, ds, p.ts - dt, dt)
        if self.lap_start_t is None:
            self.lap_start_t = p.ts
        self.s = proj.s
        self.series.append((p.ts, self.distance_m))
        self._update_speed(p.ts)
        return True

    def snapshot(self) -> dict:
        pace = 1000 / self.speed_ms if self.speed_ms > 0.5 else None
        return {
            "status": self.status,
            "track_id": self.track_id,
            "s": round(self.s, 2) if self.s is not None else None,
            "x": round(self.x, 2) if self.x is not None else None,
            "y": round(self.y, 2) if self.y is not None else None,
            "distance_m": round(self.distance_m, 1),
            "laps": len(self.laps),
            "last_lap_s": round(self.laps[-1].time_s, 1) if self.laps else None,
            "speed_ms": round(self.speed_ms, 2),
            "pace_s_per_km": round(pace) if pace else None,
            "duration_s": round(self.t_last - self.t_first, 1) if self.t_first is not None else 0.0,
        }

    def summary(self) -> dict:
        snap = self.snapshot()
        total = self.accepted + self.rejected
        if total >= 20 and self.rejected / total > 0.3:
            self.flags.add("poor_gps")
        dur = snap["duration_s"]
        avg_pace = round(dur / (self.distance_m / 1000)) if self.distance_m > 50 else None
        laps400 = [lap.time_s for lap in self.laps if lap.track_id == "track400"]
        return {
            "distance_m": snap["distance_m"],
            "duration_s": dur,
            "avg_pace_s_per_km": avg_pace,
            "laps": [{"n": lap.n, "track_id": lap.track_id, "time_s": round(lap.time_s, 1)} for lap in self.laps],
            "best_400m_s": round(min(laps400), 1) if laps400 else None,
            "best_1k_s": self.best_effort(1000),
            "best_5k_s": self.best_effort(5000),
            "best_efforts": best_efforts(self.series),
            "flags": sorted(self.flags),
            "gps_accepted": self.accepted,
            "gps_rejected": self.rejected,
        }

    def splits(self, split_m: float | None = None, max_points: int = 200) -> dict:
        """Per-split times, a pace-over-time series and a smoothed path (for charts and the run map)."""
        series = self.series
        if not series:
            return {"split_m": split_m or 200, "splits": [], "pace": [], "path": []}
        total = series[-1][1]
        split_m = split_m or (200.0 if total < 3000 else 1000.0)
        t0 = series[0][0]

        def time_at(d: float) -> float:
            # first moment the cumulative distance reaches d (linear interpolation)
            lo, hi = 0, len(series) - 1
            while lo < hi:
                mid = (lo + hi) // 2
                if series[mid][1] < d:
                    lo = mid + 1
                else:
                    hi = mid
            if lo == 0:
                return series[0][0]
            (ta, da), (tb, db) = series[lo - 1], series[lo]
            return ta + (tb - ta) * ((d - da) / (db - da) if db > da else 1.0)

        splits, prev_t, n = [], t0, 1
        while n * split_m <= total + 1e-6:
            t = time_at(n * split_m)
            splits.append({"n": n, "distance_m": round(n * split_m), "time_s": round(t - prev_t, 1),
                           "pace_s_per_km": round((t - prev_t) * 1000 / split_m)})
            prev_t, n = t, n + 1
        if total - (n - 1) * split_m >= 50:          # partial last split
            rest = total - (n - 1) * split_m
            t = series[-1][0]
            splits.append({"n": n, "distance_m": round(total), "time_s": round(t - prev_t, 1),
                           "pace_s_per_km": round((t - prev_t) * 1000 / rest), "partial": True})

        pace = []
        step = max(1, len(series) // max_points)
        j = 0
        for i in range(0, len(series), step):
            t, d = series[i]
            while j < i and t - series[j][0] > 30:          # 30 s window
                j += 1
            dt, dd = t - series[j][0], d - series[j][1]
            pace.append({"t_s": round(t - t0, 1), "distance_m": round(d, 1),
                         "pace_s_per_km": round(dt * 1000 / dd) if dd > 5 and dt >= 10 else None})
        pstep = max(1, len(self.path) // 300)
        path = [[round(x, 1), round(y, 1)] for _, x, y in self.path[::pstep]]
        return {"split_m": split_m, "splits": splits, "pace": pace, "path": path}

    def best_effort(self, target_m: float) -> float | None:
        """Fastest time to cover target_m anywhere in the run (two pointers)."""
        pts = self.series
        if not pts or pts[-1][1] - pts[0][1] < target_m:
            return None
        best = None
        i = 0
        for j in range(len(pts)):
            while i + 1 < j and pts[j][1] - pts[i + 1][1] >= target_m:
                i += 1
            if pts[j][1] - pts[i][1] >= target_m:
                t = pts[j][0] - pts[i][0]
                best = t if best is None or t < best else best
        return round(best, 1) if best is not None else None

    # ------------------------------------------------------ (de)serialisation
    _PLAIN = ("status", "track_id", "s", "seg_hint", "x", "y", "t_first", "t_last", "distance_m", "progress_m",
              "track_laps", "lap_start_t", "speed_ms", "accepted", "rejected")

    def to_state(self, keep_last: int | None = None) -> dict:
        """JSON-safe state, so another server worker can continue this run (Redis mode).
        keep_last trims the history: live stats only need the last few seconds, and the
        saved result is always recomputed from the stored GPS points."""
        cut = (lambda xs: xs[-keep_last:]) if keep_last else (lambda xs: xs)
        st = {k: getattr(self, k) for k in self._PLAIN}
        st.update(
            kf=self.kf.to_state(),
            laps=[[lap.n, lap.track_id, lap.time_s, lap.ended_at] for lap in self.laps],
            flags=sorted(self.flags),
            series=[list(p) for p in cut(self.series)],
            path=[list(p) for p in cut(self.path)],
            last_raw=list(self._last_raw) if self._last_raw else None,
        )
        return st

    @classmethod
    def from_state(cls, ground: Ground, st: dict) -> "RunTracker":
        tr = cls(ground=ground, kf=Kalman2D.from_state(st["kf"]))
        for k in cls._PLAIN:
            setattr(tr, k, st[k])
        tr.laps = [Lap(n=n, track_id=tid, time_s=ts, ended_at=e) for n, tid, ts, e in st["laps"]]
        tr.flags = set(st["flags"])
        tr.series = [tuple(p) for p in st["series"]]
        tr.path = [tuple(p) for p in st["path"]]
        tr._last_raw = tuple(st["last_raw"]) if st["last_raw"] else None
        return tr

    # ----------------------------------------------------------------- helpers
    def _update_speed(self, now: float, window_s: float = 10.0) -> None:
        """Speed over the last ~10 s of distance: much steadier than ping-to-ping."""
        i = len(self.series) - 1
        while i > 0 and now - self.series[i - 1][0] <= window_s:
            i -= 1
        t_then, d_then = self.series[max(i - 1, 0)] if i > 0 else self.series[0]
        span = now - t_then
        self.speed_ms = (self.distance_m - d_then) / span if span >= 3 else 0.0

    def _break_continuity(self) -> None:
        self.s = None
        self.track_id = None
        self.seg_hint = None

    def _choose_track(self, x: float, y: float):
        current = self.ground.tracks.get(self.track_id) if self.track_id else None
        best_track, best_proj = None, None
        for tr in self.ground.tracks.values():
            proj = tr.project(x, y, hint=self.seg_hint if tr is current else None)
            if best_proj is None or abs(proj.lateral) < abs(best_proj.lateral):
                best_track, best_proj = tr, proj
        if current is not None and best_track is not current:
            cur_proj = current.project(x, y, hint=self.seg_hint)
            if abs(cur_proj.lateral) <= abs(best_proj.lateral) + SWITCH_MARGIN_M and abs(cur_proj.lateral) <= OFF_TRACK_M:
                best_track, best_proj = current, cur_proj
        if best_proj is None or abs(best_proj.lateral) > OFF_TRACK_M:
            return None, None
        return best_track, best_proj

    def _count_laps(self, track, prev_progress: float, ds: float, t_prev: float, dt: float) -> None:
        # A lap = one full loop of net progress (either direction) since joining this loop.
        while abs(self.progress_m) >= (self.track_laps + 1) * track.length:
            target = (self.track_laps + 1) * track.length
            frac = (target - abs(prev_progress)) / abs(ds) if ds else 1.0
            t_cross = t_prev + max(0.0, min(1.0, frac)) * dt
            lap_time = t_cross - (self.lap_start_t or t_cross)
            self.track_laps += 1
            self.laps.append(Lap(n=len(self.laps) + 1, track_id=track.id, time_s=lap_time, ended_at=t_cross))
            if track.id == "track400" and lap_time < MIN_LAP_SECONDS:
                self.flags.add("impossible_lap")
            self.lap_start_t = t_cross
