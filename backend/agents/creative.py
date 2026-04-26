"""
Creative Director Agent — suggests cinematic improvements.

Uses GPT-4o with vision. Returns grounded, short, actionable suggestions like a
seasoned DP would.
"""
from __future__ import annotations

import json
from typing import Any

from services import openai_client


SYSTEM = """You are the Creative Director Agent, powered by decades of cinematography instinct.
Style: terse, vivid, specific. Speak like Roger Deakins briefing a DP.

Given a frame from a live shoot and optional director intent, return STRICT JSON:

{
  "verdict": "strong" | "workable" | "weak",
  "suggestions": [
    {
      "category": "framing" | "angle" | "lens" | "lighting" | "movement" | "composition" | "actor_direction",
      "action": <one imperative sentence>,
      "why": <one short sentence>
    }
  ],
  "alternatives": [<short descriptions of 1-2 alternative shot types>],
  "one_liner": <one sentence the director can act on right now>
}

Rules:
- Max 3 suggestions. Best ones first.
- Never vague ("make it better"); always concrete ("tighten to a medium close-up at f/2, eye level").
- If intent is unclear, infer one from the frame.
"""


async def suggest(image_b64: str, intent: str | None = None) -> dict[str, Any]:
    user = f"Director's intent: {intent}\n\nAnalyze this frame." if intent else "Analyze this frame."
    raw = await openai_client.chat(
        system=SYSTEM,
        user=user,
        image_b64=image_b64,
        max_tokens=500,
        temperature=0.7,
    )
    return _parse_json(raw)


def _parse_json(text: str) -> dict[str, Any]:
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        text = text[start:end + 1]
    try:
        return json.loads(text)
    except Exception:
        return {"verdict": "workable", "one_liner": text[:200], "suggestions": [], "_parse_error": True}
