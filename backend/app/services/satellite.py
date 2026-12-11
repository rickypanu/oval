"""Satellite photo of the ground, used as the 3D ground texture.

The backend downloads map tiles once (from any XYZ tile service you are
allowed to use), stitches them, crops exactly to the ground's area and caches
the JPEG in MongoDB. The app then drapes it under the 3D tracks, so the real
grass, paths and buildings show where they really are.

Tiles are Web-Mercator; over a few hundred metres the scale is constant, so a
crop in pixel space is an accurate east/north rectangle.
"""
import hashlib
import io
import math
from typing import Awaitable, Callable

import httpx
from PIL import Image

TILE = 256
TileFetcher = Callable[[int, int, int], Awaitable[bytes]]


def lnglat_to_pixel(lng: float, lat: float, z: int) -> tuple[float, float]:
    n = TILE * 2 ** z
    x = (lng + 180) / 360 * n
    s = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


def http_fetcher(url_template: str) -> TileFetcher:
    async def fetch(z: int, x: int, y: int) -> bytes:
        async with httpx.AsyncClient(timeout=20, headers={"User-Agent": "Ovalo/1.0 (campus running app)"}) as c:
            r = await c.get(url_template.format(z=z, x=x, y=y))
            r.raise_for_status()
            return r.content
    return fetch


async def build_image(south: float, west: float, north: float, east: float, zoom: int,
                      fetch: TileFetcher, max_tiles: int = 64) -> bytes:
    """JPEG covering exactly [south..north] x [west..east]."""
    x0, y0 = lnglat_to_pixel(west, north, zoom)
    x1, y1 = lnglat_to_pixel(east, south, zoom)
    tx0, ty0, tx1, ty1 = int(x0 // TILE), int(y0 // TILE), int(x1 // TILE), int(y1 // TILE)
    count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1)
    if count > max_tiles:
        raise ValueError(f"area needs {count} tiles; lower the zoom")
    canvas = Image.new("RGB", ((tx1 - tx0 + 1) * TILE, (ty1 - ty0 + 1) * TILE), (74, 140, 60))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            tile = Image.open(io.BytesIO(await fetch(zoom, tx, ty))).convert("RGB")
            canvas.paste(tile, ((tx - tx0) * TILE, (ty - ty0) * TILE))
    box = (round(x0 - tx0 * TILE), round(y0 - ty0 * TILE), round(x1 - tx0 * TILE), round(y1 - ty0 * TILE))
    img = canvas.crop(box)
    # textures behave best with power-of-two-ish, not-too-large sizes on phones
    if max(img.size) > 2048:
        img.thumbnail((2048, 2048))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=82)
    return out.getvalue()


def area_for(ground, margin_m: float = 30.0) -> dict:
    """East/north rectangle around tracks + landmarks (+ margin), in lat/lng and local terms."""
    from ..geo.landmarks import footprint_local
    pts = [p for t in ground.tracks.values() for p in t.pts]
    for lm in ground.landmarks_local:
        pts += footprint_local(lm)
    enu = [ground.proj.to_enu(*ground.proj.to_latlng(x, y)) for x, y in pts]
    e0, e1 = min(e for e, _ in enu) - margin_m, max(e for e, _ in enu) + margin_m
    n0, n1 = min(n for _, n in enu) - margin_m, max(n for _, n in enu) + margin_m
    lat0, lng0 = ground.proj.lat0, ground.proj.lng0
    south, west = lat0 + n0 / 110_574.0, lng0 + e0 / ground.proj.m_per_deg_lng
    north, east = lat0 + n1 / 110_574.0, lng0 + e1 / ground.proj.m_per_deg_lng
    ce, cn = (e0 + e1) / 2, (n0 + n1) / 2
    cx, cy = ground.proj.to_xy(lat0 + cn / 110_574.0, lng0 + ce / ground.proj.m_per_deg_lng)
    return {
        "south": south, "west": west, "north": north, "east": east,
        # how the app places the image: an east/north rectangle centred at (x, y) in the local frame,
        # turned by -angle_deg (the local frame is rotated to the 400 m track's axis)
        "x": round(cx, 2), "y": round(cy, 2),
        "width_m": round(e1 - e0, 2), "height_m": round(n1 - n0, 2),
        "angle_deg": ground.cfg.angle_deg,
    }


def cache_key(area: dict, zoom: int, template: str) -> str:
    raw = f"{area['south']:.6f},{area['west']:.6f},{area['north']:.6f},{area['east']:.6f},{zoom},{template}"
    return hashlib.sha1(raw.encode()).hexdigest()[:16]
