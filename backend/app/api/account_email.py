"""Email verification and "forgot password", with 6-digit codes sent through Brevo.

Codes: 15 minutes, 5 wrong tries, at most one email a minute and 5 an hour per account and purpose,
stored only as a keyed hash. "Forgot password" answers the same whether or not the account exists,
and only sends to a verified email.
"""
import asyncio
import hashlib
import hmac
import re
import secrets
from datetime import timedelta

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..core.config import get_settings
from ..core.passwords import hash_password
from ..core.security import current_user
from ..db.mongo import utcnow
from ..services.mail import code_email

router = APIRouter(tags=["account"])

CODE_TTL = timedelta(minutes=15)
MAX_TRIES = 5
RESEND_GAP = timedelta(seconds=60)
MAX_PER_HOUR = 5
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$")


def _hash(code: str, user_id: str, purpose: str) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"{purpose}:{user_id}:{code}".encode(), hashlib.sha256).hexdigest()


async def send_code(app, user_id: str, email: str, purpose: str) -> None:
    """Create a fresh code (replacing older ones for this purpose) and email it. Raises 429 when sending too often."""
    db = app.state.db
    now = utcnow()
    last = await db.email_codes.find_one({"user_id": user_id, "purpose": purpose})
    if last:
        sent = [t for t in last.get("sent", []) if now - t < timedelta(hours=1)]
        if sent and now - max(sent) < RESEND_GAP:
            raise HTTPException(429, "Wait a minute before asking for another code.")
        if len(sent) >= MAX_PER_HOUR:
            raise HTTPException(429, "Too many codes asked for. Try again in an hour.")
    else:
        sent = []
    code = f"{secrets.randbelow(1_000_000):06d}"
    await db.email_codes.update_one(
        {"user_id": user_id, "purpose": purpose},
        {"$set": {"email": email, "code_hash": _hash(code, user_id, purpose), "expires_at": now + CODE_TTL,
                  "tries": 0, "sent": [*sent, now]}},
        upsert=True,
    )
    subject, text, html = code_email(code, purpose)
    await app.state.mailer.send(email, subject, text, html)


async def check_code(db, user_id: str, purpose: str, code: str) -> dict:
    """Returns the code record when right; raises 400 with a clear message otherwise."""
    rec = await db.email_codes.find_one({"user_id": user_id, "purpose": purpose})
    expires = rec and rec["expires_at"]
    if expires is not None and expires.tzinfo is None:
        expires = expires.replace(tzinfo=utcnow().tzinfo)
    if not rec or expires < utcnow():
        raise HTTPException(400, "That code has expired. Ask for a new one.")
    if rec.get("tries", 0) >= MAX_TRIES:
        raise HTTPException(400, "Too many wrong codes. Ask for a new one.")
    if not hmac.compare_digest(rec["code_hash"], _hash(code.strip(), user_id, purpose)):
        await db.email_codes.update_one({"_id": rec["_id"]}, {"$inc": {"tries": 1}})
        left = MAX_TRIES - rec.get("tries", 0) - 1
        raise HTTPException(400, f"Wrong code. {left} {'try' if left == 1 else 'tries'} left." if left > 0
                            else "Too many wrong codes. Ask for a new one.")
    await db.email_codes.delete_one({"_id": rec["_id"]})
    return rec


# ------------------------------------------------------------------ verify your email
class EmailIn(BaseModel):
    email: str = Field(max_length=120)


class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


@router.post("/me/email")
async def start_email(body: EmailIn, request: Request, user=Depends(current_user)):
    """Add or change your email: a code is sent to it; the email is saved once you enter the code."""
    db = request.app.state.db
    email = body.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(422, "Enter a valid email address.")
    other = await db.users.find_one({"email": email, "_id": {"$ne": ObjectId(user["id"])}}, {"_id": 1})
    if other:
        raise HTTPException(409, "Another account already uses this email.")
    await send_code(request.app, user["id"], email, "verify")
    return {"sent": True, "email": email}


@router.post("/me/email/resend")
async def resend(request: Request, user=Depends(current_user)):
    db = request.app.state.db
    rec = await db.email_codes.find_one({"user_id": user["id"], "purpose": "verify"})
    u = await db.users.find_one({"_id": ObjectId(user["id"])}, {"email": 1})
    email = (rec or {}).get("email") or (u or {}).get("email")
    if not email:
        raise HTTPException(400, "Add an email first.")
    await send_code(request.app, user["id"], email, "verify")
    return {"sent": True, "email": email}


@router.post("/me/email/verify")
async def verify(body: CodeIn, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    rec = await check_code(db, user["id"], "verify", body.code)
    email = rec["email"]
    if await db.users.find_one({"email": email, "_id": {"$ne": ObjectId(user["id"])}}, {"_id": 1}):
        raise HTTPException(409, "Another account already uses this email.")
    await db.users.update_one({"_id": ObjectId(user["id"])}, {"$set": {"email": email, "email_verified": True}})
    return {"verified": True, "email": email}


# ------------------------------------------------------------------ forgot password
class ForgotIn(BaseModel):
    login: str = Field(min_length=1, max_length=120)


class ResetIn(BaseModel):
    login: str = Field(min_length=1, max_length=120)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(min_length=1, max_length=128)


async def _find(db, login: str) -> dict | None:
    key = login.strip().lower().lstrip("@")
    return await db.users.find_one({"email" if "@" in key else "username": key})


@router.post("/auth/forgot")
async def forgot(body: ForgotIn, request: Request):
    """Always the same answer, so nobody can use this to find out who has an account."""
    db = request.app.state.db
    u = await _find(db, body.login)
    if u and u.get("email") and u.get("email_verified"):
        try:
            await send_code(request.app, str(u["_id"]), u["email"], "reset")
        except HTTPException:
            pass                                    # rate-limited: answer the same anyway
    await asyncio.sleep(0)                          # same shape of work either way
    return {"ok": True, "message": "If that account has a verified email, a 6-digit code is on its way."}


@router.post("/auth/reset")
async def reset(body: ResetIn, request: Request):
    from .auth import _password_problem          # same rules as sign-up
    db = request.app.state.db
    u = await _find(db, body.login)
    if u is None or not u.get("email_verified"):
        raise HTTPException(400, "That code has expired. Ask for a new one.")
    problem = _password_problem(body.new_password, u.get("username") or "")
    if problem:
        raise HTTPException(422, problem)
    await check_code(db, str(u["_id"]), "reset", body.code)
    await db.users.update_one({"_id": u["_id"]}, {"$set": {"password_hash": await asyncio.to_thread(hash_password, body.new_password)}})
    return {"ok": True, "message": "Password changed. Log in with your new password."}
