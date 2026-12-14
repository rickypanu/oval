"""Shared helpers for the social features: user cards, blocking, mentions and in-app notifications.

Rules enforced here (server side, never only in the app):
  - Blocking works both ways: neither person sees the other's posts, comments, stories, meetups or profile,
    and any follow between them is removed.
  - Content reported by REPORT_HIDE_AT different people is hidden until an admin reviews it.
"""
import logging
import re
from datetime import datetime

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import HTTPException

from ..db.mongo import utcnow

log = logging.getLogger("ovalo.social")

REPORT_HIDE_AT = 3
MENTION_RE = re.compile(r"(?<![\w.])@([a-z0-9._]{3,30})", re.IGNORECASE)
REACTIONS = ("like", "fire", "strong", "clap")          # ❤️ 🔥 💪 👏
REACTION_EMOJI = {"like": "❤️", "fire": "🔥", "strong": "💪", "clap": "👏"}
# notification types that also go to the phone as a push (if the person has "social" notifications on)
PUSH_TYPES = {"follow", "comment", "reply", "mention", "meetup_new", "meetup_reminder", "challenge_new"}


def oid(value: str, what: str = "item") -> ObjectId:
    try:
        return ObjectId(value)
    except (InvalidId, TypeError) as exc:
        raise HTTPException(404, f"{what} not found") from exc


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def card(u: dict) -> dict:
    """What everyone may see about a person."""
    return {
        "id": str(u["_id"]),
        "name": u.get("name", "Runner"),
        "username": u.get("username"),
        "avatar_color": u.get("avatar_color", "#FF5B2E"),
    }


async def users_by_ids(db, ids) -> dict[str, dict]:
    oids = []
    for i in set(ids):
        try:
            oids.append(ObjectId(i))
        except (InvalidId, TypeError):
            continue
    if not oids:
        return {}
    return {str(u["_id"]): card(u) async for u in db.users.find({"_id": {"$in": oids}}, {"password_hash": 0})}


async def get_user_card(db, user_id: str) -> dict | None:
    return (await users_by_ids(db, [user_id])).get(user_id)


# ------------------------------------------------------------------ follows & blocks
async def following_ids(db, user_id: str) -> list[str]:
    return [d["followee_id"] async for d in db.follows.find({"follower_id": user_id}, {"followee_id": 1})]


async def follower_ids(db, user_id: str) -> list[str]:
    return [d["follower_id"] async for d in db.follows.find({"followee_id": user_id}, {"follower_id": 1})]


async def blocked_ids(db, user_id: str) -> set[str]:
    """Everyone this person blocked OR who blocked this person."""
    out = set()
    async for b in db.blocks.find({"$or": [{"blocker_id": user_id}, {"blocked_id": user_id}]}):
        out.add(b["blocked_id"] if b["blocker_id"] == user_id else b["blocker_id"])
    return out


async def is_blocked(db, a: str, b: str) -> bool:
    return await db.blocks.find_one({"$or": [{"blocker_id": a, "blocked_id": b}, {"blocker_id": b, "blocked_id": a}]}) is not None


# ------------------------------------------------------------------ mentions
async def resolve_mentions(db, text: str, exclude: str | None = None) -> list[str]:
    """User ids of the @usernames in the text (existing users only, at most 10)."""
    names = {m.lower() for m in MENTION_RE.findall(text or "")}
    if not names:
        return []
    ids = [str(u["_id"]) async for u in db.users.find({"username": {"$in": list(names)[:10]}}, {"_id": 1})]
    return [i for i in ids if i != exclude]


# ------------------------------------------------------------------ notifications
async def notify(app, user_id: str, kind: str, *, actor_id: str | None = None, post_id: str | None = None,
                 meetup_id: str | None = None, challenge_id: str | None = None, text: str = "",
                 push_title: str | None = None) -> None:
    """In-app notification (+ a push for important kinds). Never about your own actions, never across a block."""
    db = app.state.db
    if actor_id is not None and (actor_id == user_id or await is_blocked(db, actor_id, user_id)):
        return
    await db.notifications.insert_one({
        "user_id": user_id, "type": kind, "actor_id": actor_id, "post_id": post_id, "meetup_id": meetup_id,
        "challenge_id": challenge_id, "text": (text or "")[:200], "read": False, "created_at": utcnow(),
    })
    if kind in PUSH_TYPES and push_title:
        try:
            u = await db.users.find_one({"_id": ObjectId(user_id)}, {"notify": 1})
            if u is not None and (u.get("notify") or {}).get("social", True):
                await app.state.notifier._deliver([user_id], push_title, (text or "")[:150],
                                                  {"type": kind, "post_id": post_id, "meetup_id": meetup_id,
                                                   "challenge_id": challenge_id, "actor_id": actor_id})
        except Exception:  # noqa: BLE001 - a failed push never breaks the request
            log.exception("push for %s failed", kind)


async def retract(db, user_id: str, kind: str, actor_id: str, post_id: str | None = None) -> None:
    q = {"user_id": user_id, "type": kind, "actor_id": actor_id}
    if post_id:
        q["post_id"] = post_id
    await db.notifications.delete_many(q)
