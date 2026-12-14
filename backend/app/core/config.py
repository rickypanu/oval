from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    mongo_uri: str = ""                 # empty -> in-memory mock DB (local dev / tests)
    db_name: str = "ovalo"
    jwt_secret: str = "dev-only-secret-change-me-in-production-0001"
    jwt_days: int = 30
    dev_auth: bool = True               # name-only test login for laptop testing; set DEV_AUTH=false on Render
    google_client_ids: str = ""         # comma-separated OAuth client IDs (Android + web)
    admin_key: str = "change-me-admin"  # protects ground calibration
    broadcast_hz: float = 1.0
    viewer_location_valid_s: int = 90   # how long a viewer's "I'm at the ground" check lasts
    runner_timeout_s: int = 30          # drop runners from the live view after this much silence
    gemini_api_key: str = ""            # AI coach notes (empty = rule-based coach)
    gemini_model: str = "gemini-3.5-flash"   # any model from GET /v1beta/models that supports generateContent
    expo_access_token: str = ""         # optional: only if "enhanced push security" is on in Expo
    push_enabled: bool = True
    redis_url: str = ""                 # set (e.g. Upstash rediss://...) to run several workers
    # Satellite ground texture: any XYZ tile URL you're allowed to use, e.g. a MapTiler/Mapbox satellite
    # template with your key. Empty = plain grass in the app.
    # Ground used until an admin saves one: "pu" = the PU ground traced in Google Earth (app/geo/data/pu_ground.kmz),
    # "standard" = a plain 400 m stadium at the PU coordinates (used by the tests)
    default_ground: str = "pu"
    # email (forgot password, verification): Brevo, free 300/day. Empty key -> emails are printed in the server log
    brevo_api_key: str = ""
    mail_from: str = ""                  # a sender address you verified in Brevo
    mail_from_name: str = "Ovalo"
    satellite_tile_url: str = ""
    satellite_attribution: str = ""
    satellite_zoom: int = 18            # 18 = about 0.5 m per pixel


@lru_cache
def get_settings() -> Settings:
    return Settings()
