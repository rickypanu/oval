import os

# Never call Expo's push service from tests (a RecordingSender is used instead).
os.environ.setdefault("PUSH_ENABLED", "false")
os.environ.setdefault("GOOGLE_CLIENT_IDS", "test-web-client.apps.googleusercontent.com")
