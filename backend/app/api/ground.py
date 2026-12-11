from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..db.mongo import utcnow
from ..geo.ground import Ground, GroundConfig, TrackConfig, fit_stadium_origin
from ..geo.landmarks import KIND_DEFAULTS, Landmark, fit_from_walk
from ..services import satellite

router = APIRouter(prefix="/ground", tags=["ground"])


class Calibration(BaseModel):
    track_id: str = Field(pattern="^[a-z0-9_]{2,30}$")
    points: list[list[float]] = Field(min_length=30)   # [[lat, lng], ...] walked around the loop


@router.get("")
async def get_ground(request: Request):
    return request.app.state.ground.to_dict()


def _admin(x_admin_key: str = Header(...)) -> None:
    if x_admin_key != get_settings().admin_key:
        raise HTTPException(403, "wrong admin key")


async def _save(app, cfg: GroundConfig) -> Ground:
    """Persist a new ground config and switch every worker to it."""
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
    if body.track_id == "track400":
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
    return (await _save(app, cfg)).to_dict()


async def load_ground(db) -> Ground:
    doc = await db.ground_config.find_one({"_id": "main"})
    if doc:
        doc.pop("_id", None)
        return Ground(GroundConfig(**doc))
    return Ground(GroundConfig())


# ------------------------------------------------------------------ landmarks
class WalkFit(BaseModel):
    points: list[list[float]] = Field(min_length=8)    # [[lat, lng], ...] walked along the edges/corners


class SurfaceIn(BaseModel):
    track_surface: str = Field(pattern="^(grass|synthetic|cinder)$")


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
    return (await _save(request.app, cfg)).to_dict()


@router.post("/landmarks/bulk", dependencies=[Depends(_admin)])
async def add_landmarks(body: list[Landmark], request: Request, replace: bool = False):
    """Used by scripts/import_osm.py."""
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    cfg.landmarks = list(body) if replace else cfg.landmarks + list(body)
    return (await _save(request.app, cfg)).to_dict()


@router.delete("/landmarks/{landmark_id}", dependencies=[Depends(_admin)])
async def delete_landmark(landmark_id: str, request: Request):
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    before = len(cfg.landmarks)
    cfg.landmarks = [lm for lm in cfg.landmarks if lm.id != landmark_id]
    if len(cfg.landmarks) == before:
        raise HTTPException(404, "landmark not found")
    return (await _save(request.app, cfg)).to_dict()


@router.put("/surface", dependencies=[Depends(_admin)])
async def set_surface(body: SurfaceIn, request: Request):
    cfg = request.app.state.ground.cfg.model_copy(deep=True)
    cfg.track_surface = body.track_surface
    return (await _save(request.app, cfg)).to_dict()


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
