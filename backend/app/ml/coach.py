"""AI coach: a short, specific note after every run.

facts (numbers only, computed by us) -> Gemini writes 3-4 friendly sentences.
If there is no API key, the call fails, or the reply looks wrong, a rule-based
coach writes the note from the same facts, so every run always gets one.
The LLM never sees GPS coordinates or other users' data.
"""
import json
import logging
import statistics

import httpx

from ..core.config import get_settings

log = logging.getLogger("coach")
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


def fmt(seconds: float | None) -> str:
    if seconds is None:
        return "--"
    s = int(round(seconds))
    return f"{s // 60}:{s % 60:02d}"


def build_facts(run: dict, splits: list[dict], history: list[dict], prediction: dict | None) -> dict:
    """Everything the coach may talk about, as plain numbers."""
    lap_times = [lap["time_s"] for lap in run.get("laps", [])]
    full = [s for s in splits if not s.get("partial")]
    split_times = [s["time_s"] for s in full]
    prev = [h for h in history if h.get("distance_m")]
    facts = {
        "name": run.get("name"),
        "distance_m": round(run.get("distance_m") or 0),
        "duration": fmt(run.get("duration_s")),
        "avg_pace_per_km": fmt(run.get("avg_pace_s_per_km")),
        "laps": len(lap_times),
        "lap_times": [fmt(t) for t in lap_times],
        "fastest_lap": fmt(min(lap_times)) if lap_times else None,
        "slowest_lap": fmt(max(lap_times)) if lap_times else None,
        "best_400m": fmt(run.get("best_400m_s")),
        "best_1k": fmt(run.get("best_1k_s")),
        "new_personal_bests": run.get("new_prs", []),
        "verification": (run.get("verification") or {}).get("verdict"),
        "avg_cadence_spm": (run.get("verification") or {}).get("avg_cadence_spm"),
        "runs_last_30_days": len(prev),
        "avg_distance_last_30_days_m": round(statistics.mean(h["distance_m"] for h in prev)) if prev else None,
    }
    if len(split_times) >= 4:
        half = len(split_times) // 2
        first, second = sum(split_times[:half]) / half, sum(split_times[half:]) / (len(split_times) - half)
        facts["second_half_vs_first_pct"] = round((second - first) / first * 100, 1)   # + = slowed down
        facts["split_variation_pct"] = round(statistics.pstdev(split_times) / statistics.mean(split_times) * 100, 1)
    if prediction and prediction.get("predictions"):
        p5 = next((p for p in prediction["predictions"] if p["distance_m"] == 5000), None)
        if p5:
            facts["predicted_5k"] = fmt(p5["time_s"])
    return facts


def rule_based(f: dict) -> str:
    """Deterministic coach note from the facts (fallback and offline mode)."""
    parts = []
    km = f["distance_m"] / 1000
    head = f"{km:.2f} km in {f['duration']} ({f['avg_pace_per_km']} /km)."
    if f["new_personal_bests"]:
        names = {"best_400m_s": "400 m", "best_1k_s": "1 km", "best_5k_s": "5 km"}
        head += f" New personal best: {', '.join(names.get(p, p) for p in f['new_personal_bests'])}!"
    parts.append(head)

    drift = f.get("second_half_vs_first_pct")
    if drift is not None:
        if drift > 4:
            parts.append(f"You slowed by {drift}% in the second half, so start about 5 s per lap slower next time and finish strong.")
        elif drift < -2:
            parts.append(f"Negative split: your second half was {abs(drift)}% faster. That's great pacing.")
        else:
            parts.append("Very even pacing from start to finish.")
    if f.get("laps", 0) >= 2 and f.get("fastest_lap"):
        parts.append(f"Laps ranged from {f['fastest_lap']} to {f['slowest_lap']}.")

    cad = f.get("avg_cadence_spm")
    if cad:
        if cad < 155:
            parts.append(f"Your cadence was {cad} steps/min. Aim for 165-175 with shorter, quicker steps to run easier.")
        else:
            parts.append(f"Cadence {cad} steps/min looks good.")

    tip = None
    if f["runs_last_30_days"] <= 2:
        tip = "Tip: aim for 3 runs a week. Consistency beats one big run."
    elif f.get("avg_distance_last_30_days_m") and f["distance_m"] > 1.5 * f["avg_distance_last_30_days_m"]:
        tip = "Tip: that was much longer than usual, so take an easy day next."
    elif f.get("predicted_5k"):
        tip = f"Your current 5 km prediction is {f['predicted_5k']}."
    if tip:
        parts.append(tip)
    return " ".join(parts)


PROMPT = """You are a friendly running coach for university students at a campus ground.
Write 3-4 short sentences (max 80 words) about this run for the runner, in simple English.
Mention one thing they did well and give exactly one specific, safe tip for next time.
Use ONLY the numbers in the data, do not invent any. No medical advice, no emojis, no headings.

Run data (JSON):
{facts}"""


async def gemini(facts: dict) -> str | None:
    s = get_settings()
    if not s.gemini_api_key:
        return None
    body = {
        "contents": [{"parts": [{"text": PROMPT.format(facts=json.dumps(facts))}]}],
        "generationConfig": {"temperature": 0.6, "maxOutputTokens": 1024},   # room for "thinking" models
    }
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            r = await client.post(GEMINI_URL.format(model=s.gemini_model), params={"key": s.gemini_api_key}, json=body)
            r.raise_for_status()
            parts = r.json()["candidates"][0]["content"]["parts"]
            text = " ".join(p.get("text", "") for p in parts).strip()
    except Exception:  # noqa: BLE001 - coach is optional, never break the API
        log.exception("gemini coach failed")
        return None
    # sanity checks: short, plain text
    if not 20 <= len(text) <= 900:
        return None
    return text


async def coach_note(facts: dict, llm=gemini) -> dict:
    text = await llm(facts)
    if text:
        return {"text": text, "source": "gemini", "model": get_settings().gemini_model}
    return {"text": rule_based(facts), "source": "rules", "model": None}
