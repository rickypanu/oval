"""In-app ground editor (admin key only).

The app edits the ground in the same local metre frame it draws (x along the main oval, y across).
Everything is converted back to lat/lng here, so a later calibration or Google Earth import still lines up.

  GET  /ground/edit      the ground as editable shapes (raw traced points, not the smoothed ones)
  PUT  /ground/edit      save the whole edited ground (409 if someone else saved in between)
  GET  /ground/history   the last saves, newest first
  POST /ground/undo      put the ground back to how it was before the last save
  POST /ground/admin/check   is this admin key right?

Shapes can come from dragging on the map, or from a walk with GPS ("walked": true): a walk is
smoothed (tracks), simplified (outlines and lines) or fitted to a rectangle (courts, rings, gates...).
"""
import math
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..db.mongo import utcnow
from ..geo.ground import Ground, GroundConfig, TrackConfig
from ..services.social import iso
from ..geo.landmarks import KIND_DEFAULTS, LINE_KINDS, Landmark, fit_from_walk
from .ground import _admin, _save

router = APIRouter(prefix="/ground", tags=["ground-editor"], dependencies=[Depends(_admin)])

P = list[float]                       # [x, y] in local metres
MAX_POINTS = 2000
MAX_LANDMARKS = 300
MAX_DIST_M = 3000.0                   # nothing in the editor can be further than this from the oval
MAIN_TRACK = "track400"


# ------------------------------------------------------------------ geometry helpers
def _simplify(pts: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    """Douglas-Peucker: drop points that sit within `tol` metres of the line through their neighbours."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        seg = math.hypot(dx, dy)
        best, idx = -1.0, -1
        for i in range(a + 1, b):
            x, y = pts[i]
            d = abs(dy * (x - x1) - dx * (y - y1)) / seg if seg else math.hypot(x - x1, y - y1)
            if d > best:
                best, idx = d, i
        if idx >= 0 and best > tol:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def _smooth_closed(pts: list[tuple[float, float]], window: int = 5) -> list[tuple[float, float]]:
    """Moving average around a closed walk: takes out the GPS wobble before simplifying."""
    n, h = len(pts), window // 2
    if n < window:
        return pts
    return [(sum(pts[(i + k) % n][0] for k in range(-h, h + 1)) / window,
             sum(pts[(i + k) % n][1] for k in range(-h, h + 1)) / window) for i in range(n)]


def _area(pts: list[tuple[float, float]]) -> float:
    n = len(pts)
    return abs(sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))) / 2


def _loop_length(pts: list[tuple[float, float]]) -> float:
    return sum(math.dist(pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts)))


def _check_pts(pts: list[P] | None, what: str, min_n: int) -> list[tuple[float, float]]:
    if not pts or len(pts) < min_n:
        raise HTTPException(422, f"{what} needs at least {min_n} points")
    if len(pts) > MAX_POINTS:
        raise HTTPException(422, f"{what} has too many points (max {MAX_POINTS})")
    out = []
    for p in pts:
        if len(p) != 2 or not all(isinstance(c, (int, float)) and math.isfinite(c) for c in p):
            raise HTTPException(422, f"{what} has a bad point")
        if math.hypot(p[0], p[1]) > MAX_DIST_M:
            raise HTTPException(422, f"{what} has a point {math.hypot(p[0], p[1]) / 1000:.1f} km from the ground")
        out.append((float(p[0]), float(p[1])))
    return out


# ------------------------------------------------------------------ what the app gets
def _shape(lm: Landmark) -> str:
    if lm.kind in LINE_KINDS:
        return "line"
    if lm.kind == "trees":
        return "points"
    if lm.polygon_latlng:
        return "polygon"
    return "rect"


def editable(ground: Ground) -> dict:
    cfg, proj = ground.cfg, ground.proj

    def xy(points_latlng):
        return [[round(c, 2) for c in proj.to_xy(lat, lng)] for lat, lng in points_latlng]

    tracks = []
    for t in cfg.tracks:
        rt = ground.tracks.get(t.id)
        if rt is None:
            continue
        raw = xy(t.points_latlng) if t.kind == "polyline" and t.points_latlng else [[round(x, 2), round(y, 2)] for x, y in rt.pts]
        tracks.append({"id": t.id, "name": t.name, "kind": t.kind, "points": raw, "length_m": round(rt.length, 1),
                       "width_m": rt.width_m, "lanes": rt.lanes, "surface": t.surface, "main": t.id == MAIN_TRACK})
    landmarks = []
    for lm in cfg.landmarks:
        d = {"id": lm.id, "kind": lm.kind, "name": lm.name, "shape": _shape(lm), "surface": lm.surface,
             "length_m": lm.length_m, "width_m": lm.width_m, "height_m": lm.height_m,
             "angle_deg": round(lm.angle_deg - cfg.angle_deg, 2),
             "fence_m": lm.fence_m, "wall_m": lm.wall_m, "roof_m": lm.roof_m, "lanes": lm.lanes}
        if lm.line_latlng:
            d["line"] = xy(lm.line_latlng)
        if lm.points_latlng:
            d["points"] = xy(lm.points_latlng)
        if lm.polygon_latlng:
            d["polygon"] = xy(lm.polygon_latlng)
        if lm.lat is not None and lm.lng is not None:
            d["x"], d["y"] = (round(c, 2) for c in proj.to_xy(lm.lat, lm.lng))
        landmarks.append(d)
    return {
        "version": cfg.version, "name": cfg.name, "origin": {"lat": cfg.origin_lat, "lng": cfg.origin_lng},
        "angle_deg": cfg.angle_deg, "buffer_m": cfg.buffer_m, "track_surface": cfg.track_surface,
        "tracks": tracks,
        "boundary": xy(cfg.boundary_latlng) if cfg.boundary_latlng else [[round(x, 2), round(y, 2)] for x, y in ground.boundary],
        "landmarks": landmarks,
        "kinds": {k: {"label": v["label"], "length_m": v["length_m"], "width_m": v["width_m"],
                      "height_m": v.get("height_m", 0.0),
                      "shape": "line" if k in LINE_KINDS else "points" if k == "trees" else "rect"}
                  for k, v in KIND_DEFAULTS.items()},
    }


# ------------------------------------------------------------------ what the app sends back
class TrackEdit(BaseModel):
    id: str | None = Field(default=None, max_length=30)     # None = a new track
    name: str = Field(min_length=1, max_length=40)
    changed: bool = True
    points: list[P] | None = None
    walked: bool = False
    width_m: float | None = Field(default=None, gt=0, le=30)
    lanes: int | None = Field(default=None, ge=1, le=10)
    surface: str | None = Field(default=None, pattern="^(grass|synthetic|cinder|dirt)$")


class BoundaryEdit(BaseModel):
    points: list[P]
    walked: bool = False


class LandmarkEdit(BaseModel):
    id: str | None = Field(default=None, max_length=40)      # None = a new landmark
    kind: str
    name: str = Field(default="", max_length=60)
    changed: bool = True
    shape: str = Field(default="rect", pattern="^(rect|polygon|line|points)$")
    walked: bool = False
    x: float | None = None
    y: float | None = None
    angle_deg: float = 0.0
    length_m: float | None = Field(default=None, gt=0, le=400)
    width_m: float | None = Field(default=None, gt=0, le=400)
    height_m: float | None = Field(default=None, ge=0, le=60)
    surface: str | None = Field(default=None, max_length=20)
    polygon: list[P] | None = None
    line: list[P] | None = None
    points: list[P] | None = None
    fence_m: float | None = Field(default=None, gt=0, le=10)
    wall_m: float | None = Field(default=None, gt=0, le=10)
    roof_m: float | None = Field(default=None, gt=0, le=30)
    lanes: int | None = Field(default=None, ge=1, le=12)


class GroundEdit(BaseModel):
    version: int
    tracks: list[TrackEdit] = Field(max_length=20)
    boundary: BoundaryEdit | None = None          # None = unchanged
    landmarks: list[LandmarkEdit] = Field(max_length=MAX_LANDMARKS)
    note: str | None = Field(default=None, max_length=120)


def _slug(name: str, taken: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:24] or "track"
    slug, k = base if len(base) >= 2 else f"{base}_t", 2
    while slug in taken:
        slug, k = f"{base}_{k}", k + 1
    return slug


def _build_track(e: TrackEdit, old: TrackConfig | None, ground: Ground, taken: set[str]) -> TrackConfig:
    proj = ground.proj
    t = old.model_copy(deep=True) if old else TrackConfig(id=_slug(e.name, taken), name=e.name, kind="polyline")
    t.name = e.name
    if e.width_m is not None:
        t.width_m = e.width_m
    if e.lanes is not None:
        t.lanes = e.lanes
    if e.surface is not None:
        t.surface = e.surface
    if e.points is not None:
        pts = _check_pts(e.points, f"Track “{e.name}”", 8)
        if e.walked:
            pts = _simplify(pts, 0.05)          # drop repeated spots from standing still
        if _loop_length(pts) < 40:
            raise HTTPException(422, f"Track “{e.name}” is shorter than 40 m: walk or draw the whole loop")
        t.kind = "polyline"
        t.points_latlng = [list(proj.to_latlng(x, y)) for x, y in pts]
        t.smooth_window = 5 if e.walked else (t.smooth_window if old and old.kind == "polyline" else 1)
    elif old is None:
        raise HTTPException(422, f"New track “{e.name}” needs its loop: walk it or draw it")
    return t


def _build_landmark(e: LandmarkEdit, old: Landmark | None, ground: Ground) -> Landmark:
    cfg, proj = ground.cfg, ground.proj
    if e.kind not in KIND_DEFAULTS:
        raise HTTPException(422, f"unknown kind {e.kind}")
    label = e.name or KIND_DEFAULTS[e.kind]["label"]
    data = {"kind": e.kind, "name": e.name, "surface": e.surface, "height_m": e.height_m,
            "fence_m": e.fence_m, "wall_m": e.wall_m, "roof_m": e.roof_m, "lanes": e.lanes}
    if old:
        data["id"] = old.id
    shape = "line" if e.kind in LINE_KINDS else "points" if e.kind == "trees" else e.shape
    if shape == "line":
        pts = _check_pts(e.line, label, 2)
        if e.walked:
            pts = _simplify(pts, 0.8)
        data["line_latlng"] = [list(proj.to_latlng(x, y)) for x, y in pts]
        data["width_m"] = e.width_m
    elif shape == "points":
        pts = _check_pts(e.points, label, 1)
        data["points_latlng"] = [list(proj.to_latlng(x, y)) for x, y in pts]
    elif shape == "polygon":
        pts = _check_pts(e.polygon, label, 3)
        if e.walked:
            pts = _simplify(_smooth_closed(pts, 5), 0.5)
            if len(pts) < 3:
                raise HTTPException(422, f"{label}: the walk is too small to make an outline")
        if _area(pts) < 0.5:
            raise HTTPException(422, f"{label}: the outline has no area")
        data["polygon_latlng"] = [list(proj.to_latlng(x, y)) for x, y in pts]
        data.update(length_m=e.length_m, width_m=e.width_m)
    else:                                           # rect: centre, angle, length x width
        if e.walked:
            pts = _check_pts(e.polygon or e.points, label, 8)
            try:
                fit = fit_from_walk([list(proj.to_latlng(x, y)) for x, y in pts])
            except ValueError as exc:
                raise HTTPException(422, f"{label}: {exc}") from exc
            data.update(lat=fit["lat"], lng=fit["lng"], angle_deg=fit["angle_deg"],
                        length_m=max(fit["length_m"], 0.5), width_m=max(fit["width_m"], 0.5))
        else:
            if e.x is None or e.y is None:
                raise HTTPException(422, f"{label} needs a position")
            _check_pts([[e.x, e.y]], label, 1)
            lat, lng = proj.to_latlng(e.x, e.y)
            data.update(lat=lat, lng=lng, angle_deg=round(e.angle_deg + cfg.angle_deg, 2),
                        length_m=e.length_m, width_m=e.width_m)
    try:
        return Landmark(**data)
    except ValueError as exc:
        raise HTTPException(422, f"{label}: {exc}") from exc


def _diff_note(old: GroundConfig, new: GroundConfig, boundary_changed: bool) -> str:
    o_t, n_t = {t.id: t for t in old.tracks}, {t.id: t for t in new.tracks}
    o_l, n_l = {lm.id: lm for lm in old.landmarks}, {lm.id: lm for lm in new.landmarks}
    parts = []
    added = [n_t[i].name for i in n_t if i not in o_t] + [n_l[i].name for i in n_l if i not in o_l]
    removed = [o_t[i].name for i in o_t if i not in n_t] + [o_l[i].name for i in o_l if i not in n_l]
    changed = [n_t[i].name for i in n_t if i in o_t and n_t[i] != o_t[i]] + \
              [n_l[i].name for i in n_l if i in o_l and n_l[i] != o_l[i]]
    if boundary_changed:
        changed.append("ground boundary")
    for word, names in (("added", added), ("removed", removed), ("changed", changed)):
        if names:
            shown = ", ".join(names[:4]) + (f" +{len(names) - 4} more" if len(names) > 4 else "")
            parts.append(f"{word} {shown}")
    return "; ".join(parts) or "no changes"


# ------------------------------------------------------------------ endpoints
@router.post("/admin/check")
async def admin_check(request: Request):
    return {"ok": True, "version": request.app.state.ground.cfg.version}


@router.get("/edit")
async def get_edit(request: Request):
    return editable(request.app.state.ground)


@router.put("/edit")
async def save_edit(body: GroundEdit, request: Request):
    app = request.app
    ground: Ground = app.state.ground
    cur = ground.cfg
    if body.version != cur.version:
        raise HTTPException(409, f"The ground was changed by someone else while you were editing "
                                 f"(now version {cur.version}). Reload it and make your change again.")
    cfg = cur.model_copy(deep=True)

    # tracks: the list is the whole set; a track left out is deleted (the main oval can't be)
    old_tracks = {t.id: t for t in cur.tracks}
    ids = [e.id for e in body.tracks if e.id]
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "the same track is in the list twice")
    if MAIN_TRACK in old_tracks and MAIN_TRACK not in ids:
        raise HTTPException(422, "The main oval can't be deleted (leaderboards and challenges use it). Redraw it instead.")
    taken = set(old_tracks)
    tracks = []
    for e in body.tracks:
        old = old_tracks.get(e.id) if e.id else None
        if e.id and old is None:
            raise HTTPException(422, f"unknown track {e.id}")
        t = old if (old and not e.changed) else _build_track(e, old, ground, taken)
        taken.add(t.id)
        tracks.append(t)
    cfg.tracks = tracks

    # boundary ("at the ground" area)
    if body.boundary is not None:
        pts = _check_pts(body.boundary.points, "The ground boundary", 3)
        if body.boundary.walked:
            pts = _simplify(_smooth_closed(pts, 7), 1.0)
        if len(pts) < 3 or _area(pts) < 2_000:
            raise HTTPException(422, "The ground boundary is too small (under 2,000 m²): it must go around the whole ground")
        cfg.boundary_latlng = [list(ground.proj.to_latlng(x, y)) for x, y in pts]

    # landmarks: the list is the whole set; one left out is deleted
    old_lms = {lm.id: lm for lm in cur.landmarks}
    lms = []
    for e in body.landmarks:
        old = old_lms.get(e.id) if e.id else None
        lms.append(old if (old and not e.changed) else _build_landmark(e, old, ground))
    cfg.landmarks = lms

    try:
        Ground(cfg)                                  # make sure it all builds before saving
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    note = body.note or _diff_note(cur, cfg, body.boundary is not None)
    new = await _save(app, cfg, note)      # the history entry keeps the ground as it was before this change
    return {"ground": new.to_dict(), "edit": editable(new), "note": note}


@router.get("/history")
async def history(request: Request):
    docs = await request.app.state.db.ground_history.find({}, {"cfg": 0}).sort("saved_at", -1).to_list(40)
    return [{"id": str(d["_id"]), "version": d["version"], "saved_at": iso(d["saved_at"]), "change": d.get("note", "")}
            for d in docs]


@router.post("/undo")
async def undo(request: Request):
    """Go back one save. Undoing again goes back one more."""
    app = request.app
    db = app.state.db
    docs = await db.ground_history.find({}).sort("saved_at", -1).to_list(1)
    if not docs:
        raise HTTPException(404, "Nothing to undo")
    doc = docs[0]
    cfg = GroundConfig(**doc["cfg"])
    new = await _save(app, cfg, keep_history=False)
    await db.ground_history.delete_one({"_id": doc["_id"]})
    return {"ground": new.to_dict(), "edit": editable(new), "undone": doc.get("note", ""), "saved_at": iso(utcnow())}
