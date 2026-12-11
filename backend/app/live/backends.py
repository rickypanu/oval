"""Where live state lives.

MemoryLive : one server process (default; Render free tier).
RedisLive  : several workers / servers share runners, the live board and
             notification throttles through Redis (e.g. Upstash free tier).

Both store, per active run: meta (who, lane, ghost mode) + the RunTracker.
"""
import asyncio
import json
import time
import uuid
from collections import defaultdict
from contextlib import asynccontextmanager

from ..engine.tracker import RunTracker
from ..geo.ground import Ground

RUN_TTL_S = 6 * 3600          # forget a live run after 6 h without updates
KEEP_LAST = 120               # live trackers only need recent history (results are replayed from MongoDB)


class MemoryLive:
    def __init__(self):
        self._runs: dict[str, tuple[dict, RunTracker]] = {}
        self._board: dict[str, dict] = {}
        self._locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)
        self._throttle: dict[str, float] = {}
        self._ground_version = 0

    @asynccontextmanager
    async def lock(self, run_id: str):
        async with self._locks[run_id]:
            yield

    async def load(self, run_id: str, ground: Ground):
        return self._runs.get(run_id)

    async def save(self, run_id: str, meta: dict, tracker: RunTracker) -> None:
        self._runs[run_id] = (meta, tracker)

    async def delete(self, run_id: str) -> None:
        self._runs.pop(run_id, None)
        self._board.pop(run_id, None)
        self._locks.pop(run_id, None)

    async def publish(self, run_id: str, payload: dict) -> None:
        self._board[run_id] = payload

    async def unpublish(self, run_id: str) -> None:
        self._board.pop(run_id, None)

    async def board(self) -> list[dict]:
        return list(self._board.values())

    async def allow_once(self, key: str, ttl_s: float) -> bool:
        now = time.time()
        if self._throttle.get(key, 0) > now:
            return False
        self._throttle[key] = now + ttl_s
        return True

    async def ground_version(self) -> int:
        return self._ground_version

    async def bump_ground_version(self) -> int:
        self._ground_version += 1
        return self._ground_version


class RedisLive:
    def __init__(self, redis, prefix: str = "ovalo"):
        self.r = redis
        self.p = prefix

    def _k(self, *parts: str) -> str:
        return ":".join((self.p, *parts))

    @asynccontextmanager
    async def lock(self, run_id: str, timeout_s: float = 10.0):
        """Simple distributed lock: SET NX with expiry, released only by its owner."""
        key, token = self._k("lock", run_id), uuid.uuid4().hex
        deadline = time.monotonic() + timeout_s
        while not await self.r.set(key, token, nx=True, px=int(timeout_s * 1000)):
            if time.monotonic() > deadline:
                raise TimeoutError(f"run {run_id} is busy")
            await asyncio.sleep(0.02)
        try:
            yield
        finally:
            current = await self.r.get(key)
            if current is not None and (current.decode() if isinstance(current, bytes) else current) == token:
                await self.r.delete(key)

    async def load(self, run_id: str, ground: Ground):
        raw = await self.r.get(self._k("run", run_id))
        if raw is None:
            return None
        data = json.loads(raw)
        return data["meta"], RunTracker.from_state(ground, data["state"])

    async def save(self, run_id: str, meta: dict, tracker: RunTracker) -> None:
        data = json.dumps({"meta": meta, "state": tracker.to_state(keep_last=KEEP_LAST)})
        await self.r.set(self._k("run", run_id), data, ex=RUN_TTL_S)

    async def delete(self, run_id: str) -> None:
        await self.r.delete(self._k("run", run_id))
        await self.r.hdel(self._k("board"), run_id)

    async def publish(self, run_id: str, payload: dict) -> None:
        await self.r.hset(self._k("board"), run_id, json.dumps(payload))

    async def unpublish(self, run_id: str) -> None:
        await self.r.hdel(self._k("board"), run_id)

    async def board(self) -> list[dict]:
        raw = await self.r.hgetall(self._k("board"))
        return [json.loads(v) for v in raw.values()]

    async def allow_once(self, key: str, ttl_s: float) -> bool:
        return bool(await self.r.set(self._k("throttle", key), "1", nx=True, ex=max(1, int(ttl_s))))

    async def ground_version(self) -> int:
        return int(await self.r.get(self._k("ground_version")) or 0)

    async def bump_ground_version(self) -> int:
        return int(await self.r.incr(self._k("ground_version")))
