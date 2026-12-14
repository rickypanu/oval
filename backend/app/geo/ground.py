"""Ground configuration: where the ground is, its tracks and its boundary."""
import math

from pydantic import BaseModel, Field

from .geofence import convex_hull, inside_with_buffer
from .landmarks import Landmark, to_local
from .projection import LocalProjector
from .tracks import (LANE_COUNT, LANE_WIDTH_M, STD_RADIUS_M, STD_STRAIGHT_M, ClosedTrack,
                     smooth_and_resample, stadium_track)


class TrackConfig(BaseModel):
    id: str
    name: str
    kind: str = Field(pattern="^(stadium|polyline)$")
    straight_m: float = STD_STRAIGHT_M      # stadium only
    radius_m: float = STD_RADIUS_M           # stadium only
    points_latlng: list[list[float]] | None = None  # polyline only: [[lat, lng], ...]
    lanes: int | None = Field(default=None, ge=1, le=10)        # default: 8 for stadium, 1 for a path
    width_m: float | None = Field(default=None, gt=0, le=30)    # running surface width
    surface: str | None = Field(default=None, pattern="^(grass|synthetic|cinder|dirt)$")
    smooth_window: int = Field(default=5, ge=1, le=15)          # 1 = keep a traced line exactly as drawn


def _approx_block(lat: float, lng: float, radius_m: float = 280.0, n: int = 24) -> list[list[float]]:
    """Rough circle around the ground, used as "at the ground" until the real boundary is traced."""
    m_lng = 111_320.0 * math.cos(math.radians(lat))
    return [[lat + radius_m * math.sin(2 * math.pi * k / n) / 110_574.0,
             lng + radius_m * math.cos(2 * math.pi * k / n) / m_lng] for k in range(n)]


# Panjab University Main Sports Ground (Google Maps pin at the centre of the oval).
PU_LAT, PU_LNG = 30.758898, 76.765662


class GroundConfig(BaseModel):
    name: str = "Panjab University Main Sports Ground"
    # Centre of the oval and the angle of its long axis (deg, CCW from east; ~north-south here).
    # Close to the real ground out of the box; the calibration walk makes it exact.
    origin_lat: float = PU_LAT
    origin_lng: float = PU_LNG
    angle_deg: float = 87.0
    buffer_m: float = 20.0               # how far outside the boundary still counts as "at the ground"
    tracks: list[TrackConfig] = Field(default_factory=lambda: [
        TrackConfig(id="track400", name="Main oval", kind="stadium"),
        # The outer jogging loop is added when it is walked/traced (calibration "outer").
    ])
    # "At the ground" area: approximate circle (covers the whole sports block) until traced.
    boundary_latlng: list[list[float]] | None = Field(default_factory=lambda: _approx_block(PU_LAT, PU_LNG))
    calibrated: bool = False
    track_surface: str = Field(default="grass", pattern="^(grass|synthetic|cinder|dirt)$")  # PU's oval: worn dirt
    landmarks: list[Landmark] = Field(default_factory=list)
    version: int = 0                     # +1 on every save; the in-app editor uses it to avoid overwriting newer edits


class Ground:
    """Runtime object built from a GroundConfig (all geometry in local metres)."""

    def __init__(self, cfg: GroundConfig):
        self.cfg = cfg
        self.proj = LocalProjector(cfg.origin_lat, cfg.origin_lng, cfg.angle_deg)
        self.tracks: dict[str, ClosedTrack] = {}
        for t in cfg.tracks:
            if t.kind == "stadium":
                tr = stadium_track(t.id, t.name, t.straight_m, t.radius_m)
                if t.id != "track400":
                    tr.kind = "polyline"     # stadium-shaped placeholder loop, but a path, not a laned track
                self.tracks[t.id] = tr
            else:
                if not t.points_latlng:
                    continue
                xy = [self.proj.to_xy(lat, lng) for lat, lng in t.points_latlng]
                self.tracks[t.id] = ClosedTrack(
                    t.id, t.name, smooth_and_resample(xy, window=t.smooth_window), kind="polyline")
            tr = self.tracks[t.id]
            tr.lanes = t.lanes or (LANE_COUNT if tr.kind == "stadium" else 1)
            tr.width_m = t.width_m or (tr.lanes * LANE_WIDTH_M if tr.kind == "stadium" else 2.0)
            tr.surface = t.surface
        if cfg.boundary_latlng:
            self.boundary = [self.proj.to_xy(lat, lng) for lat, lng in cfg.boundary_latlng]
        else:
            all_pts = [p for tr in self.tracks.values() for p in tr.pts]
            self.boundary = convex_hull(all_pts)
        self.buffer_m = cfg.buffer_m
        self.landmarks_local = [to_local(lm, self.proj, cfg.angle_deg) for lm in cfg.landmarks]

    def in_bounds(self, x: float, y: float) -> bool:
        return inside_with_buffer(x, y, self.boundary, self.buffer_m)

    def latlng_in_bounds(self, lat: float, lng: float) -> bool:
        return self.in_bounds(*self.proj.to_xy(lat, lng))

    def to_dict(self) -> dict:
        return {
            "name": self.cfg.name,
            "origin": {"lat": self.cfg.origin_lat, "lng": self.cfg.origin_lng},
            "angle_deg": self.cfg.angle_deg,
            "buffer_m": self.buffer_m,
            "calibrated": self.cfg.calibrated,
            "version": self.cfg.version,
            "track_surface": self.cfg.track_surface,
            "tracks": [t.to_dict() for t in self.tracks.values()],
            "landmarks": self.landmarks_local,
            "boundary": [[round(x, 2), round(y, 2)] for x, y in self.boundary],
        }


def fit_stadium_origin(points_latlng: list[list[float]]) -> tuple[float, float, float]:
    """From GPS points walked around the 400 m track, estimate its centre and the
    angle of its long axis (principal component of the points)."""
    lat0 = sum(p[0] for p in points_latlng) / len(points_latlng)
    lng0 = sum(p[1] for p in points_latlng) / len(points_latlng)
    proj = LocalProjector(lat0, lng0, 0.0)
    xy = [proj.to_enu(lat, lng) for lat, lng in points_latlng]
    sxx = sum(x * x for x, _ in xy) / len(xy)
    syy = sum(y * y for _, y in xy) / len(xy)
    sxy = sum(x * y for x, y in xy) / len(xy)
    angle = 0.5 * math.degrees(math.atan2(2 * sxy, sxx - syy))
    return lat0, lng0, angle
