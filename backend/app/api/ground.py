import logging
from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..db.mongo import utcnow
from ..geo.ground import Ground, GroundConfig, TrackConfig, fit_stadium_origin
from ..geo.kml import KmlError, import_kml
from ..geo.landmarks import KIND_DEFAULTS, Landmark, fit_from_walk
from ..services import satellite

router = APIRouter(prefix="/ground", tags=["ground"])
log = logging.getLogger("ovalo.ground")


class Calibration(BaseModel):
    track_id: str = Field(pattern="^[a-z0-9_]{2,30}$")
    points: list[list[float]] = Field(min_length=30)   # [[lat, lng], ...] walked around the loop


@router.get("")
async def get_ground(request: Request):
    return request.app.state.ground.to_dict()


def _admin(x_admin_key: str = Header(...)) -> None:
    if x_admin_key != get_settings().admin_key:
        raise HTTPException(403, "wrong admin key")


HISTORY_KEEP = 40


async def remember(app, note: str) -> None:
    """Keep the ground as it is now, so the change about to be made can be undone."""
    cur: GroundConfig = app.state.ground.cfg
    db = app.state.db
    await db.ground_history.insert_one({"version": cur.version, "saved_at": utcnow(), "note": note,
                                        "cfg": cur.model_dump()})
    old = await db.ground_history.find({}, {"_id": 1}).sort("saved_at", -1).skip(HISTORY_KEEP).to_list(None)
    if old:
        await db.ground_history.delete_many({"_id": {"$in": [d["_id"] for d in old]}})


async def _save(app, cfg: GroundConfig, note: str = "change", keep_history: bool = True) -> Ground:
    """Persist a new ground config and switch every worker to it."""
    if keep_history:
        await remember(app, note)
    cfg.version = app.state.ground.cfg.version + 1
    ground = Ground(cfg)
    await app.state.db.ground_config.replace_one({"_id": "main"}, {"_id": "main", **cfg.model_dump()}, upsert=True)
    app.state.ground = ground
    app.state.hub.ground = ground
    await app.state.hub.backend.bump_ground_version()   # other workers reload within ~10 s
    return ground


@router.post("/calibrate")
async def calibrate(body: Calibration, request: Request, x_admin_key: str = Header(...)):
    """Walk a loop once with the app's calibration mode, then post the GPS points here.

    - track400: fits the track's centre + long-axis angle (standard 400 m shape kept)
    - any other id: stored as a polyline loop (e.g. the outer boundary track)
    """
    if x_admin_key != get_settings().admin_key:
        raise HTTPException(403, "wrong admin key")
    app = request.app
    cfg: GroundConfig = app.state.ground.cfg.model_copy(deep=True)
    main = next((t for t in cfg.tracks if t.id == "track400"), None)
    if body.track_id == "track400" and (main is None or main.kind == "stadium"):
        lat0, lng0, angle = fit_stadium_origin(body.points)
        cfg.origin_lat, cfg.origin_lng, cfg.angle_deg = lat0, lng0, angle
        cfg.calibrated = True
    else:
        match = next((t for t in cfg.tracks if t.id == body.track_id), None)
        if match is None:   # e.g. the outer jogging loop, walked for the first time
            names = {"outer": "Outer jogging track"}
            match = TrackConfig(id=body.track_id, name=names.get(body.track_id, body.track_id), kind="polyline")
            cfg.tracks.append(match)
        match.kind = "polyline"
        match.points_latlng = body.points
        match.smooth_window = 5          # a GPS walk is noisy: smooth it
    return (await _save(app, cfg, f"calibration walk: {body.track_id}")).to_dict()


_DEFAULT_CFG: GroundConfig | None = None


def default_ground_config() -> GroundConfig:
    """The PU ground traced in Google Earth (bundled), or the plain standard stadium."""
    global _DEFAULT_CFG
    if get_settings().default_ground != "pu":
        return GroundConfig()
    if _DEFAULT_CFG is None:
        try:
            data = (Path(__file__).resolve().parent.parent / "geo" / "data" / "pu_ground.kmz").read_bytes()
            _DEFAULT_CFG, _ = import_kml(data)
        except (OSError, KmlError) as exc:      # never fail to start because of the bundled file
            log.warning("bundled PU ground could not be loaded (%s); using the standard stadium", exc)
            _DEFAULT_CFG = GroundConfig()
    return _DEFAULT_CFG.model_copy(deep=True)


async def load_ground(db) -> Ground:
    doc = await db.ground_config.find_one({"_id": "main"})
    if doc:
        doc.pop("_id", None)
        try:
            return Ground(GroundConfig(**doc))
        except Exception as exc:   # a saved config from an older version that no longer validates
            log.warning("saved ground config is invalid (%s); using the default ground", exc)
    return Ground(default_ground_config())


@router.post("/import-kml", dependencies=[Depends(_admin)])
async def import_kml_file(request: Request, keep_satellite: bool = True):
    """Upload a .kml/.kmz traced in Google Earth (raw file as the request body). Replaces the ground.

    curl -X POST -H "X-Admin-Key: ..." --data-binary @Ovalo_PU_Ground.kmz https://<server>/ground/import-kml
    """
    data = await request.body()
    if not data:
        raise HTTPException(422, "send the .kml/.kmz file as the request body")
    current: GroundConfig = request.app.state.ground.cfg
    try:
        cfg, report = import_kml(data, base=current)
    except KmlError as exc:
        raise HTTPException(422, str(exc)) from exc
    ground = await _save(request.app, cfg, "Google Earth import")
    return {"report": report.to_dict(), "ground": ground.to_dict()}


@router.post("/reset", dependencies=[Depends(_admin)])
async def reset_ground(request: Request):
    """Go back to the default ground (forget calibrations, landmarks and imports). Can be undone."""
    await remember(request.app, "reset to the default ground")
    await request.app.state.db.ground_config.delete_one({"_id": "main"})
    cfg = default_ground_config()
    cfg.version = request.app.state.ground.cfg.version + 1
    ground = Ground(cfg)
    request.app.state.ground = ground
    request.app.state.hub.ground = ground
    await request.app.state.hub.backend.bump_ground_version()
    return ground.to_dict()


# ------------------------------------------------------------------ landmarks
class WalkFit(BaseModel):
    points: list[list[float]] = Field(min_length=8)    # [[lat, lng], ...] walked along the edges/corners


class SurfaceIn(BaseModel):
    track_surface: str = Field(pattern="^(grass|synthetic|cinder|dirt)$")


@router.get("/landmark-kinds")
async def landmark_kinds():
    return KIND_DEFAULTS


@router.post("/landmarks/fit", dependencies=[Depends(_admin)])
async def fit_landmark(body: WalkFit):
    """Walked around a field/court: returns its centre, angle and size (smallest enclosing rectangle)."""
    try:
        return fit_from_walk(body.points)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/landmarks", dependencies=[Depends(_admin)])
async def add_landmark(body: Landmark, request: Request):
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    cfg.landmarks = [lm for lm in cfg.landmarks if lm.id != body.id] + [body]
    return (await _save(request.app, cfg, f"added {body.name}")).to_dict()


@router.post("/landmarks/bulk", dependencies=[Depends(_admin)])
async def add_landmarks(body: list[Landmark], request: Request, replace: bool = False):
    """Used by scripts/import_osm.py."""
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    cfg.landmarks = list(body) if replace else cfg.landmarks + list(body)
    return (await _save(request.app, cfg, "bulk landmark import")).to_dict()


@router.delete("/landmarks/{landmark_id}", dependencies=[Depends(_admin)])
async def delete_landmark(landmark_id: str, request: Request):
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    before = len(cfg.landmarks)
    cfg.landmarks = [lm for lm in cfg.landmarks if lm.id != landmark_id]
    if len(cfg.landmarks) == before:
        raise HTTPException(404, "landmark not found")
    return (await _save(request.app, cfg, "deleted a landmark")).to_dict()


@router.put("/surface", dependencies=[Depends(_admin)])
async def set_surface(body: SurfaceIn, request: Request):
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    cfg.track_surface = body.track_surface
    for t in cfg.tracks:
        if t.id == "track400":
            t.surface = body.track_surface        # the main oval follows the picker
    return (await _save(request.app, cfg, "track surface")).to_dict()


# ------------------------------------------------------------------ satellite texture
@router.get("/satellite")
async def satellite_info(request: Request):
    """Where to put the satellite photo in the 3D scene (or available=false)."""
    s = get_settings()
    if not s.satellite_tile_url:
        return {"available": False}
    area = satellite.area_for(request.app.state.ground)
    key = satellite.cache_key(area, s.satellite_zoom, s.satellite_tile_url)
    return {"available": True, "url": f"/ground/satellite.jpg?v={key}", "attribution": s.satellite_attribution,
            **{k: area[k] for k in ("x", "y", "width_m", "height_m", "angle_deg")}}


@router.get("/satellite.jpg")
async def satellite_image(request: Request, v: str = ""):
    s = get_settings()
    if not s.satellite_tile_url:
        raise HTTPException(404, "satellite imagery not configured")
    area = satellite.area_for(request.app.state.ground)
    key = satellite.cache_key(area, s.satellite_zoom, s.satellite_tile_url)
    db = request.app.state.db
    doc = await db.satellite_cache.find_one({"_id": key})
    if doc is None:
        fetch = getattr(request.app.state, "tile_fetcher", None) or satellite.http_fetcher(s.satellite_tile_url)
        try:
            jpg = await satellite.build_image(area["south"], area["west"], area["north"], area["east"],
                                              s.satellite_zoom, fetch)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(502, f"could not build satellite image: {exc}") from exc
        await db.satellite_cache.replace_one({"_id": key}, {"_id": key, "jpg": jpg, "created_at": utcnow()}, upsert=True)
    else:
        jpg = doc["jpg"]
    return Response(content=bytes(jpg), media_type="image/jpeg", headers={"Cache-Control": "public, max-age=604800"})
