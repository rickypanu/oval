"""Live state: active runners (via a backend: memory or Redis) and this
worker's connected viewers.

Flow: a points batch -> lock the run -> load tracker -> add pings -> save ->
publish the runner's public position on the shared board. Every worker's
broadcast loop reads the board once a second and sends it to its own viewers.
"""
import asyncio
import json
import logging
import time
from dataclasses import dataclass
from typing import Awaitable, Callable

from fastapi import WebSocket

from ..core.config import Settings
from ..engine.tracker import Ping, RunTracker
from ..geo.ground import Ground
from ..geo.tracks import LANE_COUNT, display_offset
from .backends import MemoryLive

log = logging.getLogger("hub")


@dataclass
class Viewer:
    user_id: str
    allowed_until: float = 0.0


class LiveHub:
    def __init__(self, ground: Ground, settings: Settings, backend=None,
                 reload_ground: Callable[[], Awaitable[Ground]] | None = None):
        self.ground = ground
        self.settings = settings
        self.backend = backend or MemoryLive()
        self.viewers: dict[WebSocket, Viewer] = {}
        self._reload_ground = reload_ground
        self._ground_version = 0
        self._task: asyncio.Task | None = None

    # ------------------------------------------------------------- runners
    async def start(self, run_id: str, user_id: str, name: str, hidden: bool = False) -> dict:
        async with self.backend.lock(run_id):
            existing = await self.backend.load(run_id, self.ground)
            if existing:
                meta, tracker = existing
                meta["hidden"] = hidden
                await self.backend.save(run_id, meta, tracker)
                return meta
            used = {r.get("lane") for r in await self.backend.board()}
            lane = next((ln for ln in range(1, LANE_COUNT + 1) if ln not in used), 1)
            meta = {"run_id": run_id, "user_id": user_id, "name": name, "lane": lane, "hidden": hidden}
            await self.backend.save(run_id, meta, RunTracker(self.ground))
            return meta

    async def has(self, run_id: str) -> bool:
        return await self.backend.load(run_id, self.ground) is not None

    async def feed(self, run_id: str, pings: list[Ping], extra: dict | None = None) -> dict | None:
        """Add pings to a live run. Returns the runner's own stats, or None if the run isn't live here."""
        async with self.backend.lock(run_id):
            loaded = await self.backend.load(run_id, self.ground)
            if loaded is None:
                return None
            meta, tracker = loaded
            for p in pings:
                tracker.add(p)
            await self.backend.save(run_id, meta, tracker)
            await self._publish(meta, tracker, extra)
            return {**tracker.snapshot(), **(extra or {})}

    async def restore(self, run_id: str, user_id: str, name: str, hidden: bool, tracker: RunTracker) -> dict:
        """Put a run back on the live board (server restart / expired state): tracker rebuilt from MongoDB."""
        meta = await self.start(run_id, user_id, name, hidden)
        async with self.backend.lock(run_id):
            await self.backend.save(run_id, meta, tracker)
            await self._publish(meta, tracker, None)
        return tracker.snapshot()

    async def set_hidden(self, run_id: str, hidden: bool) -> None:
        async with self.backend.lock(run_id):
            loaded = await self.backend.load(run_id, self.ground)
            if loaded is None:
                return
            meta, tracker = loaded
            meta["hidden"] = hidden
            await self.backend.save(run_id, meta, tracker)
            await self._publish(meta, tracker, None)

    async def stop(self, run_id: str) -> None:
        await self.backend.delete(run_id)

    async def _publish(self, meta: dict, tracker: RunTracker, extra: dict | None) -> None:
        snap = tracker.snapshot()
        if meta.get("hidden") or snap["status"] not in ("on_track", "on_field") or snap["x"] is None:
            await self.backend.unpublish(meta["run_id"])
            return
        x, y = snap["x"], snap["y"]
        if snap["status"] == "on_track":
            track = self.ground.tracks.get(snap["track_id"])
            if track is not None:
                offset = display_offset(min(meta["lane"], track.lanes)) if track.lanes > 1 else 0.0
                x, y = track.point_at(snap["s"], offset)
        await self.backend.publish(meta["run_id"], {
            "id": meta["user_id"],
            "run_id": meta["run_id"],
            "name": meta["name"],
            "lane": meta["lane"],
            "status": snap["status"],
            "track_id": snap["track_id"],
            "x": round(x, 2),
            "y": round(y, 2),
            "s": snap["s"],
            "laps": snap["laps"],
            "distance_m": snap["distance_m"],
            "pace_s_per_km": snap["pace_s_per_km"],
            "cadence_spm": (extra or {}).get("cadence_spm"),
            "battery_pct": (extra or {}).get("battery_pct"),
            "charging": (extra or {}).get("charging"),
            "updated_at": time.time(),
        })

    async def positions(self) -> list[dict]:
        now = time.time()
        out = []
        for r in await self.backend.board():
            if now - r.get("updated_at", 0) > self.settings.runner_timeout_s:
                await self.backend.unpublish(r["run_id"])     # went quiet: phone off / left
                continue
            out.append({k: v for k, v in r.items() if k != "updated_at"})
        return out

    # ------------------------------------------------------------- viewers
    async def connect(self, ws: WebSocket, user_id: str) -> None:
        await ws.accept()
        self.viewers[ws] = Viewer(user_id)

    def disconnect(self, ws: WebSocket) -> None:
        self.viewers.pop(ws, None)

    def handle_message(self, ws: WebSocket, msg: dict) -> dict | None:
        viewer = self.viewers.get(ws)
        if viewer is None:
            return None
        if msg.get("type") == "viewer_location":
            try:
                lat, lng = float(msg["lat"]), float(msg["lng"])
                acc = float(msg.get("accuracy", 30))
            except (KeyError, TypeError, ValueError):
                return {"type": "error", "message": "bad viewer_location"}
            ok = acc <= 50 and self.ground.latlng_in_bounds(lat, lng)
            viewer.allowed_until = time.time() + self.settings.viewer_location_valid_s if ok else 0.0
            return {"type": "access", "allowed": ok}
        return None

    async def broadcast_once(self) -> None:
        if not self.viewers:
            return
        now = time.time()
        runners = await self.positions()
        live = json.dumps({"type": "positions", "ts": now, "runners": runners})
        locked = json.dumps({
            "type": "locked",
            "runners_count": len(runners),
            "message": f"Come to the ground (or within {int(self.ground.buffer_m)} m) to watch live",
        })
        dead = []
        for ws, viewer in list(self.viewers.items()):
            try:
                await ws.send_text(live if viewer.allowed_until > now else locked)
            except Exception:  # noqa: BLE001 - client went away
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    async def check_ground(self) -> None:
        """Another worker calibrated the ground: reload it here too."""
        version = await self.backend.ground_version()
        if version != self._ground_version and self._reload_ground is not None:
            self._ground_version = version
            self.ground = await self._reload_ground()

    async def _loop(self) -> None:
        period = 1.0 / self.settings.broadcast_hz
        tick = 0
        while True:
            try:
                if tick % 10 == 0:
                    await self.check_ground()
                await self.broadcast_once()
            except Exception:  # noqa: BLE001
                log.exception("broadcast failed")
            tick += 1
            await asyncio.sleep(period)

    def start_loop(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop())

    async def stop_loop(self) -> None:
        if self._task:
            self._task.cancel()
            self._task = None
