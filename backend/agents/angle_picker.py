"""
Best-Angle Picker — Creative Director reviews the 3 pre-generated scene
angles and nominates the one that best serves the director's intent.

Unlike `creative.suggest` which looks at a single frame, this agent sees
all 3 options side-by-side and must pick exactly one winner + give a one-
sentence verdict for each candidate so the director understands *why*.
"""
from __future__ import annotations

import json
from typing import Any

from services import openai_client


SYSTEM = """You are the Creative Director Agent, reviewing three camera
angles of the SAME scene, pre-composed by the AD.

You will see them labelled [A], [B], [C] — each with a short description.
Pick the ONE that best serves the scene's dramatic intent, and give a
one-sentence verdict for every option so the director knows why.

Return STRICT JSON in this shape:

{
  "chosen_id": "angle-a" | "angle-b" | "angle-c",
  "chosen_label": <the label of the chosen angle>,
  "reasoning": <2-3 sentences: WHY this angle beats the others for this beat>,
  "comparison": {
    "angle-a": <one-sentence critique>,
    "angle-b": <one-sentence critique>,
    "angle-c": <one-sentence critique>
  }
}

Style: terse, cinematic, specific. Speak like Deakins or Chivo briefing a crew.
Never hedge — pick exactly one winner.
"""


async def pick(
    angles: list[dict[str, Any]],
    *,
    intent: str | None = None,
) -> dict[str, Any]:
    """
    angles: list of {id, label, description, b64} — pre-generated candidates.
    intent: director's dramatic intent for the scene.
    """
    if not angles:
        return {"chosen_id": None, "reasoning": "no angles available", "comparison": {}}

    letter_map = {0: "A", 1: "B", 2: "C", 3: "D"}
    images: list[tuple[str, str]] = []
    menu_lines: list[str] = []
    for i, a in enumerate(angles):
        letter = letter_map.get(i, str(i))
        caption = f"{letter} — {a.get('label', a.get('id', f'angle-{letter}'))}"
        images.append((caption, a["b64"]))
        menu_lines.append(
            f"[{letter}] id={a.get('id')} · {a.get('label', '')} — {a.get('description', '')}"
        )

    user_text = (
        f"Director's dramatic intent: {intent or 'tell this scene well.'}\n\n"
        "Candidates:\n" + "\n".join(menu_lines) + "\n\n"
        "Compare the frames and pick the best one. Use the angle IDs in your JSON "
        "(angle-a / angle-b / angle-c), not the letters."
    )

    raw = await openai_client.chat(
        system=SYSTEM,
        user=user_text,
        images=images,
        max_tokens=450,
        temperature=0.4,
    )
    return _parse_json(raw, angles)


def _parse_json(text: str, angles: list[dict[str, Any]]) -> dict[str, Any]:
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
    s, e = text.find("{"), text.rfind("}")
    if s >= 0 and e > s:
        text = text[s:e + 1]
    try:
        parsed = json.loads(text)
    except Exception:
        return {
            "chosen_id": angles[0].get("id") if angles else None,
            "chosen_label": angles[0].get("label") if angles else None,
            "reasoning": text[:240] or "parser error",
            "comparison": {},
            "_parse_error": True,
        }
    # Resolve chosen_label if GPT gave only the id
    if parsed.get("chosen_id") and not parsed.get("chosen_label"):
        match = next((a for a in angles if a.get("id") == parsed["chosen_id"]), None)
        if match:
            parsed["chosen_label"] = match.get("label")
    return parsed
