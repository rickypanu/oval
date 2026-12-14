"""Social layer: follow, posts (run / workout / text), photos, reactions, comments + replies + mentions,
notifications, block, report, stories with LIVE rings, meetups (+ reminders, chat), challenges, Brevo email."""
import base64
import re
import secrets
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.api.meetups import send_reminders
from app.geo.ground import Ground, GroundConfig
from app.main import app
from tests.sim import simulate_run

GROUND = Ground(GroundConfig())
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200          # starts like a JPEG: enough for the type check


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def signup(client, name="Ricky", email=None):
    uname = f"{name.lower()}_{secrets.token_hex(3)}"
    body = {"username": uname, "name": name, "password": "track400m!"}
    if email:
        body["email"] = email
    r = client.post("/auth/signup", json=body)
    assert r.status_code == 201, r.text
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["id"], uname


def run(client, h, laps=1.5, cadence=170, speed=4.0, finish=True, seed=1):
    run_id = client.post("/runs/start", headers=h).json()["id"]
    pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=speed, laps=laps, seed=seed)
    for i in range(0, len(pings), 3):
        batch = pings[i:i + 3]
        body = {"points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts * 1000} for p in batch]}
        if cadence:
            body["motion"] = [{"ts": batch[-1].ts * 1000, "steps": int((batch[-1].ts - pings[0].ts) * cadence / 60)}]
        client.post(f"/runs/{run_id}/points", json=body, headers=h)
    if finish:
        client.post(f"/runs/{run_id}/end", headers=h)
    return run_id


def notes(client, h):
    return client.get("/notifications", headers=h).json()["items"]


# ------------------------------------------------------------------ follow + feed + auto-post after a run
def test_run_auto_post_with_verified_badge_shows_in_followers_feed(client):
    ha, a_id, _ = signup(client, "Aman")
    hb, b_id, _ = signup(client, "Simran")
    assert client.post(f"/users/{a_id}/follow", headers=hb).json() == {"following": True}
    assert any(n["type"] == "follow" for n in notes(client, ha))

    run_id = run(client, ha, laps=2.05)
    draft = client.get(f"/runs/{run_id}/post-draft", headers=ha).json()
    assert draft["verified"] is True and draft["already_posted"] is None
    assert draft["caption"].startswith("2 laps on the ")
    snap = draft["snapshot"]
    assert snap["laps"] == 2 and len(snap["path"]) > 20 and snap["best_lap_s"] == pytest.approx(100, abs=5)
    assert client.get(f"/runs/{run_id}/post-draft", headers=hb).status_code == 404      # not your run

    post = client.post("/posts", headers=ha, json={"kind": "run", "run_id": run_id, "caption": draft["caption"] + " 🔥"}).json()
    assert post["verified"] is True and post["kind"] == "run" and post["snapshot"]["laps"] == 2
    assert client.post("/posts", headers=ha, json={"kind": "run", "run_id": run_id}).status_code == 409   # once per run

    feed = client.get("/feed", headers=hb).json()
    assert [p["id"] for p in feed["items"]] == [post["id"]]
    assert client.get("/feed?scope=everyone", headers=hb).json()["items"][0]["id"] == post["id"]
    prof = client.get(f"/users/{a_id}", headers=hb).json()
    assert prof["followers"] == 1 and prof["posts"] == 1 and prof["i_follow"] and prof["runs"] == 1

    client.delete(f"/users/{a_id}/follow", headers=hb)
    assert client.get("/feed", headers=hb).json()["items"] == []


def test_unverified_run_has_no_badge(client):
    h, _, _ = signup(client, "NoSteps")
    run_id = run(client, h, cadence=None)
    post = client.post("/posts", headers=h, json={"kind": "run", "run_id": run_id}).json()
    assert post["verified"] is False and post["snapshot"]["verdict"] == "gps_only"


def test_workout_post_from_camera_counting(client):
    h, _, _ = signup(client, "Pushup")
    w = client.post("/workouts", headers=h, json={"type": "pushups", "reps": 52, "source": "camera", "form_score": 91}).json()
    draft = client.get(f"/workouts/{w['id']}/post-draft", headers=h).json()
    assert draft["caption"] == "52 push-ups, form 91%" and draft["verified"] is True
    post = client.post("/posts", headers=h, json={"kind": "workout", "workout_id": w["id"], "caption": draft["caption"]}).json()
    assert post["snapshot"]["form_score"] == 91 and post["snapshot"]["label"] == "push-ups"
    manual = client.post("/workouts", headers=h, json={"type": "football", "duration_min": 60}).json()
    d2 = client.get(f"/workouts/{manual['id']}/post-draft", headers=h).json()
    assert d2["caption"] == "Football, 60 min" and d2["verified"] is False


def test_photos_belong_to_their_owner_and_follow_the_post(client):
    ha, _, _ = signup(client, "Photo")
    hb, _, _ = signup(client, "Other")
    pid = client.post("/photos", headers=ha, json={"data": base64.b64encode(JPEG).decode()}).json()["id"]
    assert client.post("/photos", headers=ha, json={"data": base64.b64encode(b"GIF89a" + b"0" * 200).decode()}).status_code == 422
    assert client.post("/posts", headers=hb, json={"kind": "text", "caption": "x", "photo_ids": [pid]}).status_code == 422
    post = client.post("/posts", headers=ha, json={"kind": "text", "caption": "Sunrise at the ground", "photo_ids": [pid]}).json()
    assert post["photo_ids"] == [pid]
    r = client.get(f"/photos/{pid}", headers=hb)
    assert r.status_code == 200 and r.content == JPEG and r.headers["content-type"] == "image/jpeg"
    token = hb["Authorization"].split()[1]
    assert client.get(f"/photos/{pid}?t={token}").status_code == 200
    assert client.get(f"/photos/{pid}").status_code == 401
    assert client.post("/posts", headers=ha, json={"kind": "text", "caption": "again", "photo_ids": [pid]}).status_code == 422
    client.delete(f"/posts/{post['id']}", headers=ha)
    assert client.get(f"/photos/{pid}", headers=ha).status_code == 404       # deleted with the post
    assert client.post("/posts", headers=ha, json={"kind": "text", "caption": "  "}).status_code == 422


# ------------------------------------------------------------------ reactions, comments, replies, mentions
def test_reactions_switch_and_toggle(client):
    ha, _, _ = signup(client, "Poster")
    hb, _, _ = signup(client, "Fan")
    post = client.post("/posts", headers=ha, json={"kind": "text", "caption": "5 laps done"}).json()
    r = client.post(f"/posts/{post['id']}/react", headers=hb, json={"type": "fire"}).json()
    assert r["my_reaction"] == "fire" and r["reactions"]["fire"] == 1 and r["total_reactions"] == 1
    r = client.post(f"/posts/{post['id']}/react", headers=hb, json={"type": "clap"}).json()
    assert r["reactions"]["fire"] == 0 and r["reactions"]["clap"] == 1 and r["total_reactions"] == 1
    assert sum(n["type"] == "reaction" for n in notes(client, ha)) == 1        # replaced, not stacked
    r = client.post(f"/posts/{post['id']}/react", headers=hb, json={"type": "clap"}).json()
    assert r["my_reaction"] is None and r["total_reactions"] == 0
    assert not any(n["type"] == "reaction" for n in notes(client, ha))
    assert client.post(f"/posts/{post['id']}/react", headers=hb, json={"type": "angry"}).status_code == 422
    client.post(f"/posts/{post['id']}/react", headers=ha, json={"type": "like"})          # own post is fine
    who = client.get(f"/posts/{post['id']}/reactions", headers=hb).json()
    assert [w["type"] for w in who] == ["like"]


def test_comments_replies_and_mentions(client):
    ha, a_id, a_name = signup(client, "Author")
    hb, b_id, b_name = signup(client, "Bea")
    hc, c_id, c_name = signup(client, "Chirag")
    post = client.post("/posts", headers=ha, json={"kind": "text", "caption": f"Who's in tomorrow? @{b_name}"}).json()
    assert any(n["type"] == "mention" for n in notes(client, hb))

    c1 = client.post(f"/posts/{post['id']}/comments", headers=hb, json={"text": "Me! 6 am?"}).json()
    reply = client.post(f"/posts/{post['id']}/comments", headers=ha,
                        json={"text": f"Yes, bring @{c_name}", "parent_id": c1["id"]}).json()
    deeper = client.post(f"/posts/{post['id']}/comments", headers=hc, json={"text": "Count me in", "parent_id": reply["id"]}).json()
    assert reply["parent_id"] == c1["id"] and deeper["parent_id"] == c1["id"]       # one level of threads
    kinds_b = [n["type"] for n in notes(client, hb)]
    assert "reply" in kinds_b
    kinds_c = [n["type"] for n in notes(client, hc)]
    assert "mention" in kinds_c
    assert any(n["type"] == "comment" for n in notes(client, ha))

    thread = client.get(f"/posts/{post['id']}/comments", headers=hc).json()
    assert len(thread) == 1 and [r["text"] for r in thread[0]["replies"]] == [f"Yes, bring @{c_name}", "Count me in"]
    assert client.get(f"/posts/{post['id']}", headers=hc).json()["comments"] == 3
    assert client.delete(f"/comments/{c1['id']}", headers=hc).status_code == 403       # not yours, not your post
    assert client.delete(f"/comments/{c1['id']}", headers=ha).status_code == 200       # post owner can
    assert client.get(f"/posts/{post['id']}/comments", headers=ha).json() == []        # replies went with it

    page = client.get("/notifications", headers=ha).json()
    assert page["unread"] > 0
    assert client.post("/notifications/read", headers=ha).json() == {"unread": 0}


# ------------------------------------------------------------------ block + report
def test_block_hides_everything_both_ways(client):
    ha, a_id, _ = signup(client, "Blocker")
    hb, b_id, b_user = signup(client, "Troll")
    client.post(f"/users/{a_id}/follow", headers=hb)
    client.post(f"/users/{b_id}/follow", headers=ha)
    pa = client.post("/posts", headers=ha, json={"kind": "text", "caption": "mine"}).json()
    pb = client.post("/posts", headers=hb, json={"kind": "text", "caption": "theirs"}).json()

    assert client.post(f"/users/{b_id}/block", headers=ha).json() == {"blocked": True}
    assert client.get(f"/users/{a_id}", headers=hb).status_code == 404
    assert client.get(f"/posts/{pa['id']}", headers=hb).status_code == 404
    assert client.post(f"/posts/{pa['id']}/comments", headers=hb, json={"text": "hi"}).status_code == 404
    assert client.post(f"/users/{a_id}/follow", headers=hb).status_code == 404
    assert all(p["id"] != pb["id"] for p in client.get("/feed?scope=everyone", headers=ha).json()["items"])
    assert all(p["id"] != pa["id"] for p in client.get("/feed?scope=everyone", headers=hb).json()["items"])
    assert client.get(f"/users?q={b_user}", headers=ha).json() == []
    assert client.get(f"/users/{a_id}", headers=ha).json()["followers"] == 0          # follows removed
    assert [u["id"] for u in client.get("/me/blocked", headers=ha).json()] == [b_id]

    client.delete(f"/users/{b_id}/block", headers=ha)
    assert client.get(f"/users/{a_id}", headers=hb).status_code == 200


def test_three_reports_hide_a_post_until_reviewed(client):
    ha, _, _ = signup(client, "Spammer")
    post = client.post("/posts", headers=ha, json={"kind": "text", "caption": "buy stuff"}).json()
    viewers = [signup(client, f"V{i}")[0] for i in range(3)]
    for i, h in enumerate(viewers):
        r = client.post("/reports", headers=h, json={"target_type": "post", "target_id": post["id"], "reason": "spam"}).json()
        assert r["hidden"] is (i == 2)
    client.post("/reports", headers=viewers[0], json={"target_type": "post", "target_id": post["id"], "reason": "spam"})
    assert client.get(f"/posts/{post['id']}", headers=viewers[0]).status_code == 404
    assert client.get(f"/posts/{post['id']}", headers=ha).json()["hidden"] is True      # the author still sees it
    admin = {"X-Admin-Key": "change-me-admin"}
    queue = client.get("/admin/reports", headers=admin).json()
    assert queue[0]["target_id"] == post["id"] and queue[0]["count"] == 3
    client.post("/admin/reports/resolve", headers=admin, json={"target_type": "post", "target_id": post["id"], "action": "keep"})
    assert client.get(f"/posts/{post['id']}", headers=viewers[0]).status_code == 200
    assert client.post("/reports", headers=viewers[0], json={"target_type": "post", "target_id": "nope", "reason": "spam"}).status_code == 404


# ------------------------------------------------------------------ stories
def test_stories_live_ring_first_then_recent_posts(client):
    ha, a_id, _ = signup(client, "LiveRunner")
    hb, b_id, _ = signup(client, "Watcher")
    hc, c_id, _ = signup(client, "Friend")
    client.post(f"/users/{c_id}/follow", headers=hb)
    client.post("/posts", headers=hc, json={"kind": "text", "caption": "Rest day stretches"})
    run(client, ha, laps=0.3, finish=False)                     # running right now
    stories = client.get("/stories", headers=hb).json()
    assert stories[0]["live"] is True and stories[0]["user"]["id"] == a_id and stories[0]["run"]["run_id"]
    friend = next(s for s in stories if s["user"]["id"] == c_id)
    assert friend["live"] is False and len(friend["items"]) == 1
    client.post(f"/users/{a_id}/block", headers=hb)
    assert all(s["user"]["id"] != a_id for s in client.get("/stories", headers=hb).json())


# ------------------------------------------------------------------ meetups
def test_meetups_rsvp_chat_and_reminder_push(client):
    ha, a_id, _ = signup(client, "Host")
    hb, b_id, _ = signup(client, "Joiner")
    client.post(f"/users/{a_id}/follow", headers=hb)
    client.post("/me/push-token", headers=hb, json={"token": "ExponentPushToken[joiner123]"})
    when = (datetime.now(timezone.utc) + timedelta(minutes=20)).isoformat()
    m = client.post("/meetups", headers=ha, json={"title": "6 AM run, 5 laps", "starts_at": when,
                                                   "track_id": "track400", "target_laps": 5}).json()
    assert m["is_host"] and [u["id"] for u in m["going"]] == [a_id] and m["track_name"]
    assert any(n["type"] == "meetup_new" for n in notes(client, hb))

    assert client.post(f"/meetups/{m['id']}/messages", headers=hb, json={"text": "hi"}).status_code == 403
    m2 = client.post(f"/meetups/{m['id']}/rsvp", headers=hb, json={"status": "maybe"}).json()
    assert m2["my_rsvp"] == "maybe" and len(m2["maybe"]) == 1
    msg = client.post(f"/meetups/{m['id']}/messages", headers=hb, json={"text": "I'll try to make it"}).json()
    chat = client.get(f"/meetups/{m['id']}/messages", headers=ha).json()
    assert [c["text"] for c in chat] == ["I'll try to make it"]
    assert client.get(f"/meetups/{m['id']}/messages?after={msg['id']}", headers=ha).json() == []

    sender = app.state.notifier.sender
    before = len(sender.sent)
    assert client.portal.call(send_reminders, app) == 2          # host + joiner
    assert client.portal.call(send_reminders, app) == 0          # only once
    pushes = sender.sent[before:]
    assert any(p["to"] == "ExponentPushToken[joiner123]" and "starts in" in p["body"] for p in pushes)
    assert any(n["type"] == "meetup_reminder" for n in notes(client, hb))

    assert client.delete(f"/meetups/{m['id']}", headers=hb).status_code == 403
    assert client.delete(f"/meetups/{m['id']}", headers=ha).json() == {"cancelled": True}
    assert client.post(f"/meetups/{m['id']}/rsvp", headers=hb, json={"status": "going"}).status_code == 409
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    assert client.post("/meetups", headers=ha, json={"title": "Too late", "starts_at": past}).status_code == 422


# ------------------------------------------------------------------ challenges
def test_weekly_and_custom_challenges_count_only_verified_runs(client):
    ha, a_id, _ = signup(client, "Lapper")
    hb, b_id, _ = signup(client, "Speedy")
    hc, c_id, _ = signup(client, "Cheater")
    run(client, ha, laps=3.05)
    run(client, hb, laps=1.05, speed=5.0)
    run(client, hc, laps=4.05, speed=12.0)                            # impossible speed -> flagged, never counts

    weekly = client.get("/challenges/weekly", headers=ha).json()
    assert weekly["builtin"] and weekly["state"] == "live" and weekly["joined"]
    names = [r["user"]["id"] for r in weekly["standings"]]
    assert names[:2] == [a_id, b_id] and c_id not in names
    assert weekly["standings"][0]["display"] == "3 laps"

    now = datetime.now(timezone.utc)
    body = {"kind": "fastest_lap", "track_id": "track400", "starts_at": (now - timedelta(days=1)).isoformat(),
            "ends_at": (now + timedelta(days=6)).isoformat()}
    ch = client.post("/challenges", headers=ha, json=body).json()
    assert ch["title"].startswith("Fastest lap on the ") and ch["participants"] == 1
    assert [r["user"]["id"] for r in ch["standings"]] == [a_id]            # Speedy hasn't joined yet
    ch = client.post(f"/challenges/{ch['id']}/join", headers=hb).json()
    assert [r["user"]["id"] for r in ch["standings"]] == [b_id, a_id]     # 5 m/s beats 4 m/s
    lst = client.get("/challenges", headers=hb).json()
    assert lst[0]["id"] == "weekly" and any(c["id"] == ch["id"] and c["me"]["rank"] == 1 for c in lst)

    race = client.post("/challenges", headers=hb, json={**body, "kind": "first_to_distance", "target_km": 1}).json()
    client.post(f"/challenges/{race['id']}/join", headers=ha)
    race = client.get(f"/challenges/{race['id']}", headers=ha).json()
    assert race["standings"][0]["user"]["id"] == a_id and race["standings"][0]["finished"]   # 3 laps > 1 km
    assert race["standings"][1]["finished"] is False
    assert client.post("/challenges", headers=ha, json={**body, "kind": "first_to_distance"}).status_code == 422
    assert client.delete(f"/challenges/{race['id']}", headers=ha).status_code == 403
    assert client.delete("/challenges/weekly", headers=ha).status_code == 403


# ------------------------------------------------------------------ email (Brevo) : verify + forgot password
def code_from(mail: dict) -> str:
    return re.search(r"\b(\d{6})\b", mail["text"]).group(1)


def test_email_verification_and_password_reset(client):
    mailer = app.state.mailer
    email = f"ricky{secrets.token_hex(3)}@example.com"
    h, uid, uname = signup(client, "Mailer", email=email)
    assert client.get("/me", headers=h).json()["email_verified"] is False
    first = mailer.sent[-1]
    assert first["to"] == email and "verification code" in first["subject"]

    # forgot password does nothing until the email is verified (same answer either way)
    n = len(mailer.sent)
    assert client.post("/auth/forgot", json={"login": uname}).json()["ok"] is True
    assert len(mailer.sent) == n

    bad = client.post("/me/email/verify", headers=h, json={"code": "000000" if code_from(first) != "000000" else "111111"})
    assert bad.status_code == 400 and "left" in bad.json()["detail"]
    assert client.post("/me/email/verify", headers=h, json={"code": code_from(first)}).json()["verified"] is True
    assert client.get("/me", headers=h).json()["email_verified"] is True

    assert client.post("/auth/forgot", json={"login": email.upper()}).json()["ok"] is True
    reset_mail = mailer.sent[-1]
    assert reset_mail["to"] == email and "reset" in reset_mail["subject"]
    assert client.post("/auth/forgot", json={"login": "nobody_here"}).json()["ok"] is True       # no account: same answer
    code = code_from(reset_mail)
    assert client.post("/auth/reset", json={"login": uname, "code": code, "new_password": "short"}).status_code == 422
    assert client.post("/auth/reset", json={"login": uname, "code": code, "new_password": "newpass123"}).status_code == 200
    assert client.post("/auth/reset", json={"login": uname, "code": code, "new_password": "again12345"}).status_code == 400
    assert client.post("/auth/login", json={"login": uname, "password": "newpass123"}).status_code == 200
    assert client.post("/auth/login", json={"login": uname, "password": "track400m!"}).status_code == 401


def test_codes_are_rate_limited_and_tries_capped(client):
    h, uid, uname = signup(client, "Limit")
    email = f"limit{secrets.token_hex(3)}@example.com"
    assert client.post("/me/email", headers=h, json={"email": email}).json()["sent"] is True
    assert client.post("/me/email/resend", headers=h).status_code == 429          # within a minute
    for _ in range(5):
        client.post("/me/email/verify", headers=h, json={"code": "999999"})
    r = client.post("/me/email/verify", headers=h, json={"code": code_from(app.state.mailer.sent[-1])})
    assert r.status_code == 400 and "Too many" in r.json()["detail"]
    assert client.post("/me/email", headers=h, json={"email": "not-an-email"}).status_code == 422


def test_follow_push_carries_who_followed(client):
    ha, a_id, _ = signup(client, "Famous")
    hb, b_id, _ = signup(client, "Fan")
    client.post("/me/push-token", headers=ha, json={"token": "ExponentPushToken[famous1]"})
    sender = app.state.notifier.sender
    before = len(sender.sent)
    client.post(f"/users/{a_id}/follow", headers=hb)
    pushes = [p for p in sender.sent[before:] if p["to"] == "ExponentPushToken[famous1]"]
    assert len(pushes) == 1 and pushes[0]["data"]["type"] == "follow" and pushes[0]["data"]["actor_id"] == b_id
