"""
Continuity Agent — compares current frame to a reference (best take / first frame).

Uses GPT-4o vision on two frames side-by-side-ish (via two image parts).
Flags: prop position, lighting shifts, actor position drift, costume changes.
"""
from __future__ import annotations

import json
from typing import Any, Optional

from openai import AsyncOpenAI

from services import openai_client


SYSTEM = """You are the Continuity Agent for a live film shoot.

You will receive TWO images:
1. REFERENCE frame (a previous take the director committed to).
2. CURRENT frame.

Identify continuity issues between the two. Return STRICT JSON:

{
  "severity": "none" | "minor" | "major",
  "issues": [
    {
      "type": "prop" | "lighting" | "actor_position" | "costume" | "makeup" | "background" | "camera_angle",
      "detail": <short sentence>,
      "confidence": <0-1>
    }
  ],
  "summary": <one sentence overview>
}

Rules:
- If no meaningful change, severity="none" and issues=[].
- Only flag differences visible to a human supervisor.
- Ignore natural motion (e.g. an actor mid-gesture).
"""


async def check(current_b64: str, reference_b64: Optional[str]) -> dict[str, Any]:
    c = openai_client.client()
    if c is None:
        return {"severity": "none", "issues": [], "summary": "[openai offline]"}
    if reference_b64 is None:
        return {"severity": "none", "issues": [], "summary": "No reference frame set yet."}

    resp = await c.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": SYSTEM},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "REFERENCE frame:"},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{reference_b64}"}},
                    {"type": "text", "text": "CURRENT frame:"},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{current_b64}"}},
                ],
            },
        ],
        max_tokens=500,
        temperature=0.2,
    )
    return _parse_json(resp.choices[0].message.content or "")


def _parse_json(text: str) -> dict[str, Any]:
    text = text.strip()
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
        return {"severity": "none", "issues": [], "summary": text[:200]}
