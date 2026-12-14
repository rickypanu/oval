"""People: search, profiles, follow, block, report, notifications, photos, moderation."""
import base64
import re

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..core.security import current_user, decode_token
from ..db.mongo import utcnow
from ..services.social import (REPORT_HIDE_AT, blocked_ids, card, follower_ids, following_ids, iso, is_blocked,
                               notify, oid, users_by_ids)

router = APIRouter(tags=["social"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])

MAX_PHOTO_BYTES = 1_500_000          # the app sends photos resized to ~1080 px JPEG (~150-400 KB)


# ------------------------------------------------------------------ people
@router.get("/users")
async def search_users(request: Request, q: str = Query("", max_length=40), user=Depends(current_user)):
    """Find people by name or @username (type at least 2 letters). Nobody is listed without a search."""
    db = request.app.state.db
    term = q.strip().lstrip("@")
    if len(term) < 2:
        return []
    rx = {"$regex": re.escape(term), "$options": "i"}
    hidden = await blocked_ids(db, user["id"])
    mine = set(await following_ids(db, user["id"]))
    out = []
    async for u in db.users.find({"$or": [{"username": rx}, {"name": rx}]}, {"password_hash": 0}).limit(40):
        uid = str(u["_id"])
        if uid in hidden:
            continue
        out.append({**card(u), "i_follow": uid in mine, "is_me": uid == user["id"]})
    return out[:30]


@router.get("/users/{user_id}")
async def profile(user_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    if user_id != user["id"] and await is_blocked(db, user["id"], user_id):
        raise HTTPException(404, "user not found")
    u = await db.users.find_one({"_id": oid(user_id, "user")}, {"password_hash": 0})
    if u is None:
        raise HTTPException(404, "user not found")
    runs_done = await db.runs.count_documents({"user_id": user_id, "status": "done", "flagged": False})
    return {
        **card(u),
        "followers": len(await follower_ids(db, user_id)),
        "following": len(await following_ids(db, user_id)),
        "posts": await db.posts.count_documents({"user_id": user_id, "hidden": {"$ne": True}}),
        "runs": runs_done,
        "i_follow": await db.follows.find_one({"follower_id": user["id"], "followee_id": user_id}) is not None,
        "follows_me": await db.follows.find_one({"follower_id": user_id, "followee_id": user["id"]}) is not None,
        "blocked_by_me": await db.blocks.find_one({"blocker_id": user["id"], "blocked_id": user_id}) is not None,
        "is_me": user_id == user["id"],
        "joined": iso(u.get("created_at")),
    }


@router.post("/users/{user_id}/follow")
async def follow(user_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    if user_id == user["id"]:
        raise HTTPException(400, "you can't follow yourself")
    if await db.users.find_one({"_id": oid(user_id, "user")}, {"_id": 1}) is None or await is_blocked(db, user["id"], user_id):
        raise HTTPException(404, "user not found")
    if await db.follows.find_one({"follower_id": user["id"], "followee_id": user_id}) is None:
        await db.follows.insert_one({"follower_id": user["id"], "followee_id": user_id, "created_at": utcnow()})
        await notify(request.app, user_id, "follow", actor_id=user["id"],
                     text=f"{user['name']} started following you", push_title="New follower")
    return {"following": True}


@router.delete("/users/{user_id}/follow")
async def unfollow(user_id: str, request: Request, user=Depends(current_user)):
    await request.app.state.db.follows.delete_many({"follower_id": user["id"], "followee_id": user_id})
    return {"following": False}


async def _people(db, ids: list[str], me: str) -> list[dict]:
    hidden = await blocked_ids(db, me)
    mine = set(await following_ids(db, me))
    cards = await users_by_ids(db, [i for i in ids if i not in hidden])
    out = [{**c, "i_follow": c["id"] in mine, "is_me": c["id"] == me} for c in cards.values()]
    return sorted(out, key=lambda c: c["name"].lower())


@router.get("/users/{user_id}/followers")
async def list_followers(user_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    if await is_blocked(db, user["id"], user_id):
        raise HTTPException(404, "user not found")
    return await _people(db, await follower_ids(db, user_id), user["id"])


@router.get("/users/{user_id}/following")
async def list_following(user_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    if await is_blocked(db, user["id"], user_id):
        raise HTTPException(404, "user not found")
    return await _people(db, await following_ids(db, user_id), user["id"])


# ------------------------------------------------------------------ block
@router.post("/users/{user_id}/block")
async def block(user_id: str, request: Request, user=Depends(current_user)):
    """Block someone: you stop seeing each other everywhere, and follows between you are removed."""
    db = request.app.state.db
    if user_id == user["id"]:
        raise HTTPException(400, "you can't block yourself")
    if await db.users.find_one({"_id": oid(user_id, "user")}, {"_id": 1}) is None:
        raise HTTPException(404, "user not found")
    if await db.blocks.find_one({"blocker_id": user["id"], "blocked_id": user_id}) is None:
        await db.blocks.insert_one({"blocker_id": user["id"], "blocked_id": user_id, "created_at": utcnow()})
    await db.follows.delete_many({"$or": [{"follower_id": user["id"], "followee_id": user_id},
                                          {"follower_id": user_id, "followee_id": user["id"]}]})
    return {"blocked": True}


@router.delete("/users/{user_id}/block")
async def unblock(user_id: str, request: Request, user=Depends(current_user)):
    await request.app.state.db.blocks.delete_many({"blocker_id": user["id"], "blocked_id": user_id})
    return {"blocked": False}


@router.get("/me/blocked")
async def my_blocked(request: Request, user=Depends(current_user)):
    db = request.app.state.db
    ids = [b["blocked_id"] async for b in db.blocks.find({"blocker_id": user["id"]})]
    return list((await users_by_ids(db, ids)).values())


# ------------------------------------------------------------------ report
class ReportIn(BaseModel):
    target_type: str = Field(pattern="^(post|comment|user|meetup|message)$")
    target_id: str = Field(min_length=1, max_length=40)
    reason: str = Field(pattern="^(spam|harassment|inappropriate|fake|other)$")
    note: str = Field(default="", max_length=300)


COLLECTION = {"post": "posts", "comment": "comments", "meetup": "meetups", "message": "meetup_messages"}


@router.post("/reports")
async def report(body: ReportIn, request: Request, user=Depends(current_user)):
    """Report a post, comment, meetup, chat message or person. 3 different reporters hide the content until reviewed."""
    db = request.app.state.db
    if body.target_type == "user":
        if await db.users.find_one({"_id": oid(body.target_id, "user")}, {"_id": 1}) is None:
            raise HTTPException(404, "user not found")
    else:
        coll = db[COLLECTION[body.target_type]]
        if await coll.find_one({"_id": oid(body.target_id)}, {"_id": 1}) is None:
            raise HTTPException(404, f"{body.target_type} not found")
    key = {"reporter_id": user["id"], "target_type": body.target_type, "target_id": body.target_id}
    if await db.reports.find_one(key) is None:
        await db.reports.insert_one({**key, "reason": body.reason, "note": body.note, "status": "open", "created_at": utcnow()})
    n = len(await db.reports.distinct("reporter_id", {"target_type": body.target_type, "target_id": body.target_id,
                                                         "status": "open"}))
    hidden = False
    if body.target_type != "user" and n >= REPORT_HIDE_AT:
        await db[COLLECTION[body.target_type]].update_one({"_id": ObjectId(body.target_id)}, {"$set": {"hidden": True}})
        hidden = True
    return {"reported": True, "hidden": hidden}


def _admin(x_admin_key: str = Header(...)) -> None:
    if x_admin_key != get_settings().admin_key:
        raise HTTPException(403, "wrong admin key")


@admin_router.get("/reports", dependencies=[Depends(_admin)])
async def open_reports(request: Request):
    db = request.app.state.db
    groups: dict[tuple, dict] = {}
    async for r in db.reports.find({"status": "open"}).sort("created_at", -1):
        g = groups.setdefault((r["target_type"], r["target_id"]),
                              {"target_type": r["target_type"], "target_id": r["target_id"], "reasons": [], "count": 0})
        g["count"] += 1
        g["reasons"].append(r["reason"])
    return sorted(groups.values(), key=lambda g: -g["count"])


class Resolve(BaseModel):
    target_type: str = Field(pattern="^(post|comment|user|meetup|message)$")
    target_id: str
    action: str = Field(pattern="^(keep|remove)$")


@admin_router.post("/reports/resolve", dependencies=[Depends(_admin)])
async def resolve(body: Resolve, request: Request):
    """keep = show it again; remove = delete the content (for a user: nothing is deleted, use block/DB)."""
    db = request.app.state.db
    if body.target_type != "user":
        coll = db[COLLECTION[body.target_type]]
        if body.action == "remove":
            await coll.delete_one({"_id": oid(body.target_id)})
        else:
            await coll.update_one({"_id": oid(body.target_id)}, {"$unset": {"hidden": ""}})
    await db.reports.update_many({"target_type": body.target_type, "target_id": body.target_id},
                                 {"$set": {"status": "resolved", "action": body.action}})
    return {"ok": True}


# ------------------------------------------------------------------ notifications
@router.get("/notifications")
async def notifications(request: Request, user=Depends(current_user), limit: int = 50):
    db = request.app.state.db
    docs = [d async for d in db.notifications.find({"user_id": user["id"]}).sort("created_at", -1).limit(min(limit, 100))]
    hidden = await blocked_ids(db, user["id"])
    actors = await users_by_ids(db, [d["actor_id"] for d in docs if d.get("actor_id")])
    items = []
    for d in docs:
        if d.get("actor_id") in hidden:
            continue
        items.append({
            "id": str(d["_id"]), "type": d["type"], "text": d.get("text", ""), "read": d.get("read", False),
            "created_at": iso(d["created_at"]), "post_id": d.get("post_id"), "meetup_id": d.get("meetup_id"),
            "challenge_id": d.get("challenge_id"), "actor": actors.get(d.get("actor_id")),
        })
    unread = await db.notifications.count_documents({"user_id": user["id"], "read": False})
    return {"items": items, "unread": unread}


@router.get("/notifications/unread")
async def unread_count(request: Request, user=Depends(current_user)):
    return {"unread": await request.app.state.db.notifications.count_documents({"user_id": user["id"], "read": False})}


@router.post("/notifications/read")
async def mark_read(request: Request, user=Depends(current_user)):
    await request.app.state.db.notifications.update_many({"user_id": user["id"], "read": False}, {"$set": {"read": True}})
    return {"unread": 0}


# ------------------------------------------------------------------ photos (stored in MongoDB)
class PhotoIn(BaseModel):
    data: str = Field(min_length=100, max_length=MAX_PHOTO_BYTES * 4 // 3 + 16)   # base64


def _sniff(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.post("/photos")
async def upload_photo(body: PhotoIn, request: Request, user=Depends(current_user)):
    """A photo for a post, sent as base64 (the app resizes it first). Returns its id."""
    try:
        data = base64.b64decode(body.data, validate=True)
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, "photo must be base64") from exc
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(413, "photo is too big (max 1.5 MB)")
    ctype = _sniff(data)
    if ctype is None:
        raise HTTPException(422, "only JPEG, PNG or WebP photos")
    db = request.app.state.db
    # basic abuse limit: 60 photos a day
    since = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    if await db.photos.count_documents({"user_id": user["id"], "created_at": {"$gte": since}}) >= 60:
        raise HTTPException(429, "photo limit for today reached")
    res = await db.photos.insert_one({"user_id": user["id"], "data": data, "content_type": ctype, "size": len(data),
                                      "post_id": None, "created_at": utcnow()})
    return {"id": str(res.inserted_id)}


@router.get("/photos/{photo_id}")
async def get_photo(photo_id: str, request: Request, t: str | None = None,
                    authorization: str | None = Header(default=None)):
    """Image bytes. The app sends its token as a header; ?t= also works (for places that can't send headers)."""
    token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else t
    if not token:
        raise HTTPException(401, "missing token")
    viewer = decode_token(token)
    db = request.app.state.db
    p = await db.photos.find_one({"_id": oid(photo_id, "photo")})
    if p is None or (p["user_id"] != viewer["id"] and await is_blocked(db, viewer["id"], p["user_id"])):
        raise HTTPException(404, "photo not found")
    if p.get("post_id"):
        post = await db.posts.find_one({"_id": ObjectId(p["post_id"])}, {"hidden": 1, "user_id": 1})
        if post is None or (post.get("hidden") and post["user_id"] != viewer["id"]):
            raise HTTPException(404, "photo not found")
    return Response(content=bytes(p["data"]), media_type=p["content_type"],
                    headers={"Cache-Control": "private, max-age=31536000, immutable"})
