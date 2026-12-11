import pytest
from fastapi.testclient import TestClient

from app.geo.ground import Ground, GroundConfig
from app.main import app
from app.ml.coach import build_facts, coach_note, rule_based
from app.ml.predictor import Effort, best_efforts, fit_exponent, fitness_trend, predict, riegel, vdot
from tests.sim import simulate_run

GROUND = Ground(GroundConfig())


# ------------------------------------------------------------------ predictor
def test_best_efforts_from_series():
    series = [(float(t), 4.0 * t) for t in range(0, 1301)]          # steady 4 m/s for 5.2 km
    be = best_efforts(series)
    assert be["400"] == pytest.approx(100, abs=0.2)
    assert be["1000"] == pytest.approx(250, abs=0.2)
    assert be["5000"] == pytest.approx(1250, abs=0.5)
    assert "10000" not in be


def test_fit_recovers_personal_exponent():
    b_true = 1.11                                                     # a runner who fades more than average
    efforts = [Effort(d, 70 * (d / 400) ** b_true, age_days=5) for d in (400, 1000, 3000, 5000)]
    b, resid, method = fit_exponent(efforts)
    assert method == "personal"
    assert b == pytest.approx(b_true, abs=0.005)
    assert resid < 0.01
    p = {x["distance_m"]: x for x in predict(efforts)["predictions"]}
    assert p[10000]["time_s"] == pytest.approx(70 * 25 ** b_true, rel=0.01)
    assert p[10000]["low_s"] < p[10000]["time_s"] < p[10000]["high_s"]
    assert p[1600]["confidence"] == "high"


def test_single_distance_falls_back_to_riegel():
    out = predict([Effort(1000, 240, age_days=1)])
    assert out["method"] == "riegel" and out["exponent"] == 1.06
    p5 = next(p for p in out["predictions"] if p["distance_m"] == 5000)
    assert p5["time_s"] == pytest.approx(riegel(240, 1000, 5000), abs=0.1)
    assert p5["confidence"] in ("medium", "low")


def test_recent_efforts_weigh_more():
    old = [Effort(400, 70, 120), Effort(5000, 70 * 12.5 ** 1.18, 120)]   # months ago: faded a lot
    new = [Effort(400, 72, 1), Effort(5000, 72 * 12.5 ** 1.05, 1)]       # now: much better endurance
    b, _, _ = fit_exponent(old + new)
    assert b < 1.10


def test_vdot_matches_daniels_tables():
    assert vdot(5000, 20 * 60) == pytest.approx(49.8, abs=0.6)       # 5K in 20:00 is about VDOT 50
    assert vdot(10000, 50 * 60) == pytest.approx(39.9, abs=0.8)      # 10K in 50:00 is about VDOT 40


def test_fitness_trend():
    assert fitness_trend([(3, 40.0), (2, 41.0), (1, 41.8), (0, 42.9)])["direction"] == "improving"
    assert fitness_trend([(1, 40.0)])["direction"] == "not_enough_data"


# ------------------------------------------------------------------ coach
def facts_for(drift_split_times, cadence=None, prs=None):
    run = {"name": "Ricky", "distance_m": 2000, "duration_s": 600, "avg_pace_s_per_km": 300,
           "laps": [{"n": 1, "track_id": "track400", "time_s": 118}, {"n": 2, "track_id": "track400", "time_s": 126}],
           "best_400m_s": 118, "new_prs": prs or [],
           "verification": {"verdict": "verified", "avg_cadence_spm": cadence}}
    splits = [{"n": i + 1, "time_s": t} for i, t in enumerate(drift_split_times)]
    return build_facts(run, splits, history=[{"distance_m": 1500}] * 5, prediction=None)


def test_rule_based_coach_spots_fading_and_low_cadence():
    f = facts_for([55, 56, 56, 57, 62, 63, 64, 66], cadence=148)
    assert f["second_half_vs_first_pct"] > 4
    text = rule_based(f)
    assert "slowed" in text and "148 steps/min" in text and "2.00 km" in text


def test_rule_based_coach_praises_negative_split_and_pb():
    text = rule_based(facts_for([60, 60, 59, 58, 57, 56, 55, 54], cadence=170, prs=["best_400m_s"]))
    assert "Negative split" in text and "New personal best: 400 m" in text


def test_coach_uses_llm_then_falls_back():
    import asyncio

    async def good_llm(facts):
        return "Strong, even run today. Next time try a 200 m surge on the last lap."

    async def broken_llm(facts):
        return None

    f = facts_for([60] * 8)
    assert asyncio.run(coach_note(f, llm=good_llm))["source"] == "gemini"
    fallback = asyncio.run(coach_note(f, llm=broken_llm))
    assert fallback["source"] == "rules" and "Very even pacing" in fallback["text"]


# ------------------------------------------------------------------ API
@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def login(client, name):
    data = client.post("/auth/dev", json={"name": name}).json()
    return {"Authorization": f"Bearer {data['token']}"}


def do_run(client, h, speed, laps, seed):
    run_id = client.post("/runs/start", headers=h).json()["id"]
    pings = simulate_run(GROUND, GROUND.tracks["track400"], speed_ms=speed, laps=laps, seed=seed)
    for i in range(0, len(pings), 60):
        client.post(f"/runs/{run_id}/points", headers=h, json={
            "points": [{"lat": p.lat, "lng": p.lng, "accuracy": p.accuracy, "ts": p.ts} for p in pings[i:i + 60]]})
    client.post(f"/runs/{run_id}/end", headers=h)
    return run_id


def test_insights_and_coach_endpoints(client):
    seen = []

    async def fake_llm(facts):
        seen.append(facts)
        return "Nice steady 1 km effort. Keep your arms relaxed on the bends next time."

    client.app.state.coach_llm = fake_llm
    h = login(client, "Insight")
    do_run(client, h, speed=5.0, laps=1.05, seed=1)        # fast short run
    run_id = do_run(client, h, speed=4.0, laps=8.1, seed=2)  # 3.2 km steady

    coach = client.get(f"/runs/{run_id}/coach", headers=h).json()      # written in the background at /end
    assert coach["source"] == "gemini" and "steady" in coach["text"]
    assert seen[-1]["distance_m"] == pytest.approx(3240, rel=0.03)
    assert "lat" not in str(seen[-1])                                   # no GPS sent to the LLM

    data = client.get("/me/insights", headers=h).json()
    pred = {p["distance_m"]: p for p in data["prediction"]["predictions"]}
    assert data["prediction"]["method"] == "personal"
    assert pred[400]["time_s"] == pytest.approx(80, abs=5)               # from the 5 m/s lap
    assert pred[3000]["time_s"] == pytest.approx(750, rel=0.05)          # from the 4 m/s run
    assert pred[10000]["time_s"] > pred[5000]["time_s"] * 2
    assert data["fitness"]["current_vdot"] is not None
    assert data["totals"]["runs_month"] == 2


def test_camera_form_scores(client):
    h = login(client, "Form")
    ok = client.post("/workouts", json={"type": "squats", "reps": 3, "source": "camera",
                                        "form_score": 84, "rep_scores": [80, 86, 86]}, headers=h)
    assert ok.status_code == 200
    bad = client.post("/workouts", json={"type": "squats", "reps": 3, "source": "camera", "rep_scores": [80]}, headers=h)
    assert bad.status_code == 422
    manual = client.post("/workouts", json={"type": "squats", "reps": 3, "form_score": 90}, headers=h)
    assert manual.status_code == 422
    form = client.get("/me/insights", headers=h).json()["form"]
    assert form == [{"type": "squats", "sessions": 1, "reps": 3, "avg_form": 84, "last_form": 84}]
