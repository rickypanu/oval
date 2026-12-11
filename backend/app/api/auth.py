from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..core.security import create_token, current_user
from ..db.mongo import utcnow

router = APIRouter(prefix="/auth", tags=["auth"])

AVATAR_COLORS = ["#E4572E", "#17BEBB", "#FFC914", "#76B041", "#7E5BEF", "#F25F9C", "#2E86DE", "#FF8C42"]


class DevLogin(BaseModel):
    name: str = Field(min_length=2, max_length=30)


class GoogleLogin(BaseModel):
    id_token: str


def _public(user: dict) -> dict:
    from ..services.push import DEFAULT_PREFS
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "avatar_color": user.get("avatar_color", AVATAR_COLORS[0]),
        "privacy": user.get("privacy", {"show_live": True}),
        "notify": {**DEFAULT_PREFS, **user.get("notify", {})},
        "google": bool(user.get("google_sub")),
    }


async def _issue(db, user: dict) -> dict:
    return {"token": create_token(str(user["_id"]), user["name"]), "user": _public(user)}


@router.post("/dev")
async def dev_login(body: DevLogin, request: Request):
    """Name-only login for development and the first campus beta."""
    if not get_settings().dev_auth:
        raise HTTPException(403, "dev login disabled")
    db = request.app.state.db
    count = await db.users.count_documents({})
    user = {
        "name": body.name.strip(),
        "avatar_color": AVATAR_COLORS[count % len(AVATAR_COLORS)],
        "privacy": {"show_live": True},
        "created_at": utcnow(),
    }
    res = await db.users.insert_one(user)
    user["_id"] = res.inserted_id
    return await _issue(db, user)


@router.post("/google")
async def google_login(body: GoogleLogin, request: Request):
    from google.auth.transport import requests as g_requests
    from google.oauth2 import id_token

    client_ids = [c.strip() for c in get_settings().google_client_ids.split(",") if c.strip()]
    if not client_ids:
        raise HTTPException(503, "Google login not configured")
    try:
        info = id_token.verify_oauth2_token(body.id_token, g_requests.Request())
    except ValueError as exc:
        raise HTTPException(401, "invalid Google token") from exc
    if info.get("aud") not in client_ids:
        raise HTTPException(401, "token was issued for another app")
    db = request.app.state.db
    user = await db.users.find_one({"google_sub": info["sub"]})
    if user is None:
        count = await db.users.count_documents({})
        user = {
            "google_sub": info["sub"],
            "name": (info.get("given_name") or info.get("name") or "Runner")[:30],
            "email": info.get("email"),
            "avatar_color": AVATAR_COLORS[count % len(AVATAR_COLORS)],
            "privacy": {"show_live": True},
            "created_at": utcnow(),
        }
        res = await db.users.insert_one(user)
        user["_id"] = res.inserted_id
    return await _issue(db, user)


me_router = APIRouter(tags=["me"])


class PrivacyUpdate(BaseModel):
    show_live: bool


class NotifyUpdate(BaseModel):
    ground_activity: bool | None = None
    competition: bool | None = None


class PushTokenIn(BaseModel):
    token: str = Field(pattern=r"^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$")
    platform: str = "android"


@me_router.get("/me")
async def me(request: Request, user=Depends(current_user)):
    doc = await request.app.state.db.users.find_one({"_id": ObjectId(user["id"])})
    if doc is None:
        raise HTTPException(404, "user not found")
    return _public(doc)


@me_router.patch("/me/privacy")
async def update_privacy(body: PrivacyUpdate, request: Request, user=Depends(current_user)):
    await request.app.state.db.users.update_one(
        {"_id": ObjectId(user["id"])}, {"$set": {"privacy.show_live": body.show_live}}
    )
    active = await request.app.state.db.runs.find_one({"user_id": user["id"], "status": "active"})
    if active:   # applies to a run in progress too
        await request.app.state.hub.set_hidden(str(active["_id"]), not body.show_live)
    return {"ok": True}


@me_router.patch("/me/notifications")
async def update_notifications(body: NotifyUpdate, request: Request, user=Depends(current_user)):
    changes = {f"notify.{k}": v for k, v in body.model_dump().items() if v is not None}
    if changes:
        await request.app.state.db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": changes})
    return await me(request, user)


@me_router.post("/me/push-token")
async def register_push_token(body: PushTokenIn, request: Request, user=Depends(current_user)):
    """One token per phone. If someone else logs in on the same phone, the token moves to them."""
    await request.app.state.db.push_tokens.replace_one(
        {"token": body.token},
        {"token": body.token, "user_id": user["id"], "platform": body.platform, "updated_at": utcnow()},
        upsert=True,
    )
    return {"ok": True}


@me_router.delete("/me/push-token")
async def remove_push_token(body: PushTokenIn, request: Request, user=Depends(current_user)):
    await request.app.state.db.push_tokens.delete_one({"token": body.token, "user_id": user["id"]})
    return {"ok": True}
