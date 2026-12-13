"""Instagram-style accounts: sign up with username + password, log in with username or email, Google too."""
import secrets

import pytest
from fastapi.testclient import TestClient

from app.core.passwords import LoginThrottle, hash_password, verify_password
from app.main import app


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def uname(prefix="runner"):
    return f"{prefix}_{secrets.token_hex(3)}"


def signup(client, username, password="track400m!", email=None, name="Ricky Panu"):
    body = {"username": username, "name": name, "password": password}
    if email:
        body["email"] = email
    return client.post("/auth/signup", json=body)


def test_password_hashing():
    h = hash_password("track400m!")
    assert h.startswith("scrypt$") and "track400m!" not in h
    assert verify_password("track400m!", h)
    assert not verify_password("track400m?", h)
    assert not verify_password("anything", None)
    assert not verify_password("anything", "garbage")
    assert hash_password("same") != hash_password("same")          # random salt every time


def test_signup_then_login_with_username_and_email(client):
    u = uname()
    r = signup(client, u.upper(), email="Ricky.Panu@Example.com")      # stored lowercase
    assert r.status_code == 201, r.text
    data = r.json()
    assert data["user"]["username"] == u and data["user"]["has_password"] is True
    assert data["user"]["email"] == "ricky.panu@example.com"
    assert "password_hash" not in data["user"]

    for login in (u, f"@{u}", u.upper(), "ricky.panu@example.com", "RICKY.PANU@example.com"):
        r = client.post("/auth/login", json={"login": login, "password": "track400m!"})
        assert r.status_code == 200, (login, r.text)
        assert r.json()["user"]["id"] == data["user"]["id"]

    me = client.get("/me", headers={"Authorization": f"Bearer {r.json()['token']}"}).json()
    assert me["username"] == u


def test_wrong_password_and_unknown_user_look_the_same(client):
    u = uname()
    signup(client, u)
    a = client.post("/auth/login", json={"login": u, "password": "wrong-pass"})
    b = client.post("/auth/login", json={"login": uname("nobody"), "password": "wrong-pass"})
    assert a.status_code == b.status_code == 401
    assert a.json()["detail"] == b.json()["detail"] == "Wrong username or password."


def test_username_rules_and_duplicates(client):
    u = uname()
    assert signup(client, u).status_code == 201
    dup = signup(client, u)
    assert dup.status_code == 409 and "taken" in dup.json()["detail"]
    for bad in ("ab", ".ricky", "ricky.", "ri..cky", "ricky panu", "ricky-panu", "12345", "admin", "a" * 31):
        assert signup(client, bad).status_code == 422, bad

    chk = client.get("/auth/username-available", params={"username": u}).json()
    assert chk == {"available": False, "reason": "This username is taken."}
    assert client.get("/auth/username-available", params={"username": uname("free")}).json()["available"] is True
    assert client.get("/auth/username-available", params={"username": "Bad Name"}).json()["available"] is False


def test_password_rules_and_duplicate_email(client):
    assert signup(client, uname(), password="short").status_code == 422
    assert signup(client, uname(), password="password").status_code == 422
    u = uname()
    assert signup(client, u, password=u).status_code == 422                  # same as username
    assert signup(client, uname(), email="not-an-email").status_code == 422
    email = f"{uname()}@example.com"
    assert signup(client, uname(), email=email).status_code == 201
    again = signup(client, uname(), email=email.upper())
    assert again.status_code == 409 and "email" in again.json()["detail"]


def test_too_many_wrong_passwords_are_blocked(client):
    u = uname()
    signup(client, u)
    for _ in range(8):
        assert client.post("/auth/login", json={"login": u, "password": "guess-guess"}).status_code == 401
    blocked = client.post("/auth/login", json={"login": u, "password": "track400m!"})   # even the right one
    assert blocked.status_code == 429 and "Too many attempts" in blocked.json()["detail"]


def test_throttle_window_and_reset():
    t = LoginThrottle(limit=3, window_s=60)
    for _ in range(3):
        t.failed("x")
    assert t.blocked_for("x") > 0 and t.blocked_for("y") == 0
    t.succeeded("x")
    assert t.blocked_for("x") == 0


def test_change_password_and_profile(client):
    u = uname()
    tok = signup(client, u).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    assert client.post("/me/password", json={"current_password": "nope-nope", "new_password": "newpass123"},
                       headers=h).status_code == 401
    assert client.post("/me/password", json={"current_password": "track400m!", "new_password": "newpass123"},
                       headers=h).status_code == 200
    assert client.post("/auth/login", json={"login": u, "password": "track400m!"}).status_code == 401
    assert client.post("/auth/login", json={"login": u, "password": "newpass123"}).status_code == 200

    other = uname()
    signup(client, other)
    assert client.patch("/me", json={"username": other}, headers=h).status_code == 409
    new = uname("fast")
    me = client.patch("/me", json={"username": new.upper(), "name": "  Ricky   P "}, headers=h).json()
    assert me["username"] == new and me["name"] == "Ricky P"
    assert client.post("/auth/login", json={"login": new, "password": "newpass123"}).status_code == 200


def test_google_account_gets_username_and_can_add_password(client, monkeypatch):
    from google.oauth2 import id_token

    sub = secrets.token_hex(4)
    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda token, req: {
        "sub": sub, "aud": "test-web-client.apps.googleusercontent.com",
        "name": "Ricky Panu", "email": "Ricky.Panu@gmail.com"})
    first = client.post("/auth/google", json={"id_token": "x"}).json()
    user = first["user"]
    assert user["username"].startswith("ricky.panu") and user["has_password"] is False
    assert user["email"] is None              # a Google email is never used as a password-login email

    h = {"Authorization": f"Bearer {first['token']}"}
    assert client.post("/me/password", json={"new_password": "googlepass1"}, headers=h).status_code == 200
    r = client.post("/auth/login", json={"login": user["username"], "password": "googlepass1"})
    assert r.status_code == 200 and r.json()["user"]["id"] == user["id"]


def test_google_never_takes_over_a_password_account_with_the_same_email(client, monkeypatch):
    from google.oauth2 import id_token

    email = f"{uname()}@gmail.com"
    owner = signup(client, uname(), email=email).json()["user"]
    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda token, req: {
        "sub": secrets.token_hex(4), "aud": "test-web-client.apps.googleusercontent.com",
        "name": "Someone", "email": email})
    g = client.post("/auth/google", json={"id_token": "x"}).json()["user"]
    assert g["id"] != owner["id"]
