"""Closed running loops as polylines in local metres.

Both the 400 m athletics track (generated from IAAF dimensions) and the
irregular outer boundary track (recorded by walking it once) are represented
the same way, so the engine treats them identically.
"""
import bisect
import math
from dataclasses import dataclass

# Standard 400 m track: straights 84.39 m, measurement line of lane 1 sits
# 0.30 m outside the 36.50 m inner kerb -> radius 36.80 m.
# 2 * 84.39 + 2 * pi * 36.80 = 400.00 m
STD_STRAIGHT_M = 84.39
STD_RADIUS_M = 36.80
LANE_WIDTH_M = 1.22
LANE_COUNT = 8


@dataclass
class TrackProjection:
    s: float          # metres along the loop from its start point
    lateral: float    # signed distance from the line, + = outside the loop
    x: float          # snapped point
    y: float
    seg: int          # segment index (used as a search hint next time)


class ClosedTrack:
    def __init__(self, track_id: str, name: str, points: list[tuple[float, float]], kind: str = "polyline"):
        if len(points) < 3:
            raise ValueError("a track needs at least 3 points")
        if math.dist(points[0], points[-1]) < 1e-6:
            points = points[:-1]
        self.id = track_id
        self.name = name
        self.kind = kind
        self.pts = list(points)
        n = len(self.pts)
        self.cum = [0.0]
        for i in range(n):
            self.cum.append(self.cum[-1] + math.dist(self.pts[i], self.pts[(i + 1) % n]))
        self.length = self.cum[-1]
        area2 = sum(
            self.pts[i][0] * self.pts[(i + 1) % n][1] - self.pts[(i + 1) % n][0] * self.pts[i][1]
            for i in range(n)
        )
        self.ccw = area2 > 0
        self.lanes = LANE_COUNT if kind == "stadium" else 1
        self.width_m = LANE_COUNT * LANE_WIDTH_M if kind == "stadium" else 2.0
        self.surface: str | None = None

    # ------------------------------------------------------------------ queries
    def _outward_normal(self, i: int) -> tuple[float, float]:
        n = len(self.pts)
        (x1, y1), (x2, y2) = self.pts[i], self.pts[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        length = math.hypot(dx, dy) or 1.0
        # for a counter-clockwise loop the outside is on the right of travel
        return (dy / length, -dx / length) if self.ccw else (-dy / length, dx / length)

    def _project_segment(self, i: int, x: float, y: float):
        n = len(self.pts)
        (x1, y1), (x2, y2) = self.pts[i], self.pts[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        seg_len2 = dx * dx + dy * dy
        t = 0.0 if seg_len2 == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / seg_len2))
        px, py = x1 + t * dx, y1 + t * dy
        return (x - px) ** 2 + (y - py) ** 2, t, px, py

    def project(self, x: float, y: float, hint: int | None = None, window: int = 25) -> TrackProjection:
        """Nearest point on the loop. With a hint only nearby segments are searched."""
        n = len(self.pts)
        if hint is None or n <= 2 * window:
            candidates = range(n)
        else:
            candidates = ((hint + k) % n for k in range(-window, window + 1))
        best = None
        for i in candidates:
            d2, t, px, py = self._project_segment(i, x, y)
            if best is None or d2 < best[0]:
                best = (d2, i, t, px, py)
        d2, i, t, px, py = best
        if hint is not None and n > 2 * window and math.sqrt(d2) > 15:
            return self.project(x, y, hint=None)  # lost the hint, do a full search
        seg_len = self.cum[i + 1] - self.cum[i]
        s = (self.cum[i] + t * seg_len) % self.length
        nx, ny = self._outward_normal(i)
        lateral = (x - px) * nx + (y - py) * ny
        return TrackProjection(s=s, lateral=lateral, x=px, y=py, seg=i)

    def point_at(self, s: float, offset: float = 0.0) -> tuple[float, float]:
        """Point at distance s along the loop, pushed `offset` metres outward."""
        s %= self.length
        i = min(bisect.bisect_right(self.cum, s) - 1, len(self.pts) - 1)
        seg_len = self.cum[i + 1] - self.cum[i]
        t = 0.0 if seg_len == 0 else (s - self.cum[i]) / seg_len
        (x1, y1), (x2, y2) = self.pts[i], self.pts[(i + 1) % len(self.pts)]
        nx, ny = self._outward_normal(i)
        return x1 + t * (x2 - x1) + offset * nx, y1 + t * (y2 - y1) + offset * ny

    def wrap_delta(self, s_new: float, s_old: float) -> float:
        """Shortest signed movement along the loop from s_old to s_new."""
        d = (s_new - s_old) % self.length
        return d - self.length if d > self.length / 2 else d

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "length_m": round(self.length, 2),
            "lanes": self.lanes,
            "width_m": round(self.width_m, 2),
            "surface": self.surface,
            "points": [[round(px, 3), round(py, 3)] for px, py in self.pts],
        }


# ---------------------------------------------------------------- builders
def stadium_points(straight: float = STD_STRAIGHT_M, radius: float = STD_RADIUS_M,
                   step: float = 1.0) -> list[tuple[float, float]]:
    """Counter-clockwise stadium centred on (0, 0), long axis along x.

    s = 0 is the start of the bottom (home) straight; runners go anti-clockwise
    as in athletics.
    """
    half = straight / 2
    pts: list[tuple[float, float]] = []
    n_straight = max(1, round(straight / step))
    n_arc = max(8, round(math.pi * radius / step))
    for k in range(n_straight):                                   # bottom straight, +x
        pts.append((-half + straight * k / n_straight, -radius))
    for k in range(n_arc):                                        # right bend
        a = -math.pi / 2 + math.pi * k / n_arc
        pts.append((half + radius * math.cos(a), radius * math.sin(a)))
    for k in range(n_straight):                                   # top straight, -x
        pts.append((half - straight * k / n_straight, radius))
    for k in range(n_arc):                                        # left bend
        a = math.pi / 2 + math.pi * k / n_arc
        pts.append((-half + radius * math.cos(a), radius * math.sin(a)))
    return pts


def stadium_track(track_id: str = "track400", name: str = "400 m track",
                  straight: float = STD_STRAIGHT_M, radius: float = STD_RADIUS_M) -> ClosedTrack:
    return ClosedTrack(track_id, name, stadium_points(straight, radius), kind="stadium")


def smooth_and_resample(points: list[tuple[float, float]], step: float = 2.0,
                        window: int = 5) -> list[tuple[float, float]]:
    """Clean a hand-walked GPS loop: circular moving average, then even spacing."""
    n = len(points)
    if n < 3:
        raise ValueError("need at least 3 points")
    if math.dist(points[0], points[-1]) < 1e-6:
        points, n = points[:-1], n - 1
    w = min(window, n)
    half = w // 2
    smooth = []
    for i in range(n):
        xs = [points[(i + k) % n][0] for k in range(-half, half + 1)]
        ys = [points[(i + k) % n][1] for k in range(-half, half + 1)]
        smooth.append((sum(xs) / len(xs), sum(ys) / len(ys)))
    raw = ClosedTrack("tmp", "tmp", smooth)
    count = max(8, round(raw.length / step))
    return [raw.point_at(raw.length * k / count) for k in range(count)]


def display_offset(lane: int) -> float:
    """Outward offset from the lane-1 measurement line to the middle of `lane`."""
    return (lane - 1) * LANE_WIDTH_M + (LANE_WIDTH_M / 2 - 0.30)
