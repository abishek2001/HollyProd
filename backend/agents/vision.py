"""
Vision Agent — analyzes frames for composition, lighting, focus, subject detection.

Uses Gemini 2.0 Flash as the primary VLM (fast + cheap). Optional local YOLO/MediaPipe
enrichment is added when available, via `cv.detectors`.
"""
from __future__ import annotations

import json
from typing import Any

from services import gemini_client, openai_client
from cv import detectors


VISION_PROMPT = """You are the Vision Agent for a live film shoot analysis system.
Analyze this single frame and return STRICT JSON (no markdown, no commentary) with:

{
  "composition": {
    "rule_of_thirds": <0-1 float how well aligned>,
    "headroom_ok": <bool>,
    "leading_lines": <short string or null>,
    "symmetry": <0-1 float>,
    "subject_position": "left" | "center" | "right" | "unknown"
  },
  "lighting": {
    "quality": "flat" | "soft" | "hard" | "mixed",
    "direction": "front" | "side" | "back" | "top" | "unknown",
    "exposure": "under" | "ok" | "over",
    "color_temp": "warm" | "neutral" | "cool"
  },
  "focus": {
    "subject_in_focus": <bool>,
    "depth_of_field": "shallow" | "medium" | "deep",
    "focus_hint": <string>
  },
  "subjects": [
    {"kind": "person" | "object", "label": <string>, "prominence": <0-1 float>}
  ],
  "summary": <one sentence cinematic observation>
}
"""


async def analyze(image_b64: str, context: str | None = None) -> dict[str, Any]:
    prompt = VISION_PROMPT
    if context:
        prompt = f"Director context: {context}\n\n{prompt}"

    raw = await gemini_client.vision_analyze(image_b64, prompt)
    data = _parse_json(raw)

    local = detectors.analyze(image_b64) if detectors.available() else {}
    if local:
        data.setdefault("local_cv", local)

    return data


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
        return {"summary": text[:400], "_parse_error": True}
