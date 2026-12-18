from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import asyncio

from .api import account_email, activities, auth, challenges, diag, ground, ground_edit, insights, live, meetups, places, posts, runs, social, workouts
from .ml.coach import gemini
from .live.backends import MemoryLive, RedisLive
from .core.config import get_settings
from .db.mongo import connect, ensure_indexes
from .live.hub import LiveHub
from .services.mail import make_mailer
from .services.push import ExpoPushSender, Notifier, RecordingSender


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    client, db = connect(settings)
    await ensure_indexes(db, real=bool(settings.mongo_uri))
    app.state.db = db
    app.state.ground = await ground.load_ground(db)

    redis = None
    if settings.redis_url:   # several workers/servers: share live state through Redis
        from redis.asyncio import from_url
        redis = from_url(settings.redis_url)
        backend = RedisLive(redis)
    else:
        backend = MemoryLive()

    async def reload_ground():
        app.state.ground = await ground.load_ground(db)
        return app.state.ground

    app.state.hub = LiveHub(app.state.ground, settings, backend, reload_ground)
    app.state.hub.start_loop()
    sender = ExpoPushSender() if settings.push_enabled else RecordingSender()
    app.state.notifier = Notifier(db, sender, backend)
    app.state.coach_llm = gemini          # swappable in tests
    app.state.mailer = make_mailer()      # Brevo, or the server log when no key is set
    reminders = asyncio.create_task(meetups.reminder_loop(app))
    yield
    reminders.cancel()
    await app.state.hub.stop_loop()
    if redis is not None:
        await redis.aclose()
    client.close()


app = FastAPI(title="Ovalo API", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

app.include_router(auth.router)
app.include_router(auth.me_router)
app.include_router(ground.router)
app.include_router(ground_edit.router)
app.include_router(diag.router)
app.include_router(activities.router)
app.include_router(places.router)
app.include_router(runs.router)
app.include_router(runs.admin_router)
app.include_router(workouts.router)
app.include_router(workouts.leaderboard_router)
app.include_router(live.router)
app.include_router(insights.router)
app.include_router(social.router)
app.include_router(social.admin_router)
app.include_router(posts.router)
app.include_router(meetups.router)
app.include_router(challenges.router)
app.include_router(account_email.router)


@app.api_route("/health", methods=["GET", "HEAD"])
async def health():
    """Ping this every 10 min (cron-job.org) so Render's free instance never sleeps."""
    return {"ok": True}
