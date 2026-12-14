"""Ground meetups: "6 AM run tomorrow, 5 laps". Going / Maybe, a group chat, and a push reminder 30 min before."""
import asyncio
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from ..core.security import current_user
from ..db.mongo import utcnow
from ..services.social import blocked_ids, follower_ids, iso, is_blocked, notify, oid, users_by_ids

router = APIRouter(prefix="/meetups", tags=["meetups"])
log = logging.getLogger("ovalo.meetups")

REMIND_BEFORE = timedelta(minutes=30)
MAX_OPEN_PER_HOST = 5


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


class MeetupIn(BaseModel):
    title: str = Field(min_length=3, max_length=80)
    starts_at: datetime
    track_id: str | None = Field(default=None, max_length=40)
    target_laps: int | None = Field(default=None, ge=1, le=200)
    note: str = Field(default="", max_length=300)

    @field_validator("starts_at")
    @classmethod
    def _future(cls, v: datetime) -> datetime:
        v = _aware(v)
        now = datetime.now(timezone.utc)
        if v < now - timedelta(minutes=5):
            raise ValueError("pick a time in the future")
        if v > now + timedelta(days=60):
            raise ValueError("pick a time within the next 60 days")
        return v


async def _view(app, m: dict, viewer: str) -> dict:
    db = app.state.db
    rsvps = m.get("rsvps", {})
    hidden = await blocked_ids(db, viewer)
    users = await users_by_ids(db, [m["host_id"], *rsvps])
    track = app.state.ground.tracks.get(m.get("track_id") or "")
    going = [users[u] for u, s in rsvps.items() if s == "going" and u in users and u not in hidden]
    maybe = [users[u] for u, s in rsvps.items() if s == "maybe" and u in users and u not in hidden]
    return {
        "id": str(m["_id"]), "title": m["title"], "starts_at": iso(_aware(m["starts_at"])), "note": m.get("note", ""),
        "track_id": m.get("track_id"), "track_name": track.name if track else None, "target_laps": m.get("target_laps"),
        "host": users.get(m["host_id"]), "is_host": m["host_id"] == viewer, "going": going, "maybe": maybe,
        "my_rsvp": rsvps.get(viewer), "cancelled": m.get("cancelled", False),
        "messages": await app.state.db.meetup_messages.count_documents({"meetup_id": str(m["_id"]), "hidden": {"$ne": True}}),
    }


async def _visible(app, meetup_id: str, viewer: str) -> dict:
    db = app.state.db
    m = await db.meetups.find_one({"_id": oid(meetup_id, "meetup")})
    if m is None or (m["host_id"] != viewer and (m.get("hidden") or await is_blocked(db, viewer, m["host_id"]))):
        raise HTTPException(404, "meetup not found")
    return m


@router.get("")
async def upcoming(request: Request, user=Depends(current_user)):
    """Meetups from now on (and ones that started in the last 2 hours), soonest first."""
    app, db = request.app, request.app.state.db
    hidden = await blocked_ids(db, user["id"])
    since = utcnow() - timedelta(hours=2)
    docs = [m async for m in db.meetups.find({"starts_at": {"$gte": since}, "hidden": {"$ne": True}}).sort("starts_at", 1).limit(50)
            if m["host_id"] not in hidden]
    return [await _view(app, m, user["id"]) for m in docs]


@router.post("", status_code=201)
async def create(body: MeetupIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    if body.track_id and body.track_id not in app.state.ground.tracks:
        raise HTTPException(422, "unknown track")
    if await db.meetups.count_documents({"host_id": user["id"], "starts_at": {"$gte": utcnow()}, "cancelled": {"$ne": True}}) >= MAX_OPEN_PER_HOST:
        raise HTTPException(429, f"you can have at most {MAX_OPEN_PER_HOST} upcoming meetups")
    doc = {**body.model_dump(), "host_id": user["id"], "rsvps": {user["id"]: "going"}, "reminded": False,
           "cancelled": False, "created_at": utcnow()}
    res = await db.meetups.insert_one(doc)
    doc["_id"] = res.inserted_id
    when = _aware(body.starts_at).strftime("%d %b, %H:%M UTC")
    for uid in await follower_ids(db, user["id"]):
        await notify(app, uid, "meetup_new", actor_id=user["id"], meetup_id=str(res.inserted_id),
                     text=f"{user['name']} planned a run: {body.title} ({when})", push_title=f"{user['name']} planned a run")
    return await _view(app, doc, user["id"])


@router.get("/{meetup_id}")
async def get_one(meetup_id: str, request: Request, user=Depends(current_user)):
    return await _view(request.app, await _visible(request.app, meetup_id, user["id"]), user["id"])


class RsvpIn(BaseModel):
    status: str = Field(pattern="^(going|maybe|none)$")


@router.post("/{meetup_id}/rsvp")
async def rsvp(meetup_id: str, body: RsvpIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    m = await _visible(app, meetup_id, user["id"])
    if m.get("cancelled"):
        raise HTTPException(409, "this meetup was cancelled")
    if body.status == "none":
        await db.meetups.update_one({"_id": m["_id"]}, {"$unset": {f"rsvps.{user['id']}": ""}})
    else:
        await db.meetups.update_one({"_id": m["_id"]}, {"$set": {f"rsvps.{user['id']}": body.status}})
        if body.status == "going" and m["host_id"] != user["id"] and m.get("rsvps", {}).get(user["id"]) != "going":
            await notify(app, m["host_id"], "meetup_rsvp", actor_id=user["id"], meetup_id=meetup_id,
                         text=f"{user['name']} is going to {m['title']}")
    return await _view(app, await db.meetups.find_one({"_id": m["_id"]}), user["id"])


@router.delete("/{meetup_id}")
async def cancel(meetup_id: str, request: Request, user=Depends(current_user)):
    """Host only: cancels the meetup and tells everyone who said going / maybe."""
    app, db = request.app, request.app.state.db
    m = await _visible(app, meetup_id, user["id"])
    if m["host_id"] != user["id"]:
        raise HTTPException(403, "only the host can cancel")
    await db.meetups.update_one({"_id": m["_id"]}, {"$set": {"cancelled": True}})
    for uid in m.get("rsvps", {}):
        await notify(app, uid, "meetup_cancelled", actor_id=user["id"], meetup_id=meetup_id,
                     text=f"{m['title']} was cancelled")
    return {"cancelled": True}


# ------------------------------------------------------------------ group chat
class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


@router.get("/{meetup_id}/messages")
async def messages(meetup_id: str, request: Request, user=Depends(current_user), after: str | None = None):
    """Chat, oldest first. Poll with after=<last message id> to get only new ones."""
    app, db = request.app, request.app.state.db
    await _visible(app, meetup_id, user["id"])
    hidden = await blocked_ids(db, user["id"])
    q: dict = {"meetup_id": meetup_id, "hidden": {"$ne": True}}
    if after:
        q["_id"] = {"$gt": oid(after, "message")}
    docs = [d async for d in db.meetup_messages.find(q).sort("_id", 1).limit(200) if d["user_id"] not in hidden]
    users = await users_by_ids(db, [d["user_id"] for d in docs])
    return [{"id": str(d["_id"]), "user": users.get(d["user_id"]), "text": d["text"], "created_at": iso(d["created_at"]),
             "is_mine": d["user_id"] == user["id"]} for d in docs]


@router.post("/{meetup_id}/messages", status_code=201)
async def send_message(meetup_id: str, body: MessageIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    m = await _visible(app, meetup_id, user["id"])
    if m.get("cancelled"):
        raise HTTPException(409, "this meetup was cancelled")
    if user["id"] not in m.get("rsvps", {}):
        raise HTTPException(403, "say Going or Maybe to join the chat")
    text = body.text.strip()
    if not text:
        raise HTTPException(422, "write something")
    doc = {"meetup_id": meetup_id, "user_id": user["id"], "text": text, "created_at": utcnow()}
    res = await db.meetup_messages.insert_one(doc)
    users = await users_by_ids(db, [user["id"]])
    return {"id": str(res.inserted_id), "user": users.get(user["id"]), "text": text, "created_at": iso(doc["created_at"]),
            "is_mine": True}


# ------------------------------------------------------------------ reminders (runs inside the server)
async def send_reminders(app) -> int:
    """Push "starts in 30 min" to everyone Going / Maybe, once per meetup. Returns how many people were reminded."""
    db = app.state.db
    now = utcnow()
    sent = 0
    async for m in db.meetups.find({"reminded": False, "cancelled": {"$ne": True},
                                    "starts_at": {"$gte": now, "$lte": now + REMIND_BEFORE}}):
        res = await db.meetups.update_one({"_id": m["_id"], "reminded": False}, {"$set": {"reminded": True}})
        if res.modified_count != 1:      # another worker took it
            continue
        when = _aware(m["starts_at"])
        mins = max(1, round((when - now).total_seconds() / 60))
        for uid in m.get("rsvps", {}):
            await notify(app, uid, "meetup_reminder", meetup_id=str(m["_id"]),
                         text=f"{m['title']} starts in {mins} min at the ground", push_title="Run at the ground soon")
            sent += 1
    return sent


async def reminder_loop(app, every_s: float = 60) -> None:
    while True:
        try:
            await send_reminders(app)
        except Exception:  # noqa: BLE001 - keep the loop alive
            log.exception("meetup reminders failed")
        await asyncio.sleep(every_s)
