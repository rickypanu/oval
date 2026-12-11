"""Send fake runners to a running backend so you can build/test the 3D live
view from your room. Uses the same simulator as the tests.

    python -m scripts.simulate_runners --api http://localhost:8000 --runners 4
"""
import argparse
import asyncio
import time

import httpx

from app.geo.ground import Ground, GroundConfig
from tests.sim import simulate_run

NAMES = ["Aman", "Simran", "Harjot", "Riya", "Kabir", "Nisha", "Arjun", "Meher"]


async def one_runner(api: str, ground: Ground, idx: int, laps: float) -> None:
    async with httpx.AsyncClient(base_url=api, timeout=10) as c:
        token = (await c.post("/auth/dev", json={"name": NAMES[idx % len(NAMES)]})).json()["token"]
        h = {"Authorization": f"Bearer {token}"}
        run_id = (await c.post("/runs/start", headers=h)).json()["id"]
        track = ground.tracks["track400"] if idx % 3 else ground.tracks.get("outer", ground.tracks["track400"])
        speed = 3.2 + 0.4 * idx
        pings = simulate_run(ground, track, speed_ms=speed, laps=laps, start_s=37 * idx,
                             t0=time.time(), seed=idx)
        batch = []
        for p in pings:
            batch.append({"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts * 1000})
            if len(batch) == 2:
                snap = (await c.post(f"/runs/{run_id}/points", json={"points": batch}, headers=h)).json()
                print(f"{NAMES[idx % len(NAMES)]:>7}: {snap.get('distance_m')} m, laps {snap.get('laps')}")
                batch = []
                await asyncio.sleep(2)
        print((await c.post(f"/runs/{run_id}/end", headers=h)).json().get("laps"))


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://localhost:8000")
    ap.add_argument("--runners", type=int, default=3)
    ap.add_argument("--laps", type=float, default=2.0)
    args = ap.parse_args()
    async with httpx.AsyncClient(base_url=args.api) as c:
        cfg = GroundConfig(**{k: v for k, v in (await c.get("/ground")).json().items() if k in ("name",)})
        g = (await c.get("/ground")).json()
        cfg.origin_lat, cfg.origin_lng, cfg.angle_deg = g["origin"]["lat"], g["origin"]["lng"], g["angle_deg"]
    ground = Ground(cfg)
    await asyncio.gather(*(one_runner(args.api, ground, i, args.laps) for i in range(args.runners)))


if __name__ == "__main__":
    asyncio.run(main())
