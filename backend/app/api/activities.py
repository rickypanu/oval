"""Walks, runs and rides anywhere (not only on the ground), recorded by the phone's GPS and uploaded when finished.

The ground's own run tracking (api/runs.py) counts laps on the traced tracks. This is the other kind: a free route.
The server re-measures the distance itself from the GPS points, and leaves out activities that look like a vehicle
(too fast for the activity) or fake GPS, so the Run / Walk / Cycle leaderboards stay fair.
"""
import math
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.security import current_user
from ..db.mongo import utcnow

router = APIRouter(prefix="/activities", tags=["activities"])

# fastest believable speed for a stretch of the route (m/s); faster than this looks like a vehicle
MAX_SPEED = {"run": 12.0, "walk": 3.4, "cycle": 17.0}
MIN_DURATION_S = 30
MAX_POINTS = 20000
MAX_ACCURACY_M = 40.0


class PointIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    ts: float                                     # milliseconds since 1970 (what the phone's GPS reports)
    accuracy: float | None = Field(default=None, ge=0, le=10000)
    mocked: bool = False


class ActivityIn(BaseModel):
    type: str = Field(pattern="^(run|walk|cycle)$")
    points: list[PointIn] = Field(min_length=2, max_length=MAX_POINTS)


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371008.8
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dphi, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def measure(kind: str, points: list[PointIn]) -> dict:
    """Distance, time and speeds from the GPS points, plus whether it looks genuine."""
    pts = sorted((p for p in points if p.accuracy is None or p.accuracy <= MAX_ACCURACY_M), key=lambda p: p.ts)
    if len(pts) < 2:
        raise HTTPException(422, "not enough accurate GPS points")
    limit = MAX_SPEED[kind]
    distance = moving = fast = 0.0
    speeds: list[float] = []
    prev = pts[0]
    for p in pts[1:]:
        dt = (p.ts - prev.ts) / 1000.0
        if dt <= 0:
            continue
        d = haversine_m((prev.lat, prev.lng), (p.lat, p.lng))
        noise = max(2.0, 0.5 * max(prev.accuracy or 0, p.accuracy or 0))      # standing still jitters by a few metres
        if d >= noise:
            v = d / dt
            if v > limit * 1.15:
                fast += d
            else:
                distance += d
                moving += dt
                speeds.append(v)
        prev = p
    duration = (pts[-1].ts - pts[0].ts) / 1000.0
    if duration < MIN_DURATION_S:
        raise HTTPException(422, f"too short to count (under {MIN_DURATION_S} seconds)")
    flagged, reason = False, None
    if any(p.mocked for p in points):
        flagged, reason = True, "fake GPS was on"
    elif fast > 0.1 * (distance + fast) and fast > 100:
        flagged, reason = True, f"too fast for {kind}: it looks like a vehicle"
    speeds.sort()
    top = speeds[int(0.95 * (len(speeds) - 1))] if speeds else 0.0
    avg = distance / moving if moving > 0 else 0.0
    return {
        "distance_m": round(distance, 1), "duration_s": round(duration), "moving_s": round(moving),
        "avg_speed_ms": round(avg, 2), "max_speed_ms": round(top, 2),
        "avg_pace_s_per_km": round(1000 / avg) if avg > 0.3 else None,
        "flagged": flagged, "flag_reason": reason, "started_at_ms": pts[0].ts, "pts": pts,
    }


def simplify(pts: list[PointIn], keep: int = 300) -> list[list[float]]:
    """A light copy of the route for drawing (about 300 points)."""
    if len(pts) <= keep:
        sel = pts
    else:
        step = (len(pts) - 1) / (keep - 1)
        sel = [pts[round(i * step)] for i in range(keep)]
    return [[round(p.lat, 6), round(p.lng, 6)] for p in sel]


def _public(doc: dict) -> dict:
    doc["id"] = str(doc.pop("_id"))
    doc.pop("user_id", None)
    return doc


@router.post("")
async def save_activity(body: ActivityIn, request: Request, user=Depends(current_user)):
    m = measure(body.type, body.points)
    started = datetime.fromtimestamp(m["started_at_ms"] / 1000, tz=timezone.utc)
    doc = {
        "user_id": user["id"], "name": user["name"], "type": body.type,
        "distance_m": m["distance_m"], "duration_s": m["duration_s"], "moving_s": m["moving_s"],
        "avg_speed_ms": m["avg_speed_ms"], "max_speed_ms": m["max_speed_ms"], "avg_pace_s_per_km": m["avg_pace_s_per_km"],
        "flagged": m["flagged"], "flag_reason": m["flag_reason"],
        "route": simplify(m["pts"]), "started_at": started, "created_at": utcnow(),
    }
    res = await request.app.state.db.activities.insert_one(doc)
    doc["_id"] = res.inserted_id
    return _public(doc)


@router.get("/me")
async def my_activities(request: Request, user=Depends(current_user), limit: int = 30):
    cur = request.app.state.db.activities.find({"user_id": user["id"]}).sort("created_at", -1).limit(min(limit, 100))
    items = []
    async for d in cur:
        d.pop("route", None)                      # the list is light; the route comes with the single activity
        items.append(_public(d))
    return items


@router.get("/{activity_id}")
async def one_activity(activity_id: str, request: Request, user=Depends(current_user)):
    from bson import ObjectId
    from bson.errors import InvalidId
    try:
        oid = ObjectId(activity_id)
    except (InvalidId, TypeError):
        raise HTTPException(404, "not found")
    d = await request.app.state.db.activities.find_one({"_id": oid, "user_id": user["id"]})
    if not d:
        raise HTTPException(404, "not found")
    return _public(d)
