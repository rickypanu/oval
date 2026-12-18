from datetime import datetime, timedelta, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..core.security import current_user
from ..db.mongo import utcnow
from ..engine.anti_cheat import MotionSample, assess
from ..engine.tracker import Ping, RunTracker

router = APIRouter(prefix="/runs", tags=["runs"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])

PR_METRICS = ("best_400m_s", "best_1k_s", "best_5k_s")


class PointIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracy: float = Field(ge=0, le=1000)
    ts: float  # unix time, seconds or milliseconds (Expo gives ms)
    mocked: bool = False   # Android sets this when a fake-GPS app supplies the location


class MotionIn(BaseModel):
    ts: float
    steps: int = Field(ge=0, le=200_000)   # cumulative steps since the run started (app open only)


class PointsBatch(BaseModel):
    points: list[PointIn] = Field(default_factory=list, max_length=600)
    motion: list[MotionIn] = Field(default_factory=list, max_length=600)
    battery: int | None = Field(default=None, ge=0, le=100)     # phone battery %, shown only if the runner opted in
    charging: bool | None = None


def _sec(ts: float) -> float:
    return ts / 1000 if ts > 1e11 else ts


def _oid(run_id: str) -> ObjectId:
    try:
        return ObjectId(run_id)
    except InvalidId as exc:
        raise HTTPException(404, "run not found") from exc


def _public_run(doc: dict) -> dict:
    out = {k: v for k, v in doc.items() if k != "_id"}
    out["id"] = str(doc["_id"])
    return out


async def _own_active_run(db, run_id: str, user: dict) -> dict:
    run = await db.runs.find_one({"_id": _oid(run_id)})
    if run is None or run["user_id"] != user["id"]:
        raise HTTPException(404, "run not found")
    if run["status"] != "active":
        raise HTTPException(409, "run already finished")
    return run


async def _replay(db, ground, run_id: str) -> tuple[RunTracker, int]:
    """Rebuild a run from its stored GPS points. Also returns how many were mock locations."""
    tracker, mocked = RunTracker(ground), 0
    async for doc in db.run_points.find({"meta.run_id": run_id}).sort("ts", 1):
        mocked += bool(doc.get("mocked"))
        tracker.add(Ping(lat=doc["lat"], lng=doc["lng"], accuracy=doc["accuracy"], ts=doc["ts_unix"]))
    return tracker, mocked


async def _motion(db, run_id: str, since: float | None = None) -> list[MotionSample]:
    q: dict = {"run_id": run_id}
    if since is not None:
        q["ts"] = {"$gte": since}
    return [MotionSample(ts=d["ts"], steps=d["steps"]) async for d in db.run_motion.find(q).sort("ts", 1)]


def _cadence(samples: list[MotionSample]) -> int | None:
    if len(samples) < 2 or samples[-1].ts - samples[0].ts < 8:
        return None
    return round((samples[-1].steps - samples[0].steps) * 60 / (samples[-1].ts - samples[0].ts))


async def _shares_battery(db, user_id: str) -> bool:
    doc = await db.users.find_one({"_id": ObjectId(user_id)}, {"privacy": 1})
    return bool((doc or {}).get("privacy", {}).get("show_battery", False))


async def _hidden(db, user_id: str) -> bool:
    doc = await db.users.find_one({"_id": ObjectId(user_id)}, {"privacy": 1})
    return not (doc or {}).get("privacy", {}).get("show_live", True)


@router.post("/start")
async def start_run(request: Request, background: BackgroundTasks, user=Depends(current_user)):
    db, hub = request.app.state.db, request.app.state.hub
    hidden = await _hidden(db, user["id"])
    active = await db.runs.find_one({"user_id": user["id"], "status": "active"})
    if active:
        await hub.start(str(active["_id"]), user["id"], user["name"], hidden)
        return _public_run(active)
    doc = {"user_id": user["id"], "name": user["name"], "status": "active", "started_at": utcnow()}
    res = await db.runs.insert_one(doc)
    doc["_id"] = res.inserted_id
    await hub.start(str(res.inserted_id), user["id"], user["name"], hidden)
    if not hidden:   # ghost-mode runners are never announced
        background.add_task(request.app.state.notifier.run_started, user["id"], user["name"], str(res.inserted_id))
    return _public_run(doc)


@router.post("/{run_id}/points")
async def add_points(run_id: str, body: PointsBatch, request: Request, user=Depends(current_user)):
    app = request.app
    db, hub = app.state.db, app.state.hub
    await _own_active_run(db, run_id, user)
    pings = sorted((Ping(lat=p.lat, lng=p.lng, accuracy=p.accuracy, ts=_sec(p.ts)) for p in body.points), key=lambda p: p.ts)
    mocked = {_sec(p.ts) for p in body.points if p.mocked}
    if pings:
        await db.run_points.insert_many([
            {
                "ts": datetime.fromtimestamp(p.ts, tz=timezone.utc),
                "ts_unix": p.ts,
                "meta": {"run_id": run_id, "user_id": user["id"]},
                "lat": p.lat, "lng": p.lng, "accuracy": p.accuracy,
                **({"mocked": True} if p.ts in mocked else {}),
            }
            for p in pings
        ])
    if body.motion:
        await db.run_motion.insert_many([{"run_id": run_id, "ts": _sec(m.ts), "steps": m.steps} for m in body.motion])
    now = pings[-1].ts if pings else (_sec(body.motion[-1].ts) if body.motion else None)
    extra = {"cadence_spm": _cadence(await _motion(db, run_id, since=now - 30)) if now else None}
    if body.battery is not None and await _shares_battery(db, user["id"]):
        extra["battery_pct"] = body.battery
        extra["charging"] = bool(body.charging)

    snap = await hub.feed(run_id, pings, extra)
    if snap is None:
        # live state missing (restart, other worker lost it, expired): rebuild from stored points
        tracker, _ = await _replay(db, app.state.ground, run_id)
        snap = {**await hub.restore(run_id, user["id"], user["name"], await _hidden(db, user["id"]), tracker), **extra}
    return snap


async def weekly_bests(db, metric: str) -> dict[str, float]:
    """Each user's best value for a metric over the last 7 days (same rules as the leaderboard)."""
    since = utcnow() - timedelta(days=7)
    best: dict[str, float] = {}
    async for r in db.runs.find({"status": "done", "flagged": False, "started_at": {"$gte": since}, metric: {"$ne": None}}):
        if r["user_id"] not in best or r[metric] < best[r["user_id"]]:
            best[r["user_id"]] = r[metric]
    return best


async def _verify(db, ground, run_id: str) -> tuple[dict, dict]:
    """Recompute the run from stored data and check it. Returns (summary, verification)."""
    tracker, mocked = await _replay(db, ground, run_id)
    summary = tracker.summary()
    verification = assess(summary, tracker.series, await _motion(db, run_id), mocked)
    summary["flags"] = verification["flags"]
    return summary, verification


@router.post("/{run_id}/end")
async def end_run(run_id: str, request: Request, background: BackgroundTasks, user=Depends(current_user)):
    app = request.app
    db, hub = app.state.db, app.state.hub
    await _own_active_run(db, run_id, user)
    # Replay every stored ping: the saved result never depends on live-state glitches.
    summary, verification = await _verify(db, app.state.ground, run_id)
    flagged = verification["verdict"] == "flagged"
    before = {} if flagged else {m: await weekly_bests(db, m) for m in PR_METRICS if summary.get(m) is not None}
    await db.runs.update_one(
        {"_id": _oid(run_id)},
        {"$set": {"status": "done", "ended_at": utcnow(), "flagged": flagged, "verification": verification, **summary}},
    )
    await hub.stop(run_id)
    new_prs = [] if flagged else await _update_prs(db, user["id"], run_id, summary)
    for metric, others in before.items():
        mine = others.pop(user["id"], None)
        if mine is None or summary[metric] < mine:
            background.add_task(app.state.notifier.overtaken, user["id"], user["name"], metric,
                                summary[metric], mine, others)
    from .insights import generate_coach   # late import: insights builds on this module
    background.add_task(generate_coach, app, run_id)
    run = await db.runs.find_one({"_id": _oid(run_id)})
    return {**_public_run(run), "new_prs": new_prs}


async def _update_prs(db, user_id: str, run_id: str, summary: dict) -> list[str]:
    improved = []
    for metric in PR_METRICS:
        value = summary.get(metric)
        if value is None:
            continue
        current = await db.personal_records.find_one({"user_id": user_id, "metric": metric})
        if current is None or value < current["value"]:
            await db.personal_records.replace_one(
                {"user_id": user_id, "metric": metric},
                {"user_id": user_id, "metric": metric, "value": value, "run_id": run_id, "achieved_at": utcnow()},
                upsert=True,
            )
            improved.append(metric)
    return improved


@router.get("/me")
async def my_runs(request: Request, user=Depends(current_user), limit: int = 30):
    cursor = request.app.state.db.runs.find({"user_id": user["id"]}).sort("started_at", -1).limit(min(limit, 100))
    return [_public_run(doc) async for doc in cursor]


@router.get("/{run_id}/splits")
async def get_splits(run_id: str, request: Request, user=Depends(current_user), split_m: float | None = None):
    """Splits table, pace-over-time and the smoothed path for the run details screen."""
    run = await request.app.state.db.runs.find_one({"_id": _oid(run_id)})
    if run is None:
        raise HTTPException(404, "run not found")
    if split_m is not None and not 100 <= split_m <= 5000:
        raise HTTPException(422, "split_m must be 100-5000")
    tracker, _ = await _replay(request.app.state.db, request.app.state.ground, run_id)
    return {"run_id": run_id, "laps": run.get("laps", []), **tracker.splits(split_m)}


@router.get("/{run_id}")
async def get_run(run_id: str, request: Request, user=Depends(current_user)):
    run = await request.app.state.db.runs.find_one({"_id": _oid(run_id)})
    if run is None:
        raise HTTPException(404, "run not found")
    return _public_run(run)


# ------------------------------------------------------------------ admin review
def _admin(x_admin_key: str = Header(...)) -> None:
    if x_admin_key != get_settings().admin_key:
        raise HTTPException(403, "wrong admin key")


class Review(BaseModel):
    decision: str = Field(pattern="^(clear|confirm)$")
    note: str = Field(default="", max_length=300)


@admin_router.get("/runs", dependencies=[Depends(_admin)])
async def flagged_runs(request: Request, limit: int = 50):
    """Runs the anti-cheat flagged and nobody has reviewed yet."""
    cursor = request.app.state.db.runs.find({"flagged": True, "review": {"$exists": False}}).sort("started_at", -1).limit(min(limit, 200))
    return [_public_run(d) async for d in cursor]


@admin_router.post("/runs/{run_id}/review", dependencies=[Depends(_admin)])
async def review_run(run_id: str, body: Review, request: Request):
    """clear = false alarm: the run goes back on the leaderboards. confirm = keep it off."""
    db = request.app.state.db
    run = await db.runs.find_one({"_id": _oid(run_id), "status": "done"})
    if run is None:
        raise HTTPException(404, "run not found")
    update = {"review": {"decision": body.decision, "note": body.note, "at": utcnow()}}
    if body.decision == "clear":
        update["flagged"] = False
        update["verification.verdict"] = "gps_only"
    await db.runs.update_one({"_id": run["_id"]}, {"$set": update})
    prs = await _update_prs(db, run["user_id"], run_id, run) if body.decision == "clear" else []
    return {"ok": True, "new_prs": prs}
