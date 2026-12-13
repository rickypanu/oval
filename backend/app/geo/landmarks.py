"""Landmarks around the ground: hockey turf, football/cricket grounds, courts,
pool, buildings, stands, gates and trees.

Each landmark is stored in real-world coordinates (lat/lng + compass-free
angle + size in metres), so it stays correct even after the track is
re-calibrated. The app gets them converted into the same local metre frame
as the tracks.

Placing them accurately:
  1. walk the edge of a field/court with the app -> min-area rectangle fit
     gives centre, angle, length and width (GPS error averages out);
  2. or stand in the middle, use the standard size, then nudge/rotate it over
     the satellite image in the editor;
  3. or import what OpenStreetMap already has (scripts/import_osm.py).
"""
import math
import uuid

from pydantic import BaseModel, Field, model_validator

from .geofence import convex_hull
from .projection import LocalProjector

# Standard sizes (length x width, metres). Cricket uses length = width = boundary diameter.
KIND_DEFAULTS: dict[str, dict] = {
    "hockey": {"length_m": 91.4, "width_m": 55.0, "label": "Hockey turf"},
    "football": {"length_m": 100.0, "width_m": 64.0, "label": "Football ground"},
    "cricket": {"length_m": 130.0, "width_m": 130.0, "label": "Cricket ground"},
    "basketball": {"length_m": 28.0, "width_m": 15.0, "label": "Basketball court"},
    "volleyball": {"length_m": 18.0, "width_m": 9.0, "label": "Volleyball court"},
    "tennis": {"length_m": 23.77, "width_m": 10.97, "label": "Tennis court"},
    "kabaddi": {"length_m": 13.0, "width_m": 10.0, "label": "Kabaddi court"},
    "netball": {"length_m": 30.5, "width_m": 15.25, "label": "Netball court"},
    "swimming_pool": {"length_m": 50.0, "width_m": 25.0, "label": "Swimming pool"},
    "building": {"length_m": 30.0, "width_m": 15.0, "height_m": 8.0, "label": "Building"},
    "stand": {"length_m": 40.0, "width_m": 8.0, "height_m": 4.0, "label": "Spectator stand"},
    "gate": {"length_m": 4.0, "width_m": 1.0, "height_m": 3.0, "label": "Gate"},
    "trees": {"length_m": 0.0, "width_m": 0.0, "label": "Trees"},
    "area": {"length_m": 20.0, "width_m": 20.0, "label": "Area"},
    # added for grounds traced in Google Earth
    "boxing": {"length_m": 6.1, "width_m": 6.1, "height_m": 1.0, "label": "Boxing ring"},
    "climbing": {"length_m": 6.0, "width_m": 2.0, "height_m": 6.0, "label": "Rope climbing frame"},
    "court": {"length_m": 28.0, "width_m": 15.0, "label": "Court"},
    "pitch": {"length_m": 20.12, "width_m": 3.05, "label": "Cricket pitch"},
    "sprint": {"length_m": 100.0, "width_m": 7.32, "label": "Sprint lanes"},
    "light": {"length_m": 1.0, "width_m": 1.0, "height_m": 12.0, "label": "Floodlight"},
    "footpath": {"length_m": 0.0, "width_m": 2.0, "label": "Footpath"},
    "road": {"length_m": 0.0, "width_m": 7.0, "label": "Road"},
    "wall": {"length_m": 0.0, "width_m": 0.25, "height_m": 2.0, "label": "Wall"},
    "fence": {"length_m": 0.0, "width_m": 0.1, "height_m": 2.0, "label": "Fence"},
}
LINE_KINDS = ("footpath", "road", "wall", "fence")        # drawn along a line, not around a centre
KINDS = tuple(KIND_DEFAULTS)


class Landmark(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:10])
    kind: str = Field(pattern="^(" + "|".join(KINDS) + ")$")
    name: str = Field(default="", max_length=60)
    lat: float | None = None
    lng: float | None = None
    angle_deg: float = 0.0                       # long side direction, CCW from east
    length_m: float | None = Field(default=None, gt=0, le=400)
    width_m: float | None = Field(default=None, gt=0, le=400)
    height_m: float | None = Field(default=None, ge=0, le=60)
    surface: str | None = Field(default=None, max_length=20)   # e.g. "synthetic", "grass", "clay", "cement"
    polygon_latlng: list[list[float]] | None = None             # buildings/areas with an exact outline
    points_latlng: list[list[float]] | None = None              # trees: one point per tree
    line_latlng: list[list[float]] | None = None                # footpaths, roads, walls, fences
    fence_m: float | None = Field(default=None, gt=0, le=10)    # see-through fence around an area (height)
    wall_m: float | None = Field(default=None, gt=0, le=10)     # solid wall around an area (height)
    roof_m: float | None = Field(default=None, gt=0, le=30)     # roofed (e.g. a covered boxing ring)
    lanes: int | None = Field(default=None, ge=1, le=12)        # sprint lanes

    @model_validator(mode="after")
    def _fill(self):
        d = KIND_DEFAULTS[self.kind]
        if not self.name:
            self.name = d["label"]
        if self.length_m is None and d["length_m"]:
            self.length_m = d["length_m"]
        if self.width_m is None and d["width_m"]:
            self.width_m = d["width_m"]
        if self.height_m is None:
            self.height_m = d.get("height_m", 0.0)
        if self.kind == "trees":
            if not self.points_latlng:
                raise ValueError("trees need points_latlng")
        elif self.kind in LINE_KINDS:
            if not self.line_latlng or len(self.line_latlng) < 2:
                raise ValueError(f"a {self.kind} needs line_latlng (2+ points)")
        elif self.polygon_latlng is None and (self.lat is None or self.lng is None):
            raise ValueError("a landmark needs lat/lng (centre) or polygon_latlng")
        return self


def min_area_rect(points: list[tuple[float, float]]) -> dict:
    """Smallest rectangle around the points (rotating calipers over the convex hull).
    Returns centre, angle of the long side (deg, CCW from +x), length >= width."""
    hull = convex_hull(points)
    if len(hull) < 3:
        raise ValueError("need at least 3 distinct points")
    best = None
    for i in range(len(hull)):
        (x1, y1), (x2, y2) = hull[i], hull[(i + 1) % len(hull)]
        a = math.atan2(y2 - y1, x2 - x1)
        c, s = math.cos(a), math.sin(a)
        us = [x * c + y * s for x, y in hull]
        vs = [-x * s + y * c for x, y in hull]
        area = (max(us) - min(us)) * (max(vs) - min(vs))
        if best is None or area < best[0]:
            best = (area, a, min(us), max(us), min(vs), max(vs))
    _, a, u0, u1, v0, v1 = best
    c, s = math.cos(a), math.sin(a)
    cu, cv = (u0 + u1) / 2, (v0 + v1) / 2
    cx, cy = cu * c - cv * s, cu * s + cv * c
    length, width = u1 - u0, v1 - v0
    angle = math.degrees(a)
    if width > length:
        length, width, angle = width, length, angle + 90
    angle = (angle + 90) % 180 - 90          # a rectangle looks the same rotated by 180 deg
    return {"x": cx, "y": cy, "angle_deg": angle, "length_m": length, "width_m": width}


def _median(xs: list[float]) -> float:
    xs = sorted(xs)
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def fit_from_walk(points_latlng: list[list[float]]) -> dict:
    """Walked the edge (or corners) of a field: return lat/lng, angle and size.

    The smallest enclosing rectangle gives the orientation, but GPS noise pushes its
    sides outwards (it hugs the worst points). Each side is therefore re-estimated as
    the median of the points walked along it, which cancels the noise."""
    lat0 = sum(p[0] for p in points_latlng) / len(points_latlng)
    lng0 = sum(p[1] for p in points_latlng) / len(points_latlng)
    proj = LocalProjector(lat0, lng0, 0.0)          # unrotated east/north metres
    pts = [proj.to_enu(lat, lng) for lat, lng in points_latlng]
    r = min_area_rect(pts)
    cx, cy = r["x"], r["y"]
    hl, hw = r["length_m"] / 2, r["width_m"] / 2

    def sides_at(angle_deg: float):
        a = math.radians(angle_deg)
        c, s = math.cos(a), math.sin(a)
        us = [(x - cx) * c + (y - cy) * s for x, y in pts]
        vs = [-(x - cx) * s + (y - cy) * c for x, y in pts]
        band = 0.2
        groups = {
            "u0": [u for u, v in zip(us, vs) if u < -hl * (1 - band) and abs(v) < hw * (1 - band / 2)],
            "u1": [u for u, v in zip(us, vs) if u > hl * (1 - band) and abs(v) < hw * (1 - band / 2)],
            "v0": [v for u, v in zip(us, vs) if v < -hw * (1 - band) and abs(u) < hl * (1 - band / 2)],
            "v1": [v for u, v in zip(us, vs) if v > hw * (1 - band) and abs(u) < hl * (1 - band / 2)],
        }
        if not all(len(g) >= 3 for g in groups.values()):
            return None
        u0, u1, v0, v1 = (_median(groups[k]) for k in ("u0", "u1", "v0", "v1"))
        # misfit: how far each point is from the nearest side of this rectangle
        cost = sum(min(abs(u - u0), abs(u - u1), abs(v - v0), abs(v - v1)) for u, v in zip(us, vs))
        return cost, (c, s, u0, u1, v0, v1)

    # the hull's angle is thrown off by noisy points: search nearby angles for the best-fitting sides
    best = None
    for k in range(-24, 25):
        cand = r["angle_deg"] + k * 0.25
        res = sides_at(cand)
        if res and (best is None or res[0] < best[0]):
            best = (res[0], cand, res[1])
    if best is not None:
        _, angle, (c, s, u0, u1, v0, v1) = best
        cu, cv = (u0 + u1) / 2, (v0 + v1) / 2
        r = {"x": cx + cu * c - cv * s, "y": cy + cu * s + cv * c, "angle_deg": angle,
             "length_m": u1 - u0, "width_m": v1 - v0}
    lat, lng = proj.to_latlng(r["x"], r["y"])
    return {"lat": lat, "lng": lng, "angle_deg": round(r["angle_deg"], 1),
            "length_m": round(r["length_m"], 1), "width_m": round(r["width_m"], 1)}


def to_local(lm: Landmark, proj: LocalProjector, frame_angle_deg: float) -> dict:
    """Landmark in the ground's local frame (same as the tracks), for the app."""
    out = {
        "id": lm.id, "kind": lm.kind, "name": lm.name, "surface": lm.surface,
        "length_m": lm.length_m, "width_m": lm.width_m, "height_m": lm.height_m,
        "angle_deg": round(lm.angle_deg - frame_angle_deg, 2),
    }
    for extra in ("fence_m", "wall_m", "roof_m", "lanes"):
        if getattr(lm, extra) is not None:
            out[extra] = getattr(lm, extra)
    if lm.kind in LINE_KINDS:
        out["line"] = [[round(c, 2) for c in proj.to_xy(lat, lng)] for lat, lng in lm.line_latlng]
        xs, ys = zip(*out["line"])
        out["x"], out["y"] = sum(xs) / len(xs), sum(ys) / len(ys)
        return out
    if lm.kind == "trees":
        out["points"] = [[round(c, 2) for c in proj.to_xy(lat, lng)] for lat, lng in lm.points_latlng]
        xs, ys = zip(*out["points"])
        out["x"], out["y"] = sum(xs) / len(xs), sum(ys) / len(ys)
        return out
    if lm.polygon_latlng:
        out["polygon"] = [[round(c, 2) for c in proj.to_xy(lat, lng)] for lat, lng in lm.polygon_latlng]
    if lm.lat is not None:
        out["x"], out["y"] = (round(c, 2) for c in proj.to_xy(lm.lat, lm.lng))
    else:
        xs, ys = zip(*out["polygon"])
        out["x"], out["y"] = sum(xs) / len(xs), sum(ys) / len(ys)
    return out


def footprint_local(lm_local: dict) -> list[tuple[float, float]]:
    """Corner points (or outline/tree points) in local metres: used for the satellite bounds."""
    if lm_local.get("polygon"):
        return [tuple(p) for p in lm_local["polygon"]]
    if lm_local.get("points"):
        return [tuple(p) for p in lm_local["points"]]
    if lm_local.get("line"):
        return [tuple(p) for p in lm_local["line"]]
    a = math.radians(lm_local["angle_deg"])
    hl, hw = (lm_local["length_m"] or 0) / 2, (lm_local["width_m"] or 0) / 2
    if lm_local["kind"] == "cricket":
        hw = hl
    c, s = math.cos(a), math.sin(a)
    return [(lm_local["x"] + u * c - v * s, lm_local["y"] + u * s + v * c)
            for u, v in ((-hl, -hw), (hl, -hw), (hl, hw), (-hl, hw))]
