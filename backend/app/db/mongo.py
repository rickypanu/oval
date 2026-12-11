from datetime import datetime, timezone

from ..core.config import Settings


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
    await db.runs.create_index([("user_id", 1), ("started_at", -1)])
    await db.runs.create_index("status")
    await db.workouts.create_index([("created_at", -1)])
    await db.run_points.create_index([("meta.run_id", 1), ("ts", 1)])
    await db.push_tokens.create_index("token", unique=True)
    await db.run_motion.create_index([("run_id", 1), ("ts", 1)])
    await db.runs.create_index("flagged")
    await db.push_tokens.create_index("user_id")
