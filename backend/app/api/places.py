"""Named places inside Panjab University (Sector 14 main campus + Sector 25 south campus) from OpenStreetMap.

The list is fetched from the free Overpass API, cached in MongoDB and refreshed about once a week, so searching
"hostel 7", "library" or "canteen" in the app doesn't depend on a third party being up at that moment.
"""
import asyncio
import logging
import math
import re
from datetime import timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from ..core.security import current_user
from ..db.mongo import utcnow
from .ground import _admin

log = logging.getLogger("ovalo.places")
router = APIRouter(prefix="/places", tags=["places"])

# (south, west, north, east): the two campuses
CAMPUSES = {
    "Sector 14": (30.7500, 76.7560, 30.7700, 76.7760),
    "Sector 25": (30.7420, 76.7520, 30.7530, 76.7650),
}
ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
KEYS = "amenity|leisure|tourism|shop|office|healthcare|building|sport"
MAX_AGE = timedelta(days=7)
MAX_ITEMS = 900
_lock = asyncio.Lock()


def query() -> str:
    parts = "".join(f'nwr["name"]["{k}"]({s},{w},{n},{e});' for (s, w, n, e) in CAMPUSES.values() for k in KEYS.split("|"))
    return f"[out:json][timeout:50];({parts});out center tags 2500;"


def kind_of(tags: dict) -> str:
    name = (tags.get("name") or "").lower()
    amenity, leisure, building = tags.get("amenity"), tags.get("leisure"), tags.get("building")
    if amenity in {"cafe", "restaurant", "fast_food", "canteen", "food_court", "ice_cream"} or "canteen" in name or "cafe" in name or "mess" in name.split():
        return "food"
    if amenity == "library" or "library" in name:
        return "library"
    if building == "dormitory" or "hostel" in name:
        return "hostel"
    if amenity in {"hospital", "clinic", "pharmacy", "doctors", "dentist"} or tags.get("healthcare") or "dispensary" in name or "health" in name:
        return "health"
    if amenity in {"bank", "atm"} or "atm" in name or "bank" in name:
        return "bank"
    if amenity in {"parking", "bicycle_parking"}:
        return "parking"
    if amenity == "place_of_worship" or "temple" in name or "gurudwara" in name or "mandir" in name:
        return "temple"
    if amenity in {"bus_station", "bus_stop"}:
        return "bus"
    if leisure in {"pitch", "sports_centre", "stadium", "track", "swimming_pool", "fitness_centre", "playground"} or tags.get("sport") or "gym" in name:
        return "sports"
    if amenity in {"university", "college", "school"} or re.search(r"department|institute|centre|center|faculty|school|uiet|uiams|auditorium|lab", name):
        return "department"
    if tags.get("shop"):
        return "shop"
    if tags.get("office") or "office" in name or "administrative" in name:
        return "office"
    return "place"


def area_of(lat: float, lng: float) -> str | None:
    for label, (s, w, n, e) in CAMPUSES.items():
        if s <= lat <= n and w <= lng <= e:
            return label
    return None


def parse(data: dict) -> list[dict]:
    """Overpass JSON -> a de-duplicated list of {id, name, kind, lat, lng, area} inside the campuses."""
    out: list[dict] = []
    seen: list[tuple[str, float, float]] = []
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        name = (tags.get("name:en") or tags.get("name") or "").strip()
        lat = el.get("lat") if el.get("lat") is not None else (el.get("center") or {}).get("lat")
        lng = el.get("lon") if el.get("lon") is not None else (el.get("center") or {}).get("lon")
        if not name or lat is None or lng is None:
            continue
        area = area_of(lat, lng)
        if not area:
            continue
        low = name.lower()
        if any(n == low and math.hypot((lat - a) * 110574, (lng - b) * 95000) < 60 for n, a, b in seen):
            continue
        seen.append((low, lat, lng))
        out.append({"id": f"{el.get('type', 'n')[0]}{el.get('id')}", "name": name, "kind": kind_of(tags),
                    "lat": round(lat, 6), "lng": round(lng, 6), "area": area})
    out.sort(key=lambda p: (p["area"], p["name"].lower()))
    return out[:MAX_ITEMS]


async def fetch_overpass() -> dict:
    last: Exception | None = None
    async with httpx.AsyncClient(timeout=60, headers={"User-Agent": "Ovalo/1.0 (running app, Panjab University)"}) as client:
        for url in ENDPOINTS:
            try:
                r = await client.post(url, data={"data": query()})
                r.raise_for_status()
                return r.json()
            except Exception as exc:        # try the next mirror
                last = exc
                log.warning("overpass %s failed: %s", url, exc)
    raise HTTPException(503, f"The places server is busy, try again in a minute ({last})")


async def load_places(request: Request, force: bool = False) -> dict:
    db = request.app.state.db
    doc = await db.places_cache.find_one({"_id": "pu"})
    if doc and not force and utcnow() - doc["fetched_at"] < MAX_AGE:
        return doc
    async with _lock:
        doc = await db.places_cache.find_one({"_id": "pu"})
        if doc and not force and utcnow() - doc["fetched_at"] < MAX_AGE:
            return doc
        try:
            items = parse(await fetch_overpass())
        except HTTPException:
            if doc:                          # serve the old list rather than nothing
                return doc
            raise
        if not items and doc:
            return doc
        new = {"_id": "pu", "fetched_at": utcnow(), "items": items}
        await db.places_cache.replace_one({"_id": "pu"}, new, upsert=True)
        return new


@router.get("/pu")
async def pu_places(request: Request, user=Depends(current_user)):
    doc = await load_places(request)
    return {"fetched_at": doc["fetched_at"], "count": len(doc["items"]), "items": doc["items"]}


@router.post("/pu/refresh", dependencies=[Depends(_admin)])
async def refresh_pu_places(request: Request):
    doc = await load_places(request, force=True)
    return {"fetched_at": doc["fetched_at"], "count": len(doc["items"])}
