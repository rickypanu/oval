"""Crash reports from the app, so problems on a particular phone show up without anyone typing them in.

  POST /diag/crash     the app sends what happened (stage, phone model, Android version, message)
  GET  /diag/crashes   admin: the latest reports and which phones they come from
"""
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field

from ..core.security import _bearer, decode_token
from ..db.mongo import utcnow
from ..services.social import iso
from .ground import _admin

router = APIRouter(prefix="/diag", tags=["diagnostics"])
KEEP = 500                 # newest reports kept
PER_DAY_PER_PHONE = 30


class Device(BaseModel):
    brand: str = Field(default="", max_length=60)
    model: str = Field(default="", max_length=80)
    os: str = Field(default="", max_length=20)
    os_version: str = Field(default="", max_length=20)
    api_level: int | None = None
    install_id: str = Field(default="", max_length=64)


class CrashIn(BaseModel):
    stage: str = Field(pattern="^[a-z0-9_-]{2,24}$")          # e.g. 3d, 3d-webgl, 3d-renderer-gone, boot
    message: str = Field(default="", max_length=2000)
    detail: str = Field(default="", max_length=4000)          # e.g. GL renderer string, last step reached
    device: Device = Device()
    app_version: str = Field(default="", max_length=30)


@router.post("/crash")
async def report_crash(body: CrashIn, request: Request, creds: HTTPAuthorizationCredentials | None = Depends(_bearer)):
    db = request.app.state.db
    user_id = None
    if creds is not None:
        try:
            user_id = decode_token(creds.credentials)["id"]
        except HTTPException:
            pass                                                # a report still counts without a valid login
    now = utcnow()
    who = body.device.install_id or (request.client.host if request.client else "")
    since = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if await db.crash_reports.count_documents({"who": who, "at": {"$gte": since}}) >= PER_DAY_PER_PHONE:
        return {"ok": True, "stored": False}
    await db.crash_reports.insert_one({**body.model_dump(), "user_id": user_id, "who": who, "at": now})
    old = await db.crash_reports.find({}, {"_id": 1}).sort("at", -1).skip(KEEP).to_list(None)
    if old:
        await db.crash_reports.delete_many({"_id": {"$in": [d["_id"] for d in old]}})
    return {"ok": True, "stored": True}


@router.get("/crashes", dependencies=[Depends(_admin)])
async def list_crashes(request: Request, limit: int = 100):
    docs = await request.app.state.db.crash_reports.find({}).sort("at", -1).to_list(max(1, min(limit, KEEP)))
    phones = Counter(f"{d['device'].get('brand', '')} {d['device'].get('model', '')}".strip() or "unknown" for d in docs)
    stages = Counter(d["stage"] for d in docs)
    return {
        "by_phone": phones.most_common(20),
        "by_stage": stages.most_common(),
        "items": [{"at": iso(d["at"]), "stage": d["stage"], "message": d["message"], "detail": d["detail"],
                   "device": d["device"], "app_version": d["app_version"], "user_id": d["user_id"]} for d in docs],
    }
