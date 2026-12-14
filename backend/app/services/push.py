"""Push notifications through Expo's push service (free, wraps FCM for Android).

Who gets what:
  - "ground_activity": someone started a run at the ground (each person gets
    at most one of these every 20 minutes, and never about the same runner twice
    within an hour).
  - "competition": someone beat your weekly best on a leaderboard.

The sender is swappable so tests never call the internet.
"""
import logging
from dataclasses import dataclass, field
from typing import Protocol

import httpx

from ..core.config import get_settings

log = logging.getLogger("push")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
DEFAULT_PREFS = {"ground_activity": True, "competition": True, "social": True}
RECIPIENT_GAP_S = 20 * 60       # min gap between "someone is running" pings to one person
RUNNER_GAP_S = 60 * 60          # don't announce the same runner again within an hour
METRIC_NAMES = {"best_400m_s": "400 m", "best_1k_s": "1 km", "best_5k_s": "5 km"}


class PushSender(Protocol):
    async def send(self, messages: list[dict]) -> list[dict]: ...


class ExpoPushSender:
    async def send(self, messages: list[dict]) -> list[dict]:
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        token = get_settings().expo_access_token
        if token:
            headers["Authorization"] = f"Bearer {token}"
        tickets: list[dict] = []
        async with httpx.AsyncClient(timeout=15) as client:
            for i in range(0, len(messages), 100):        # Expo accepts up to 100 per request
                chunk = messages[i:i + 100]
                try:
                    r = await client.post(EXPO_PUSH_URL, json=chunk, headers=headers)
                    tickets.extend(r.json().get("data", []))
                except Exception:  # noqa: BLE001 - a failed push must never break the API
                    log.exception("expo push failed")
                    tickets.extend({"status": "error", "message": "request failed"} for _ in chunk)
        return tickets


@dataclass
class RecordingSender:
    """Test double: remembers messages instead of sending them."""
    sent: list[dict] = field(default_factory=list)

    async def send(self, messages: list[dict]) -> list[dict]:
        self.sent.extend(messages)
        return [{"status": "ok", "id": f"t{i}"} for i, _ in enumerate(messages)]


def fmt_time(seconds: float) -> str:
    m, s = divmod(seconds, 60)
    return f"{int(m)}:{s:04.1f}" if m else f"{s:.1f} s"


class Notifier:
    def __init__(self, db, sender: PushSender, throttle=None):
        from ..live.backends import MemoryLive
        self.db = db
        self.sender = sender
        self.throttle = throttle or MemoryLive()   # shared through Redis when several workers run

    async def _tokens_for(self, user_ids: list[str]) -> list[dict]:
        if not user_ids:
            return []
        return [d async for d in self.db.push_tokens.find({"user_id": {"$in": user_ids}})]

    async def _deliver(self, user_ids: list[str], title: str, body: str, data: dict) -> int:
        tokens = await self._tokens_for(user_ids)
        if not tokens:
            return 0
        messages = [
            {"to": t["token"], "title": title, "body": body, "data": data, "sound": "default", "channelId": "default"}
            for t in tokens
        ]
        tickets = await self.sender.send(messages)
        for t, ticket in zip(tokens, tickets):
            if ticket.get("status") == "error" and (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                await self.db.push_tokens.delete_one({"token": t["token"]})   # app uninstalled
        return len(messages)

    async def _opted_in(self, pref: str, exclude: str) -> list[str]:
        ids = []
        async for u in self.db.users.find({}, {"notify": 1}):
            uid = str(u["_id"])
            if uid != exclude and {**DEFAULT_PREFS, **u.get("notify", {})}.get(pref, False):
                ids.append(uid)
        return ids

    async def run_started(self, runner_id: str, runner_name: str, run_id: str) -> int:
        if not await self.throttle.allow_once(f"runner:{runner_id}", RUNNER_GAP_S):
            return 0
        recipients = [
            uid for uid in await self._opted_in("ground_activity", exclude=runner_id)
            if await self.throttle.allow_once(f"to:{uid}", RECIPIENT_GAP_S)
        ]
        return await self._deliver(
            recipients,
            f"{runner_name} is running at the ground",
            "Come and join in, or open Ovalo at the ground to watch live.",
            {"type": "run_started", "run_id": run_id, "user_id": runner_id},
        )

    async def overtaken(self, runner_id: str, runner_name: str, metric: str, new_value: float,
                        old_best: float | None, others_best: dict[str, float]) -> int:
        """Notify people whose weekly best this run just beat (they were ahead or level before)."""
        upper = old_best if old_best is not None else float("inf")
        beaten = [uid for uid, v in others_best.items() if uid != runner_id and new_value < v <= upper]
        opted = set(await self._opted_in("competition", exclude=runner_id))
        recipients = [uid for uid in beaten if uid in opted]
        name = METRIC_NAMES.get(metric, metric)
        sent = 0
        for uid in recipients:   # personalised body: show their own time
            sent += await self._deliver(
                [uid],
                f"{runner_name} just beat your {name} time",
                f"{fmt_time(new_value)} vs your {fmt_time(others_best[uid])} this week. Take it back!",
                {"type": "overtaken", "metric": metric},
            )
        return sent
