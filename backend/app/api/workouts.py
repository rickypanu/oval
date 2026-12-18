from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.security import current_user
from ..db.mongo import utcnow

router = APIRouter(prefix="/workouts", tags=["workouts"])

# The app's camera rep counter supports these; anything at all can be logged manually.
CAMERA_EXERCISES = {"pushups", "squats", "situps", "jumping_jacks", "lunges"}


class WorkoutIn(BaseModel):
    type: str = Field(min_length=2, max_length=30, examples=["pushups", "football", "skipping"])
    reps: int | None = Field(default=None, ge=1, le=5000)
    sets: int | None = Field(default=None, ge=1, le=100)
    duration_min: float | None = Field(default=None, gt=0, le=600)
    source: str = Field(default="manual", pattern="^(manual|camera)$")
    form_score: int | None = Field(default=None, ge=0, le=100)        # camera only: average rep quality
    rep_scores: list[int] | None = Field(default=None, max_length=1000)


@router.post("")
async def log_workout(body: WorkoutIn, request: Request, user=Depends(current_user)):
    wtype = body.type.strip().lower().replace(" ", "_").replace("-", "")
    if body.source == "camera":
        if wtype not in CAMERA_EXERCISES:
            raise HTTPException(422, f"camera counting supports: {', '.join(sorted(CAMERA_EXERCISES))}")
        if not body.reps:
            raise HTTPException(422, "camera workouts need reps")
        if body.rep_scores and (len(body.rep_scores) != body.reps or any(not 0 <= s <= 100 for s in body.rep_scores)):
            raise HTTPException(422, "rep_scores must have one 0-100 score per rep")
    elif body.form_score is not None or body.rep_scores:
        raise HTTPException(422, "form scores come from camera counting only")
    doc = {
        **body.model_dump(),
        "type": wtype,
        "user_id": user["id"],
        "name": user["name"],
        "created_at": utcnow(),
    }
    res = await request.app.state.db.workouts.insert_one(doc)
    doc["id"] = str(res.inserted_id)
    doc.pop("_id", None)
    return doc


def _public(doc: dict) -> dict:
    doc["id"] = str(doc.pop("_id"))
    return doc


@router.get("/feed")
async def feed(request: Request, user=Depends(current_user), limit: int = 50):
    cursor = request.app.state.db.workouts.find({}).sort("created_at", -1).limit(min(limit, 100))
    return [_public(d) async for d in cursor]


@router.get("/me")
async def mine(request: Request, user=Depends(current_user)):
    cursor = request.app.state.db.workouts.find({"user_id": user["id"]}).sort("created_at", -1).limit(100)
    return [_public(d) async for d in cursor]


leaderboard_router = APIRouter(prefix="/leaderboards", tags=["leaderboards"])

ACTIVITY_METRICS = {"act_run": "run", "act_walk": "walk", "act_cycle": "cycle"}
RUN_METRICS = {"best_400m": "best_400m_s", "best_1k": "best_1k_s", "best_5k": "best_5k_s"}


@leaderboard_router.get("")
async def leaderboard(request: Request, metric: str = "best_400m", days: int = 7, user=Depends(current_user)):
    """Fastest times (lower is better) or totals (higher is better) over the last `days`."""
    db = request.app.state.db
    since = utcnow() - timedelta(days=days)
    rows: dict[str, dict] = {}
    if metric in RUN_METRICS:
        field = RUN_METRICS[metric]
        cursor = db.runs.find({"status": "done", "flagged": False, "started_at": {"$gte": since}, field: {"$ne": None}})
        async for r in cursor:
            cur = rows.get(r["user_id"])
            if cur is None or r[field] < cur["value"]:
                rows[r["user_id"]] = {"user_id": r["user_id"], "name": r["name"], "value": r[field],
                                      "verified": (r.get("verification") or {}).get("verdict") == "verified"}
        ranked = sorted(rows.values(), key=lambda x: x["value"])
    elif metric == "distance":
        cursor = db.runs.find({"status": "done", "flagged": False, "started_at": {"$gte": since}})
        async for r in cursor:
            row = rows.setdefault(r["user_id"], {"user_id": r["user_id"], "name": r["name"], "value": 0.0})
            row["value"] += r.get("distance_m", 0.0)
        ranked = sorted(rows.values(), key=lambda x: -x["value"])
    elif metric in ACTIVITY_METRICS:      # distance run / walked / cycled anywhere (not only on the ground)
        cursor = db.activities.find({"type": ACTIVITY_METRICS[metric], "flagged": False, "started_at": {"$gte": since}})
        async for a in cursor:
            row = rows.setdefault(a["user_id"], {"user_id": a["user_id"], "name": a["name"], "value": 0.0})
            row["value"] += a.get("distance_m", 0.0)
        ranked = sorted(rows.values(), key=lambda x: -x["value"])
    else:  # total reps of an exercise, e.g. metric=pushups
        cursor = db.workouts.find({"type": metric, "created_at": {"$gte": since}})
        async for w in cursor:
            row = rows.setdefault(w["user_id"], {"user_id": w["user_id"], "name": w["name"], "value": 0})
            row["value"] += (w.get("reps") or 0) * (w.get("sets") or 1)
        ranked = sorted(rows.values(), key=lambda x: -x["value"])
    return [{"rank": i + 1, **row} for i, row in enumerate(ranked[:50])]
