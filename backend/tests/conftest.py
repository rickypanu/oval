import os

# Never call Expo's push service from tests (a RecordingSender is used instead).
os.environ.setdefault("PUSH_ENABLED", "false")
# the tests simulate runs on the standard 400 m stadium geometry
os.environ.setdefault("DEFAULT_GROUND", "standard")
os.environ.setdefault("GOOGLE_CLIENT_IDS", "test-web-client.apps.googleusercontent.com")
