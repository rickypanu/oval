"""Upload a ground traced in Google Earth (.kml or .kmz) to the Ovalo server.

    python scripts/import_kml.py Ovalo_PU_Ground.kmz --server https://your-app.onrender.com --admin-key YOUR_ADMIN_KEY

The admin key is ADMIN_KEY from Render -> Environment. Check the file first without uploading:

    python scripts/import_kml.py Ovalo_PU_Ground.kmz --check
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file")
    ap.add_argument("--server", default="http://localhost:8000")
    ap.add_argument("--admin-key", default="")
    ap.add_argument("--check", action="store_true", help="only read the file and show what would be imported")
    args = ap.parse_args()
    data = Path(args.file).read_bytes()

    if args.check:
        from app.geo.kml import KmlError, import_kml
        try:
            _, report = import_kml(data)
        except KmlError as exc:
            print("ERROR:", exc)
            return 1
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
        return 0

    import requests
    if not args.admin_key:
        print("--admin-key is required (Render -> Environment -> ADMIN_KEY)")
        return 1
    r = requests.post(f"{args.server.rstrip('/')}/ground/import-kml", data=data,
                      headers={"X-Admin-Key": args.admin_key, "Content-Type": "application/octet-stream"}, timeout=120)
    if r.status_code != 200:
        print(f"ERROR {r.status_code}: {r.text}")
        return 1
    print(json.dumps(r.json()["report"], indent=2, ensure_ascii=False))
    print("\nDone. Reopen the Ground tab in the app to see the new ground.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
