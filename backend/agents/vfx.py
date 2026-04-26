"""
VFX & Post Agent — identifies edit-ready shots, flags opportunities for post work.
"""
from __future__ import annotations

import json
from typing import Any

from services import grok_client, openai_client


SYSTEM = """You are the VFX & Post Agent for a live film shoot.

Given a frame, identify post-production opportunities and needs. Return STRICT JSON:

{
  "color_grade": {
    "needs_work": <bool>,
    "direction": <short string, e.g. "cool teal+orange, lift shadows">
  },
  "stabilization": { "needed": <bool>, "reason": <string> },
  "green_screen": {
    "clean_separation": <bool>,
    "score": <0-1 float>,
    "notes": <string or null>
  },
  "tracking_points": [<short description of stable features for motion tracking>],
  "masking_areas": [<what you'd cleanly rotoscope — e.g. "subject silhouette, clear edge vs background">],
  "compositing_hints": [<short strings: suggested replacements / additions>],
  "one_liner": <one sentence summary for the editor>
}

Rules:
- Only flag things genuinely useful for post. Don't invent problems.
- Be specific ("cool shadow on left arm, stable for tracking" not "stuff is there").
"""


async def analyze(image_b64: str) -> dict[str, Any]:
    raw = await openai_client.chat(
        system=SYSTEM,
        user="Analyze this frame for post-production opportunities.",
        image_b64=image_b64,
        max_tokens=500,
        temperature=0.3,
    )
    return _parse_json(raw)


IMAGINE_EDIT_PREFIX = (
    "Edit this live-action film plate. Keep camera angle, set geography, and lighting motivation. "
    "Integrate the director's request photorealistically (scale, contact shadows, color temperature). "
    "Director request:\n"
)

IMAGINE_GEN_PREFIX = (
    "Photoreal cinematic still, 35mm film look, motivated practical lighting, "
    "single clean camera angle, live-action feel (not illustration). "
    "Director request:\n"
)


async def imagine(jpeg_b64: str | None, director_question: str) -> dict[str, Any]:
    """
    Grok Imagine previs:
      - edit-on-plate when a frame is available (image-to-image).
      - pure generation fallback when there's no frame yet (text-to-image).
    """
    q = (director_question or "").strip()
    if not q:
        return {"error": "empty director prompt"}

    if jpeg_b64:
        out = await grok_client.imagine_edit_plate(jpeg_b64, f"{IMAGINE_EDIT_PREFIX}{q}")
        mode = "edit"
    else:
        out = await grok_client.imagine_generate(f"{IMAGINE_GEN_PREFIX}{q}")
        mode = "generate"

    if out.get("error"):
        return {"error": out["error"], "mode": mode}
    return {
        "preview_data_url": out.get("preview_data_url"),
        "mime_type": out.get("mime_type"),
        "mode": mode,
        "kind": "vfx_previs",
    }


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
        return {"one_liner": text[:200], "_parse_error": True}
