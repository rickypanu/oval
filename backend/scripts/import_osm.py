"""Import pitches, pools, buildings and trees around the ground from OpenStreetMap.

    python -m scripts.import_osm --api https://YOUR-APP.onrender.com --admin-key KEY [--radius 400] [--dry-run]

Run it on your laptop (needs internet). It asks the public Overpass API, converts the
results and POSTs them to /ground/landmarks/bulk. Check them in the app afterwards:
OSM mapping can be a few metres off or outdated. Data (c) OpenStreetMap contributors (ODbL).
"""
import argparse
import json

import httpx

from app.geo.osm import osm_to_landmarks, overpass_query

OVERPASS = "https://overpass-api.de/api/interpreter"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", required=True)
    ap.add_argument("--admin-key", required=True)
    ap.add_argument("--radius", type=int, default=400)
    ap.add_argument("--replace", action="store_true", help="replace existing landmarks instead of adding")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    ground = httpx.get(f"{args.api}/ground", timeout=20).json()
    lat, lng = ground["origin"]["lat"], ground["origin"]["lng"]
    if not ground.get("calibrated"):
        print("Warning: the 400 m track is not calibrated yet, so the search centre may be off.")
    data = httpx.post(OVERPASS, data={"data": overpass_query(lat, lng, args.radius)}, timeout=60).json()
    landmarks = osm_to_landmarks(data)
    for lm in landmarks:
        extra = f"{lm.length_m:.0f} x {lm.width_m:.0f} m" if lm.length_m else f"{len(lm.points_latlng or [])} points"
        print(f"  {lm.kind:<14} {lm.name:<30} {extra}")
    if args.dry_run or not landmarks:
        print(json.dumps([lm.model_dump() for lm in landmarks])[:2000] if args.dry_run else "Nothing found.")
        return
    r = httpx.post(f"{args.api}/ground/landmarks/bulk", params={"replace": args.replace},
                   json=[lm.model_dump() for lm in landmarks], headers={"X-Admin-Key": args.admin_key}, timeout=30)
    r.raise_for_status()
    print(f"Imported {len(landmarks)} landmarks.")


if __name__ == "__main__":
    main()
