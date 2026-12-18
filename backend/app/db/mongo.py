import logging
from datetime import datetime, timezone

from ..core.config import Settings

log = logging.getLogger("ovalo.db")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def connect(settings: Settings):
    """Real MongoDB Atlas when MONGO_URI is set, otherwise an in-memory mock."""
    if settings.mongo_uri:
        from motor.motor_asyncio import AsyncIOMotorClient
        client = AsyncIOMotorClient(settings.mongo_uri, tz_aware=True)
    else:
        from mongomock_motor import AsyncMongoMockClient
        client = AsyncMongoMockClient(tz_aware=True)
    return client, client[settings.db_name]


async def ensure_indexes(db, real: bool) -> None:
    if real:
        existing = await db.list_collection_names()
        if "run_points" not in existing:
            try:
                await db.create_collection(
                    "run_points",
                    timeseries={"timeField": "ts", "metaField": "meta", "granularity": "seconds"},
                )
            except Exception:  # noqa: BLE001 - older clusters: fall back to a normal collection
                pass
    await db.users.create_index("google_sub", sparse=True)
    # unique only where set to a real string (old accounts without username/email are fine)
    for field in ("username", "email"):
        try:
            await db.users.create_index(
                field, unique=True, partialFilterExpression={field: {"$type": "string"}}, name=f"uniq_{field}"
            )
        except Exception as exc:   # e.g. duplicates left over from old test data: app still starts
            log.warning("could not create unique index on users.%s: %s", field, exc)
    await db.runs.create_index([("user_id", 1), ("started_at", -1)])
    await db.runs.create_index("status")
    await db.workouts.create_index([("created_at", -1)])
    await db.run_points.create_index([("meta.run_id", 1), ("ts", 1)])
    await db.push_tokens.create_index("token", unique=True)
    await db.run_motion.create_index([("run_id", 1), ("ts", 1)])
    await db.runs.create_index("flagged")
    await db.push_tokens.create_index("user_id")
    # social
    await db.follows.create_index([("follower_id", 1), ("followee_id", 1)], unique=True)
    await db.follows.create_index("followee_id")
    await db.blocks.create_index([("blocker_id", 1), ("blocked_id", 1)], unique=True)
    await db.blocks.create_index("blocked_id")
    await db.posts.create_index([("user_id", 1), ("_id", -1)])
    await db.posts.create_index("created_at")
    await db.posts.create_index("run_id", sparse=True)
    await db.posts.create_index("workout_id", sparse=True)
    await db.reactions.create_index([("post_id", 1), ("user_id", 1)], unique=True)
    await db.comments.create_index([("post_id", 1), ("created_at", 1)])
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.photos.create_index("post_id")
    await db.photos.create_index([("user_id", 1), ("created_at", -1)])
    await db.reports.create_index([("target_type", 1), ("target_id", 1)])
    await db.meetups.create_index("starts_at")
    await db.meetup_messages.create_index([("meetup_id", 1), ("_id", 1)])
    await db.challenges.create_index("ends_at")
    await db.email_codes.create_index([("user_id", 1), ("purpose", 1)], unique=True)
    await db.ground_history.create_index([("saved_at", -1)])
    await db.activities.create_index([("user_id", 1), ("created_at", -1)])
    await db.activities.create_index([("type", 1), ("started_at", -1)])
    await db.crash_reports.create_index([("at", -1)])
    await db.crash_reports.create_index([("who", 1), ("at", -1)])
