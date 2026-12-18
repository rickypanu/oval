import asyncio
import re
import secrets

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from ..core.config import get_settings
from ..core.passwords import LoginThrottle, hash_password, verify_password
from ..core.security import create_token, current_user
from ..db.mongo import utcnow

router = APIRouter(prefix="/auth", tags=["auth"])

AVATAR_COLORS = ["#E4572E", "#17BEBB", "#FFC914", "#76B041", "#7E5BEF", "#F25F9C", "#2E86DE", "#FF8C42"]


class DevLogin(BaseModel):
    name: str = Field(min_length=2, max_length=30)


class GoogleLogin(BaseModel):
    id_token: str


# ---- usernames (Instagram style: lowercase letters, numbers, "." and "_") ----
USERNAME_RE = re.compile(r"^(?!\.)(?!.*\.\.)(?!.*\.$)[a-z0-9._]{3,30}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$")
RESERVED = {"admin", "administrator", "ovalo", "support", "help", "root", "api", "login", "signup",
            "me", "official", "moderator", "system", "null", "undefined", "pu", "panjabuniversity"}


def username_problem(username: str) -> str | None:
    """None if the username is valid, otherwise a message to show the user."""
    if len(username) < 3 or len(username) > 30:
        return "Use 3 to 30 characters."
    if not USERNAME_RE.match(username):
        return "Use only lowercase letters, numbers, . and _ (no dot at the start, end, or twice in a row)."
    if username.isdigit():
        return "Add at least one letter."
    if username in RESERVED:
        return "This username isn't available."
    return None


def _clean_username(v: str) -> str:
    v = v.strip().lower().lstrip("@")
    problem = username_problem(v)
    if problem:
        raise ValueError(problem)
    return v


def _password_problem(password: str, username: str = "") -> str | None:
    if len(password) < 8:
        return "Password must be at least 8 characters."
    if len(password) > 128:
        return "Password is too long."
    if username and password.lower() == username.lower():
        return "Password can't be the same as your username."
    if password.lower() in {"password", "12345678", "123456789", "1234567890", "qwerty123", "password1", "ovalo123"}:
        return "This password is too common."
    return None


class Signup(BaseModel):
    username: str
    name: str = Field(min_length=1, max_length=30)
    password: str
    email: str | None = None

    @field_validator("username")
    @classmethod
    def _username(cls, v: str) -> str:
        return _clean_username(v)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Enter your name.")
        return v

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        v = v.strip().lower()
        if not EMAIL_RE.match(v) or len(v) > 120:
            raise ValueError("Enter a valid email address.")
        return v


class Login(BaseModel):
    login: str = Field(min_length=1, max_length=120)      # username or email
    password: str = Field(min_length=1, max_length=128)


class PasswordChange(BaseModel):
    current_password: str | None = None
    new_password: str


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=30)
    username: str | None = None

    @field_validator("username")
    @classmethod
    def _u(cls, v: str | None) -> str | None:
        return None if v is None else _clean_username(v)


def _throttle(request: Request) -> LoginThrottle:
    t = getattr(request.app.state, "login_throttle", None)
    if t is None:
        t = request.app.state.login_throttle = LoginThrottle()
    return t


async def _username_taken(db, username: str, except_id=None) -> bool:
    q: dict = {"username": username}
    if except_id is not None:
        q["_id"] = {"$ne": except_id}
    return await db.users.find_one(q, {"_id": 1}) is not None


async def _unique_username(db, base: str) -> str:
    """For Google accounts: turn the name or email into a free username, e.g. ricky.panu, ricky.panu_42."""
    base = re.sub(r"[^a-z0-9._]", "", base.lower().replace(" ", "."))
    base = re.sub(r"\.{2,}", ".", base).strip(".")[:24]
    if len(base) < 3 or base.isdigit():
        base = f"runner{base}"[:24]
    candidate = base
    for _ in range(20):
        if username_problem(candidate) is None and not await _username_taken(db, candidate):
            return candidate
        candidate = f"{base}_{secrets.randbelow(9000) + 100}"
    return f"runner_{secrets.token_hex(4)}"


def _public(user: dict) -> dict:
    from ..services.push import DEFAULT_PREFS
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "username": user.get("username"),
        "email": user.get("email"),
        "email_verified": bool(user.get("email") and user.get("email_verified")),
        "has_password": bool(user.get("password_hash")),
        "avatar_color": user.get("avatar_color", AVATAR_COLORS[0]),
        "privacy": {"show_live": True, "show_battery": False, **user.get("privacy", {})},
        "notify": {**DEFAULT_PREFS, **user.get("notify", {})},
        "google": bool(user.get("google_sub")),
    }


async def _issue(db, user: dict) -> dict:
    return {"token": create_token(str(user["_id"]), user["name"]), "user": _public(user)}


@router.get("/username-available")
async def username_available(username: str, request: Request):
    """Live check while typing on the sign-up screen."""
    username = username.strip().lower().lstrip("@")
    problem = username_problem(username)
    if problem:
        return {"available": False, "reason": problem}
    if await _username_taken(request.app.state.db, username):
        return {"available": False, "reason": "This username is taken."}
    return {"available": True, "reason": None}


@router.post("/signup", status_code=201)
async def signup(body: Signup, request: Request):
    problem = _password_problem(body.password, body.username)
    if problem:
        raise HTTPException(422, problem)
    db = request.app.state.db
    if await _username_taken(db, body.username):
        raise HTTPException(409, "This username is taken.")
    if body.email and await db.users.find_one({"email": body.email}, {"_id": 1}):
        raise HTTPException(409, "An account with this email already exists. Log in instead.")
    count = await db.users.count_documents({})
    user = {
        "username": body.username,
        "name": body.name,
        "password_hash": await asyncio.to_thread(hash_password, body.password),
        "avatar_color": AVATAR_COLORS[count % len(AVATAR_COLORS)],
        "privacy": {"show_live": True},
        "created_at": utcnow(),
    }
    if body.email:
        user["email"] = body.email
    try:
        res = await db.users.insert_one(user)
    except Exception as exc:  # unique index race: someone took it a moment ago
        raise HTTPException(409, "This username or email is taken.") from exc
    user["_id"] = res.inserted_id
    if body.email:                                   # send the verification code (never blocks sign-up)
        from .account_email import send_code
        try:
            await send_code(request.app, str(res.inserted_id), body.email, "verify")
        except Exception:  # noqa: BLE001
            pass
    return await _issue(db, user)


@router.post("/login")
async def login(body: Login, request: Request):
    """Log in with username (or email) + password. Same error for "no such user" and "wrong password"."""
    key = body.login.strip().lower().lstrip("@")
    throttle = _throttle(request)
    wait = throttle.blocked_for(key)
    if wait:
        raise HTTPException(429, f"Too many attempts. Try again in {max(1, wait // 60)} min.")
    db = request.app.state.db
    field = "email" if "@" in key else "username"
    user = await db.users.find_one({field: key})
    ok = await asyncio.to_thread(verify_password, body.password, user.get("password_hash") if user else None)
    if not ok or user is None:
        throttle.failed(key)
        raise HTTPException(401, "Wrong username or password.")
    throttle.succeeded(key)
    return await _issue(db, user)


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
        name = (info.get("name") or info.get("given_name") or "Runner")[:30]
        email = (info.get("email") or "").lower()
        user = {
            "google_sub": info["sub"],
            "username": await _unique_username(db, email.split("@")[0] if email else name),
            "name": name,
            # kept apart from "email": a password account's email is not verified, so never link the two automatically
            "google_email": email or None,
            "avatar_color": AVATAR_COLORS[count % len(AVATAR_COLORS)],
            "privacy": {"show_live": True},
            "created_at": utcnow(),
        }
        res = await db.users.insert_one(user)
        user["_id"] = res.inserted_id
    return await _issue(db, user)


me_router = APIRouter(tags=["me"])


class PrivacyUpdate(BaseModel):
    show_live: bool | None = None
    show_battery: bool | None = None      # opt-in: others on the live ground see your battery %


class NotifyUpdate(BaseModel):
    ground_activity: bool | None = None
    competition: bool | None = None
    social: bool | None = None


class PushTokenIn(BaseModel):
    token: str = Field(pattern=r"^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$")
    platform: str = "android"


@me_router.get("/me")
async def me(request: Request, user=Depends(current_user)):
    doc = await request.app.state.db.users.find_one({"_id": ObjectId(user["id"])})
    if doc is None:
        raise HTTPException(404, "user not found")
    return _public(doc)


@me_router.patch("/me")
async def update_profile(body: ProfileUpdate, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    uid = ObjectId(user["id"])
    changes: dict = {}
    if body.name is not None:
        changes["name"] = " ".join(body.name.split())
    if body.username is not None:
        if await _username_taken(db, body.username, except_id=uid):
            raise HTTPException(409, "This username is taken.")
        changes["username"] = body.username
    if changes:
        await db.users.update_one({"_id": uid}, {"$set": changes})
    return await me(request, user)


@me_router.post("/me/password")
async def change_password(body: PasswordChange, request: Request, user=Depends(current_user)):
    """Change your password, or add one to a Google account so you can also log in with username + password."""
    db = request.app.state.db
    doc = await db.users.find_one({"_id": ObjectId(user["id"])})
    if doc is None:
        raise HTTPException(404, "user not found")
    if doc.get("password_hash"):
        key = f"pw:{user['id']}"
        throttle = _throttle(request)
        if throttle.blocked_for(key):
            raise HTTPException(429, "Too many attempts. Try again later.")
        if not body.current_password or not await asyncio.to_thread(
            verify_password, body.current_password, doc["password_hash"]
        ):
            throttle.failed(key)
            raise HTTPException(401, "Current password is wrong.")
        throttle.succeeded(key)
    problem = _password_problem(body.new_password, doc.get("username") or "")
    if problem:
        raise HTTPException(422, problem)
    await db.users.update_one(
        {"_id": doc["_id"]}, {"$set": {"password_hash": await asyncio.to_thread(hash_password, body.new_password)}}
    )
    return {"ok": True}


@me_router.patch("/me/privacy")
async def update_privacy(body: PrivacyUpdate, request: Request, user=Depends(current_user)):
    changes = {f"privacy.{k}": v for k, v in (("show_live", body.show_live), ("show_battery", body.show_battery)) if v is not None}
    if changes:
        await request.app.state.db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": changes})
    if body.show_live is not None:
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
