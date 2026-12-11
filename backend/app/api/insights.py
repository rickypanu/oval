from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request

from ..core.security import current_user
from ..db.mongo import utcnow
from ..ml.coach import build_facts, coach_note
from ..ml.predictor import VDOT_MIN_DISTANCE, Effort, best_per_distance, fitness_trend, predict, vdot
from .runs import _oid, _public_run, _replay

router = APIRouter(tags=["insights"])

LEGACY_FIELDS = {"400": "best_400m_s", "1000": "best_1k_s", "5000": "best_5k_s"}


def _aware(dt):
    from datetime import timezone
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


async def collect_efforts(db, user_id: str, days: int = 90) -> list[Effort]:
    now = utcnow()
    efforts = []
    q = {"user_id": user_id, "status": "done", "flagged": False, "started_at": {"$gte": now - timedelta(days=days)}}
    async for r in db.runs.find(q):
        age = (now - _aware(r["started_at"])).total_seconds() / 86400
        be = dict(r.get("best_efforts") or {})
        for d, field in LEGACY_FIELDS.items():          # runs saved before best_efforts existed
            if d not in be and r.get(field):
                be[d] = r[field]
        efforts += [Effort(float(d), float(t), age, str(r["_id"])) for d, t in be.items()]
    return efforts


@router.get("/me/insights")
async def insights(request: Request, user=Depends(current_user)):
    db = request.app.state.db
    efforts = await collect_efforts(db, user["id"])
    prediction = predict(efforts)

    # fitness: best VDOT per week from efforts of 1 km or more
    weekly: dict[int, float] = {}
    for e in efforts:
        if e.distance_m >= VDOT_MIN_DISTANCE:
            week = int(e.age_days // 7)
            weekly[week] = max(weekly.get(week, 0.0), vdot(e.distance_m, e.time_s))
    series = sorted(weekly.items(), reverse=True)        # oldest first
    now = utcnow()
    totals = {"week_m": 0.0, "month_m": 0.0, "runs_month": 0}
    async for r in db.runs.find({"user_id": user["id"], "status": "done", "started_at": {"$gte": now - timedelta(days=30)}}):
        totals["month_m"] += r.get("distance_m", 0.0)
        totals["runs_month"] += 1
        if _aware(r["started_at"]) >= now - timedelta(days=7):
            totals["week_m"] += r.get("distance_m", 0.0)

    form: dict[str, dict] = {}
    q = {"user_id": user["id"], "source": "camera", "form_score": {"$ne": None}, "created_at": {"$gte": now - timedelta(days=30)}}
    async for w in db.workouts.find(q).sort("created_at", 1):
        f = form.setdefault(w["type"], {"type": w["type"], "sessions": 0, "reps": 0, "avg_form": 0.0, "last_form": None})
        f["avg_form"] = (f["avg_form"] * f["sessions"] + w["form_score"]) / (f["sessions"] + 1)
        f["sessions"] += 1
        f["reps"] += w.get("reps") or 0
        f["last_form"] = w["form_score"]
    for f in form.values():
        f["avg_form"] = round(f["avg_form"])

    return {
        "prediction": prediction,
        "best_efforts": [{"distance_m": e.distance_m, "time_s": e.time_s, "run_id": e.run_id} for e in best_per_distance(efforts)],
        "fitness": {
            "weekly": [{"weeks_ago": w, "vdot": round(v, 1)} for w, v in series],
            "current_vdot": round(series[-1][1], 1) if series else None,
            "trend": fitness_trend(series),
        },
        "totals": {k: round(v, 1) if isinstance(v, float) else v for k, v in totals.items()},
        "form": sorted(form.values(), key=lambda f: -f["sessions"]),
    }


async def generate_coach(app, run_id: str, force: bool = False) -> dict | None:
    """Write (or reuse) the coach note for a finished run and store it on the run."""
    db = app.state.db
    run = await db.runs.find_one({"_id": _oid(run_id)})
    if run is None or run.get("status") != "done":
        return None
    if run.get("coach") and not force:
        return run["coach"]
    tracker, _ = await _replay(db, app.state.ground, run_id)
    since = utcnow() - timedelta(days=30)
    history = [h async for h in db.runs.find(
        {"user_id": run["user_id"], "status": "done", "started_at": {"$gte": since}, "_id": {"$ne": run["_id"]}})]
    prediction = predict(await collect_efforts(db, run["user_id"]))
    facts = build_facts(run, tracker.splits()["splits"], history, prediction)
    note = {**await coach_note(facts, llm=app.state.coach_llm), "created_at": utcnow()}
    await db.runs.update_one({"_id": run["_id"]}, {"$set": {"coach": note}})
    return note


@router.get("/runs/{run_id}/coach")
async def run_coach(run_id: str, request: Request, user=Depends(current_user)):
    note = await generate_coach(request.app, run_id)
    if note is None:
        raise HTTPException(404, "finished run not found")
    return note


@router.post("/runs/{run_id}/coach")
async def regenerate_coach(run_id: str, request: Request, user=Depends(current_user)):
    run = await request.app.state.db.runs.find_one({"_id": _oid(run_id)})
    if run is None or run["user_id"] != user["id"]:
        raise HTTPException(404, "run not found")
    return await generate_coach(request.app, run_id, force=True)


__all__ = ["router", "generate_coach", "collect_efforts", "_public_run"]
