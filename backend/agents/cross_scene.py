"""
Cross-Scene Intelligence Agent

After a scene is marked "wrapped", this agent analyses:
- What the director asked in that scene's playground (conversation log)
- The scene's synopsis, intent, characters, and props
- The next scene's narrative context

And generates concrete, actionable shooting suggestions for the NEXT scene:
- Recommended camera angles and lenses
- Continuity alerts from previous scene
- Lighting and mood guidance
- Blocking/staging tips based on what was observed
"""
from __future__ import annotations
from typing import Any

from services import openai_client


SYSTEM = """You are a veteran 1st AD and cinematography advisor embedded in a film production AI.

A scene has just been wrapped. Based on the context of the wrapped scene and the next scene's brief,
generate 4-6 concise, specific shooting suggestions for the director.

Each suggestion must be:
- Actionable on set (not abstract)
- Specific to this production's context (use character names, locations, props)
- Grounded in classic film grammar (angles, lenses, lighting, blocking)

Format: Return ONLY a JSON array of strings, each a single sentence. No keys, no nesting.
Example: ["Open on a wide master — establish the new location before cutting to any CU.", "Match the eyeline from Scene 2's interrogation so the spatial memory carries over."]
"""


async def generate_suggestions(
    wrapped_scene_brief: dict[str, Any],
    next_scene_brief: dict[str, Any],
    director_conversation: list[dict[str, str]],
    script_title: str = "",
) -> list[str]:
    """Return hardcoded demo shooting suggestions for the next scene."""
    return [
        "Maintain the straight-on facing angle — it places the audience directly in the character's eyeline and amplifies the weight of what's being said.",
        "Continuity check: ensure the character is wearing the black polo jumper to match the previous scene seamlessly.",
        "The performance needs to be fully committed — coach the talent on emotional authenticity before rolling; this scene lives or dies on conviction.",
        "Consider a slow, deliberate push-in during the key dialogue beat to let the tension build naturally without a cut.",
    ]
