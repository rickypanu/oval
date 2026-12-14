"""Uptime monitors use HEAD; crash reports from phones."""
from fastapi.testclient import TestClient

from app.main import app

ADMIN = {"X-Admin-Key": "change-me-admin"}


def test_health_answers_head_and_get():
    with TestClient(app) as c:
        assert c.head("/health").status_code == 200          # was 405: the uptime monitor's incident
        assert c.get("/health").json() == {"ok": True}


def test_crash_reports_are_stored_capped_and_admin_only():
    with TestClient(app) as c:
        tok = c.post("/auth/dev", json={"name": "Crashy"}).json()["token"]
        body = {"stage": "3d-renderer-gone", "message": "WebView renderer crashed", "detail": "step=first-frame; gl=Mali-G57",
                "device": {"brand": "Xiaomi", "model": "Redmi Note 12", "os": "android", "os_version": "14", "api_level": 34,
                           "install_id": "abc"}, "app_version": "1.2.0"}
        r = c.post("/diag/crash", json=body, headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 200 and r.json()["stored"] is True
        assert c.post("/diag/crash", json={**body, "stage": "boot"}).json()["stored"] is True   # no login needed
        assert c.post("/diag/crash", json={**body, "stage": "BAD STAGE"}).status_code == 422
        assert c.get("/diag/crashes").status_code == 422
        assert c.get("/diag/crashes", headers={"X-Admin-Key": "nope"}).status_code == 403
        out = c.get("/diag/crashes", headers=ADMIN).json()
        assert out["by_phone"][0] == ["Xiaomi Redmi Note 12", 2]
        assert out["items"][0]["stage"] == "boot" and out["items"][1]["user_id"]
        for _ in range(40):                                  # a crash loop can't flood the database
            c.post("/diag/crash", json=body)
        assert len(c.get("/diag/crashes", headers=ADMIN).json()["items"]) == 30
