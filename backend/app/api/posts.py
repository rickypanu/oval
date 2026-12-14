"""Posts: auto-drafts from runs and workouts, feed, reactions, comments with replies and @mentions, stories."""
from datetime import timedelta

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.security import current_user
from ..db.mongo import utcnow
from ..services.social import (REACTION_EMOJI, REACTIONS, blocked_ids, following_ids, iso, is_blocked, notify, oid,
                               resolve_mentions, retract, users_by_ids)

router = APIRouter(tags=["posts"])

MAX_PHOTOS = 6
STORY_HOURS = 24
WORKOUT_LABELS = {"pushups": "push-ups", "situps": "sit-ups", "jumping_jacks": "jumping jacks"}


def _fmt_time(s: float | None) -> str:
    if not s:
        return "0:00"
    s = int(round(s))
    h, m, sec = s // 3600, (s % 3600) // 60, s % 60
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m}:{sec:02d}"


# ------------------------------------------------------------------ snapshots (built on the server, never trusted from the app)
async def run_snapshot(app, run: dict) -> dict:
    from .runs import _replay       # local import: runs imports nothing from here
    tracker, _ = await _replay(app.state.db, app.state.ground, str(run["_id"]))
    path = tracker.splits(max_points=150).get("path", [])
    tracks = {t.id: t for t in app.state.ground.tracks.values()}
    laps_by: dict[str, int] = {}
    for lap in run.get("laps", []):
        laps_by[lap["track_id"]] = laps_by.get(lap["track_id"], 0) + 1
    lap_times = [lap["time_s"] for lap in run.get("laps", []) if lap["track_id"] == "track400"]
    verdict = (run.get("verification") or {}).get("verdict", "gps_only")
    return {
        "distance_m": round(run.get("distance_m") or 0, 1),
        "duration_s": round(run.get("duration_s") or 0, 1),
        "avg_pace_s_per_km": run.get("avg_pace_s_per_km"),
        "laps": sum(laps_by.values()),
        "laps_by_track": [{"track_id": tid, "name": tracks[tid].name if tid in tracks else tid, "laps": n}
                          for tid, n in laps_by.items()],
        "best_lap_s": min(lap_times) if lap_times else None,
        "best_1k_s": run.get("best_1k_s"),
        "path": [[round(x, 1), round(y, 1)] for x, y in path],
        "verdict": verdict,
        "started_at": iso(run.get("started_at")),
    }


def run_caption(snap: dict) -> str:
    parts = []
    for t in snap["laps_by_track"]:
        parts.append(f"{t['laps']} {'lap' if t['laps'] == 1 else 'laps'} on the {t['name']}")
    km = snap["distance_m"] / 1000
    head = " + ".join(parts) if parts else "A run at the PU ground"
    return f"{head} · {km:.2f} km in {_fmt_time(snap['duration_s'])}"


def workout_snapshot(w: dict) -> dict:
    return {
        "type": w["type"], "label": WORKOUT_LABELS.get(w["type"], w["type"].replace("_", " ")),
        "reps": w.get("reps"), "sets": w.get("sets"), "duration_min": w.get("duration_min"),
        "form_score": w.get("form_score"), "source": w.get("source", "manual"),
    }


def workout_caption(s: dict) -> str:
    bits = []
    if s["reps"]:
        bits.append(f"{s['reps']} {s['label']}")
    else:
        bits.append(s["label"].capitalize())
    if s["sets"]:
        bits.append(f"{s['sets']} sets")
    if s["duration_min"]:
        bits.append(f"{s['duration_min']:g} min")
    if s["form_score"] is not None:
        bits.append(f"form {s['form_score']}%")
    return ", ".join(bits)


async def _own_doc(db, coll: str, doc_id: str, user_id: str, what: str) -> dict:
    doc = await db[coll].find_one({"_id": oid(doc_id, what)})
    if doc is None or doc["user_id"] != user_id:
        raise HTTPException(404, f"{what} not found")
    return doc


# ------------------------------------------------------------------ drafts
@router.get("/runs/{run_id}/post-draft")
async def run_post_draft(run_id: str, request: Request, user=Depends(current_user)):
    """What a post about this run would look like (shown in the composer before posting)."""
    db = request.app.state.db
    run = await _own_doc(db, "runs", run_id, user["id"], "run")
    if run.get("status") != "done":
        raise HTTPException(409, "finish the run first")
    existing = await db.posts.find_one({"run_id": run_id}, {"_id": 1})
    snap = await run_snapshot(request.app, run)
    return {"kind": "run", "run_id": run_id, "snapshot": snap, "caption": run_caption(snap),
            "verified": snap["verdict"] == "verified", "already_posted": str(existing["_id"]) if existing else None}


@router.get("/workouts/{workout_id}/post-draft")
async def workout_post_draft(workout_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    w = await _own_doc(db, "workouts", workout_id, user["id"], "workout")
    snap = workout_snapshot(w)
    existing = await db.posts.find_one({"workout_id": workout_id}, {"_id": 1})
    return {"kind": "workout", "workout_id": workout_id, "snapshot": snap, "caption": workout_caption(snap),
            "verified": snap["source"] == "camera", "already_posted": str(existing["_id"]) if existing else None}


# ------------------------------------------------------------------ create / edit / delete
class PostIn(BaseModel):
    kind: str = Field(pattern="^(run|workout|text)$")
    run_id: str | None = None
    workout_id: str | None = None
    caption: str = Field(default="", max_length=1000)
    photo_ids: list[str] = Field(default_factory=list, max_length=MAX_PHOTOS)


@router.post("/posts", status_code=201)
async def create_post(body: PostIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    caption = body.caption.strip()
    doc = {"user_id": user["id"], "kind": body.kind, "caption": caption, "created_at": utcnow(),
           "photo_ids": [], "verified": False, "snapshot": None}
    if body.kind == "run":
        if not body.run_id:
            raise HTTPException(422, "run_id is required")
        run = await _own_doc(db, "runs", body.run_id, user["id"], "run")
        if run.get("status") != "done":
            raise HTTPException(409, "finish the run first")
        if await db.posts.find_one({"run_id": body.run_id}):
            raise HTTPException(409, "this run is already posted")
        snap = await run_snapshot(app, run)
        doc.update(run_id=body.run_id, snapshot=snap, verified=snap["verdict"] == "verified")
    elif body.kind == "workout":
        if not body.workout_id:
            raise HTTPException(422, "workout_id is required")
        w = await _own_doc(db, "workouts", body.workout_id, user["id"], "workout")
        if await db.posts.find_one({"workout_id": body.workout_id}):
            raise HTTPException(409, "this workout is already posted")
        snap = workout_snapshot(w)
        doc.update(workout_id=body.workout_id, snapshot=snap, verified=snap["source"] == "camera")
    elif not caption and not body.photo_ids:
        raise HTTPException(422, "write something or add a photo")
    # photos must be the author's own, not yet used in another post
    for pid in body.photo_ids:
        p = await db.photos.find_one({"_id": oid(pid, "photo")}, {"user_id": 1, "post_id": 1})
        if p is None or p["user_id"] != user["id"] or p.get("post_id"):
            raise HTTPException(422, "a photo can't be used")
    doc["photo_ids"] = list(dict.fromkeys(body.photo_ids))
    doc["mentions"] = await resolve_mentions(db, caption, exclude=user["id"])
    res = await db.posts.insert_one(doc)
    post_id = str(res.inserted_id)
    if doc["photo_ids"]:
        await db.photos.update_many({"_id": {"$in": [ObjectId(p) for p in doc["photo_ids"]]}}, {"$set": {"post_id": post_id}})
    for uid in doc["mentions"]:
        await notify(app, uid, "mention", actor_id=user["id"], post_id=post_id,
                     text=f"{user['name']} mentioned you: {caption[:100]}", push_title=f"{user['name']} mentioned you")
    doc["_id"] = res.inserted_id
    return (await decorate(db, [doc], user["id"]))[0]


class CaptionIn(BaseModel):
    caption: str = Field(max_length=1000)


@router.patch("/posts/{post_id}")
async def edit_caption(post_id: str, body: CaptionIn, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    post = await _own_doc(db, "posts", post_id, user["id"], "post")
    await db.posts.update_one({"_id": post["_id"]}, {"$set": {"caption": body.caption.strip(), "edited": True}})
    post = await db.posts.find_one({"_id": post["_id"]})
    return (await decorate(db, [post], user["id"]))[0]


@router.delete("/posts/{post_id}")
async def delete_post(post_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    post = await _own_doc(db, "posts", post_id, user["id"], "post")
    await db.posts.delete_one({"_id": post["_id"]})
    await db.reactions.delete_many({"post_id": post_id})
    await db.comments.delete_many({"post_id": post_id})
    await db.photos.delete_many({"post_id": post_id})
    await db.notifications.delete_many({"post_id": post_id})
    return {"deleted": True}


# ------------------------------------------------------------------ reading
async def decorate(db, docs: list[dict], viewer_id: str) -> list[dict]:
    if not docs:
        return []
    ids = [str(d["_id"]) for d in docs]
    users = await users_by_ids(db, [d["user_id"] for d in docs])
    counts: dict[str, dict[str, int]] = {i: {r: 0 for r in REACTIONS} for i in ids}
    mine: dict[str, str] = {}
    async for r in db.reactions.find({"post_id": {"$in": ids}}):
        counts[r["post_id"]][r["type"]] += 1
        if r["user_id"] == viewer_id:
            mine[r["post_id"]] = r["type"]
    n_comments: dict[str, int] = {}
    async for c in db.comments.find({"post_id": {"$in": ids}, "hidden": {"$ne": True}}, {"post_id": 1}):
        n_comments[c["post_id"]] = n_comments.get(c["post_id"], 0) + 1
    out = []
    for d in docs:
        pid = str(d["_id"])
        out.append({
            "id": pid, "user": users.get(d["user_id"]), "kind": d["kind"], "caption": d.get("caption", ""),
            "snapshot": d.get("snapshot"), "verified": d.get("verified", False), "photo_ids": d.get("photo_ids", []),
            "run_id": d.get("run_id"), "workout_id": d.get("workout_id"), "created_at": iso(d["created_at"]),
            "edited": d.get("edited", False), "reactions": counts[pid], "total_reactions": sum(counts[pid].values()),
            "my_reaction": mine.get(pid), "comments": n_comments.get(pid, 0), "is_mine": d["user_id"] == viewer_id,
            "hidden": d.get("hidden", False),
        })
    return out


async def _visible_post(db, post_id: str, viewer_id: str) -> dict:
    post = await db.posts.find_one({"_id": oid(post_id, "post")})
    if post is None or (post["user_id"] != viewer_id and (post.get("hidden") or await is_blocked(db, viewer_id, post["user_id"]))):
        raise HTTPException(404, "post not found")
    return post


def _page(query: dict, before: str | None) -> dict:
    if before:
        query["_id"] = {"$lt": oid(before, "post")}
    return query


@router.get("/feed")
async def feed(request: Request, user=Depends(current_user), scope: str = "following", before: str | None = None,
               limit: int = 15):
    """Newest posts first. scope=following (people you follow + you) or everyone. Page with before=<last post id>."""
    db = request.app.state.db
    hidden = await blocked_ids(db, user["id"])
    q: dict = {"hidden": {"$ne": True}}
    if scope == "following":
        q["user_id"] = {"$in": [i for i in await following_ids(db, user["id"]) + [user["id"]] if i not in hidden]}
    elif hidden:
        q["user_id"] = {"$nin": list(hidden)}
    limit = max(1, min(limit, 30))
    docs = [d async for d in db.posts.find(_page(q, before)).sort("_id", -1).limit(limit)]
    items = await decorate(db, docs, user["id"])
    return {"items": items, "next": items[-1]["id"] if len(items) == limit else None}


@router.get("/users/{user_id}/posts")
async def user_posts(user_id: str, request: Request, user=Depends(current_user), before: str | None = None, limit: int = 15):
    db = request.app.state.db
    if user_id != user["id"] and await is_blocked(db, user["id"], user_id):
        raise HTTPException(404, "user not found")
    q: dict = {"user_id": user_id}
    if user_id != user["id"]:
        q["hidden"] = {"$ne": True}
    limit = max(1, min(limit, 30))
    docs = [d async for d in db.posts.find(_page(q, before)).sort("_id", -1).limit(limit)]
    items = await decorate(db, docs, user["id"])
    return {"items": items, "next": items[-1]["id"] if len(items) == limit else None}


@router.get("/posts/{post_id}")
async def get_post(post_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    return (await decorate(db, [await _visible_post(db, post_id, user["id"])], user["id"]))[0]


# ------------------------------------------------------------------ reactions ❤️ 🔥 💪 👏
class ReactIn(BaseModel):
    type: str = Field(pattern="^(" + "|".join(REACTIONS) + ")$")


@router.post("/posts/{post_id}/react")
async def react(post_id: str, body: ReactIn, request: Request, user=Depends(current_user)):
    """Set your reaction (the same one again removes it; a different one replaces it). One per person."""
    app, db = request.app, request.app.state.db
    post = await _visible_post(db, post_id, user["id"])
    current = await db.reactions.find_one({"post_id": post_id, "user_id": user["id"]})
    if current and current["type"] == body.type:
        await db.reactions.delete_one({"_id": current["_id"]})
        await retract(db, post["user_id"], "reaction", user["id"], post_id)
        mine = None
    else:
        if current:
            await db.reactions.update_one({"_id": current["_id"]}, {"$set": {"type": body.type}})
        else:
            await db.reactions.insert_one({"post_id": post_id, "user_id": user["id"], "type": body.type, "created_at": utcnow()})
        await retract(db, post["user_id"], "reaction", user["id"], post_id)
        await notify(app, post["user_id"], "reaction", actor_id=user["id"], post_id=post_id,
                     text=f"{user['name']} reacted {REACTION_EMOJI[body.type]} to your post")
        mine = body.type
    counts = {r: 0 for r in REACTIONS}
    async for r in db.reactions.find({"post_id": post_id}):
        counts[r["type"]] += 1
    return {"reactions": counts, "total_reactions": sum(counts.values()), "my_reaction": mine}


@router.get("/posts/{post_id}/reactions")
async def who_reacted(post_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    await _visible_post(db, post_id, user["id"])
    hidden = await blocked_ids(db, user["id"])
    rs = [r async for r in db.reactions.find({"post_id": post_id}).sort("created_at", -1) if r["user_id"] not in hidden]
    users = await users_by_ids(db, [r["user_id"] for r in rs])
    return [{"user": users[r["user_id"]], "type": r["type"]} for r in rs if r["user_id"] in users]


# ------------------------------------------------------------------ comments (one level of replies) and @mentions
class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    parent_id: str | None = None


@router.get("/posts/{post_id}/comments")
async def comments(post_id: str, request: Request, user=Depends(current_user)):
    """Top-level comments oldest first, each with its replies."""
    db = request.app.state.db
    post = await _visible_post(db, post_id, user["id"])
    hidden = await blocked_ids(db, user["id"])
    docs = [c async for c in db.comments.find({"post_id": post_id}).sort("created_at", 1)
            if c["user_id"] not in hidden and (not c.get("hidden") or c["user_id"] == user["id"])]
    users = await users_by_ids(db, [c["user_id"] for c in docs])

    def view(c):
        return {"id": str(c["_id"]), "user": users.get(c["user_id"]), "text": c["text"], "created_at": iso(c["created_at"]),
                "parent_id": c.get("parent_id"),
                "can_delete": c["user_id"] == user["id"] or post["user_id"] == user["id"], "replies": []}

    top = {str(c["_id"]): view(c) for c in docs if not c.get("parent_id")}
    for c in docs:
        if c.get("parent_id") in top:
            top[c["parent_id"]]["replies"].append(view(c))
    return list(top.values())


@router.post("/posts/{post_id}/comments", status_code=201)
async def add_comment(post_id: str, body: CommentIn, request: Request, user=Depends(current_user)):
    app, db = request.app, request.app.state.db
    post = await _visible_post(db, post_id, user["id"])
    text = body.text.strip()
    if not text:
        raise HTTPException(422, "write something")
    parent = None
    if body.parent_id:
        parent = await db.comments.find_one({"_id": oid(body.parent_id, "comment"), "post_id": post_id})
        if parent is None:
            raise HTTPException(404, "comment not found")
        if parent.get("parent_id"):                 # replying to a reply: attach to the same thread
            parent = await db.comments.find_one({"_id": ObjectId(parent["parent_id"])}) or parent
    mentions = await resolve_mentions(db, text, exclude=user["id"])
    doc = {"post_id": post_id, "user_id": user["id"], "text": text, "parent_id": str(parent["_id"]) if parent else None,
           "mentions": mentions, "created_at": utcnow()}
    res = await db.comments.insert_one(doc)
    told = {user["id"]}
    if parent and parent["user_id"] not in told:
        await notify(app, parent["user_id"], "reply", actor_id=user["id"], post_id=post_id,
                     text=f"{user['name']} replied: {text[:100]}", push_title=f"{user['name']} replied to you")
        told.add(parent["user_id"])
    if post["user_id"] not in told:
        await notify(app, post["user_id"], "comment", actor_id=user["id"], post_id=post_id,
                     text=f"{user['name']} commented: {text[:100]}", push_title=f"{user['name']} commented on your post")
        told.add(post["user_id"])
    for uid in mentions:
        if uid not in told:
            await notify(app, uid, "mention", actor_id=user["id"], post_id=post_id,
                         text=f"{user['name']} mentioned you: {text[:100]}", push_title=f"{user['name']} mentioned you")
    users = await users_by_ids(db, [user["id"]])
    return {"id": str(res.inserted_id), "user": users.get(user["id"]), "text": text, "created_at": iso(doc["created_at"]),
            "parent_id": doc["parent_id"], "can_delete": True, "replies": []}


@router.delete("/comments/{comment_id}")
async def delete_comment(comment_id: str, request: Request, user=Depends(current_user)):
    """Your own comment, or any comment on your post. Deleting a comment removes its replies too."""
    db = request.app.state.db
    c = await db.comments.find_one({"_id": oid(comment_id, "comment")})
    if c is None:
        raise HTTPException(404, "comment not found")
    post = await db.posts.find_one({"_id": ObjectId(c["post_id"])}, {"user_id": 1})
    if c["user_id"] != user["id"] and not (post and post["user_id"] == user["id"]):
        raise HTTPException(403, "not allowed")
    await db.comments.delete_many({"$or": [{"_id": c["_id"]}, {"parent_id": comment_id}]})
    return {"deleted": True}


# ------------------------------------------------------------------ stories: LIVE rings + last 24 h of posts
@router.get("/stories")
async def stories(request: Request, user=Depends(current_user)):
    """One ring per person. People running at the ground right now come first with a LIVE ring
    (open it to follow them on the 3D ground); then people you follow (and you) with posts from the last 24 h."""
    app, db = request.app, request.app.state.db
    hidden = await blocked_ids(db, user["id"])
    # the live board only ever holds runners who are visible (ghost mode is never published); "id" = user id
    live = [r for r in await app.state.hub.positions() if r.get("id") not in hidden]
    ids = [i for i in await following_ids(db, user["id"]) + [user["id"]] if i not in hidden]
    since = utcnow() - timedelta(hours=STORY_HOURS)
    docs = [d async for d in db.posts.find({"user_id": {"$in": ids}, "hidden": {"$ne": True},
                                            "created_at": {"$gte": since}}).sort("created_at", 1)]
    posts = await decorate(db, docs, user["id"])
    by_user: dict[str, list] = {}
    for p in posts:
        by_user.setdefault(p["user"]["id"] if p["user"] else "", []).append(p)
    users = await users_by_ids(db, [r["id"] for r in live] + list(by_user))
    out, seen = [], set()
    for r in live:
        uid = r["id"]
        if uid in seen or uid not in users:
            continue
        seen.add(uid)
        out.append({"user": users[uid], "live": True,
                    "run": {"run_id": r.get("run_id"), "laps": r.get("laps", 0), "distance_m": r.get("distance_m", 0),
                            "track_id": r.get("track_id")},
                    "items": by_user.get(uid, [])})
    rest = [(uid, items) for uid, items in by_user.items() if uid not in seen and uid in users]
    mine = [kv for kv in rest if kv[0] == user["id"]]
    others = sorted([kv for kv in rest if kv[0] != user["id"]], key=lambda kv: kv[1][-1]["created_at"], reverse=True)
    for uid, items in mine + others:
        out.append({"user": users[uid], "live": False, "run": None, "items": items})
    return out
