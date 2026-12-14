"""Ground challenges, scored from runs that passed the anti-cheat check (flagged runs never count).

  most_laps          most laps on a track between two dates
  fastest_lap        fastest single lap on a track
  first_to_distance  first to cover N km on a track (laps x the track's length)

There is always a built-in weekly challenge (id "weekly"): most laps on the main oval this week (Mon-Sun, India time),
everyone takes part automatically. Created challenges only count people who joined.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator

from ..core.security import current_user
from ..db.mongo import utcnow
from ..services.social import blocked_ids, follower_ids, iso, notify, oid, users_by_ids

router = APIRouter(prefix="/challenges", tags=["challenges"])

IST = timezone(timedelta(hours=5, minutes=30))
KINDS = ("most_laps", "fastest_lap", "first_to_distance")
KIND_LABEL = {"most_laps": "Most laps", "fastest_lap": "Fastest lap", "first_to_distance": "First to"}


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def week_window(now: datetime | None = None) -> tuple[datetime, datetime]:
    local = (now or utcnow()).astimezone(IST)
    start = (local - timedelta(days=local.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return start.astimezone(timezone.utc), (start + timedelta(days=7)).astimezone(timezone.utc)


def weekly_challenge(app) -> dict:
    start, end = week_window()
    track = app.state.ground.tracks.get("track400")
    return {"_id": "weekly", "title": f"Most laps this week on the {track.name if track else 'main oval'}",
            "kind": "most_laps", "track_id": "track400", "starts_at": start, "ends_at": end, "target_m": None,
            "members": None, "creator_id": None, "builtin": True}


def _fmt_time(s: float) -> str:
    m, sec = divmod(s, 60)
    return f"{int(m)}:{sec:04.1f}" if m else f"{sec:.1f} s"


async def standings(app, ch: dict) -> list[dict]:
    db = app.state.db
    track = app.state.ground.tracks.get(ch["track_id"])
    lap_m = track.length if track else 400.0
    q: dict = {"status": "done", "flagged": False, "started_at": {"$gte": _aware(ch["starts_at"]), "$lt": _aware(ch["ends_at"])}}
    if ch.get("members") is not None:
        q["user_id"] = {"$in": list(ch["members"])}
    per: dict[str, dict] = {}
    async for r in db.runs.find(q, {"user_id": 1, "laps": 1, "started_at": 1, "ended_at": 1}).sort("started_at", 1):
        laps = [lap for lap in r.get("laps", []) if lap["track_id"] == ch["track_id"]]
        if not laps:
            continue
        p = per.setdefault(r["user_id"], {"laps": 0, "best": None, "dist": 0.0, "finished_at": None})
        p["laps"] += len(laps)
        best = min(lap["time_s"] for lap in laps)
        p["best"] = best if p["best"] is None else min(p["best"], best)
        before = p["dist"]
        p["dist"] += len(laps) * lap_m
        target = ch.get("target_m")
        if target and p["finished_at"] is None and before < target <= p["dist"]:
            p["finished_at"] = _aware(r.get("ended_at") or r["started_at"])
    users = await users_by_ids(db, list(per))
    rows = []
    for uid, p in per.items():
        if uid not in users:
            continue
        if ch["kind"] == "most_laps":
            value, display = p["laps"], f"{p['laps']} {'lap' if p['laps'] == 1 else 'laps'}"
        elif ch["kind"] == "fastest_lap":
            value, display = p["best"], _fmt_time(p["best"])
        else:
            value, display = p["dist"], f"{p['dist'] / 1000:.1f} / {ch['target_m'] / 1000:g} km"
        rows.append({"user": users[uid], "value": value, "display": display, "finished": p["finished_at"] is not None,
                     "finished_at": iso(p["finished_at"]), "_fin": p["finished_at"]})
    if ch["kind"] == "fastest_lap":
        rows.sort(key=lambda r: r["value"])
    elif ch["kind"] == "first_to_distance":
        far = datetime.max.replace(tzinfo=timezone.utc)
        rows.sort(key=lambda r: (not r["finished"], r["_fin"] or far, -r["value"]))
    else:
        rows.sort(key=lambda r: -r["value"])
    for n, r in enumerate(rows, start=1):
        r["rank"] = n
        r.pop("_fin", None)
    return rows


async def _summary(app, ch: dict, viewer: str, full: bool = False) -> dict:
    rows = await standings(app, ch)
    hidden = await blocked_ids(app.state.db, viewer)
    rows = [r for r in rows if r["user"]["id"] not in hidden]
    me = next((r for r in rows if r["user"]["id"] == viewer), None)
    track = app.state.ground.tracks.get(ch["track_id"])
    now = utcnow()
    state = "upcoming" if now < _aware(ch["starts_at"]) else "ended" if now >= _aware(ch["ends_at"]) else "live"
    users = await users_by_ids(app.state.db, [ch["creator_id"]] if ch.get("creator_id") else [])
    out = {
        "id": str(ch["_id"]), "title": ch["title"], "kind": ch["kind"], "kind_label": KIND_LABEL[ch["kind"]],
        "track_id": ch["track_id"], "track_name": track.name if track else ch["track_id"],
        "starts_at": iso(_aware(ch["starts_at"])), "ends_at": iso(_aware(ch["ends_at"])), "state": state,
        "target_km": ch["target_m"] / 1000 if ch.get("target_m") else None, "builtin": ch.get("builtin", False),
        "creator": users.get(ch.get("creator_id")), "is_creator": ch.get("creator_id") == viewer,
        "joined": ch.get("members") is None or viewer in ch["members"],
        "participants": len(ch["members"]) if ch.get("members") is not None else len(rows),
        "leader": rows[0] if rows else None, "me": me,
    }
    if full:
        out["standings"] = rows[:100]
    return out


class ChallengeIn(BaseModel):
    title: str = Field(default="", max_length=80)
    kind: str = Field(pattern="^(" + "|".join(KINDS) + ")$")
    track_id: str = Field(max_length=40)
    starts_at: datetime
    ends_at: datetime
    target_km: float | None = Field(default=None, gt=0, le=1000)

    @model_validator(mode="after")
    def _check(self):
        self.starts_at, self.ends_at = _aware(self.starts_at), _aware(self.ends_at)
        if self.ends_at <= self.starts_at:
            raise ValueError("the end must be after the start")
        if self.ends_at - self.starts_at > timedelta(days=92):
            raise ValueError("a challenge can last at most 3 months")
        if self.ends_at < datetime.now(timezone.utc):
            raise ValueError("this challenge would already be over")
        if self.kind == "first_to_distance" and not self.target_km:
            raise ValueError("set target_km for a first-to-distance challenge")
        return self


async def _get(app, challenge_id: str) -> dict:
    if challenge_id == "weekly":
        return weekly_challenge(app)
    ch = await app.state.db.challenges.find_one({"_id": oid(challenge_id, "challenge")})
    if ch is None or ch.get("hidden"):
        raise HTTPException(404, "challenge not found")
    return ch


@router.get("")
async def list_challenges(request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    hidden = await blocked_ids(db, user["id"])
    recent = utcnow() - timedelta(days=7)
    docs = [c async for c in db.challenges.find({"ends_at": {"$gte": recent}, "hidden": {"$ne": True}}).sort("ends_at", 1).limit(50)
            if c["creator_id"] not in hidden]
    return [await _summary(app, weekly_challenge(app), user["id"])] + [await _summary(app, c, user["id"]) for c in docs]


@router.post("", status_code=201)
async def create(body: ChallengeIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    track = app.state.ground.tracks.get(body.track_id)
    if track is None:
        raise HTTPException(422, "unknown track")
    if await db.challenges.count_documents({"creator_id": user["id"], "ends_at": {"$gte": utcnow()}}) >= 5:
        raise HTTPException(429, "you can run at most 5 challenges at a time")
    title = body.title.strip() or (
        f"First to {body.target_km:g} km on the {track.name}" if body.kind == "first_to_distance"
        else f"{KIND_LABEL[body.kind]} on the {track.name}")
    doc = {"title": title, "kind": body.kind, "track_id": body.track_id, "starts_at": body.starts_at,
           "ends_at": body.ends_at, "target_m": body.target_km * 1000 if body.target_km else None,
           "creator_id": user["id"], "members": [user["id"]], "created_at": utcnow()}
    res = await db.challenges.insert_one(doc)
    doc["_id"] = res.inserted_id
    for uid in await follower_ids(db, user["id"]):
        await notify(app, uid, "challenge_new", actor_id=user["id"], challenge_id=str(res.inserted_id),
                     text=f"{user['name']} started a challenge: {title}", push_title="New challenge")
    return await _summary(app, doc, user["id"], full=True)


@router.get("/{challenge_id}")
async def get_challenge(challenge_id: str, request: Request, user=Depends(current_user)):
    return await _summary(request.app, await _get(request.app, challenge_id), user["id"], full=True)


@router.post("/{challenge_id}/join")
async def join(challenge_id: str, request: Request, user=Depends(current_user)):
    ch = await _get(request.app, challenge_id)
    if ch.get("builtin"):
        return await _summary(request.app, ch, user["id"], full=True)      # everyone is already in
    if utcnow() >= _aware(ch["ends_at"]):
        raise HTTPException(409, "this challenge has ended")
    await request.app.state.db.challenges.update_one({"_id": ch["_id"]}, {"$addToSet": {"members": user["id"]}})
    return await _summary(request.app, await _get(request.app, challenge_id), user["id"], full=True)


@router.delete("/{challenge_id}/join")
async def leave(challenge_id: str, request: Request, user=Depends(current_user)):
    ch = await _get(request.app, challenge_id)
    if ch.get("builtin"):
        raise HTTPException(400, "everyone takes part in the weekly challenge")
    await request.app.state.db.challenges.update_one({"_id": ch["_id"]}, {"$pull": {"members": user["id"]}})
    return await _summary(request.app, await _get(request.app, challenge_id), user["id"], full=True)


@router.delete("/{challenge_id}")
async def delete(challenge_id: str, request: Request, user=Depends(current_user)):
    ch = await _get(request.app, challenge_id)
    if ch.get("builtin") or ch["creator_id"] != user["id"]:
        raise HTTPException(403, "only the creator can delete it")
    await request.app.state.db.challenges.delete_one({"_id": ch["_id"]})
    return {"deleted": True}
