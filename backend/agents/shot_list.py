"""
Shot List Agent — drafts a coverage plan from a scene dossier.

Given a project with extracted scenes, the agent generates a shot list
per scene: 3–7 shots covering master + OTS + close-ups + inserts,
sized to the scene's dialogue/action weight.

The style profile (if already populated) biases lens + camera-movement
suggestions. During shoot, the agent can be re-run per-scene if the
director wants a new take on coverage.
"""
from __future__ import annotations

import asyncio
import json
import re
from typing import Optional

from services import openai_client
from project_store import Project, ShotPlan, SceneBeat, StyleProfile


SYSTEM = """You are a senior DP + 1st AD drafting a coverage plan for a scene.

Return STRICT JSON — a JSON array of shots, no markdown, no commentary.

Each shot:
  code              string  — 1-letter suffix only, e.g. "A", "B", "C" (scene prefix is added by the caller)
  type              string  — one of: MASTER | WIDE | MEDIUM | OTS | MCU | CU | ECU | INSERT | POV | 2-SHOT | TRACKING
  framing           string  — terse description, e.g. "Medium OTS on Maya over Ben's shoulder"
  lens_mm           integer — a sensible prime: 24, 28, 35, 40, 50, 75, 85, 100
  camera_movement   string  — static | push-in | pull-out | pan | tilt | dolly-in | dolly-out | handheld | crane
  description       string  — one sentence of intent ("covers the line break and Maya's reaction")
  duration_s        integer — 2–8 seconds, conservative

Rules:
- Order: master → medium / OTS → CU → inserts.
- 3-7 shots per scene. Dialogue-heavy scenes get more OTS + CU coverage.
- Honor the style profile if provided (lens bias, tempo).
- Don't invent scene content; coverage must serve the scene's intent.
- Avoid redundant shots.
"""


def _strip_fence(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*", "", s)
    s = re.sub(r"\s*```$", "", s)
    return s


def _style_hint(style: StyleProfile) -> str:
    bits: list[str] = []
    if style.lens_bias:
        bits.append(f"lens preference: {style.lens_bias}")
    if style.framing_bias:
        bits.append(f"framing preference: {style.framing_bias}")
    if style.tempo:
        bits.append(f"tempo: {style.tempo}")
    if style.lighting_style:
        bits.append(f"lighting: {style.lighting_style}")
    if style.references:
        bits.append(f"visual references: {', '.join(style.references[:3])}")
    return "; ".join(bits) or "no explicit style profile — default to classic coverage"


async def _draft_one_scene(scene: SceneBeat, style: StyleProfile) -> list[ShotPlan]:
    user = (
        f"Style: {_style_hint(style)}\n\n"
        f"Scene {scene.number} — {scene.slug}\n"
        f"Intent: {scene.intent or '(not provided)'}\n"
        f"Synopsis: {scene.synopsis or '(not provided)'}\n"
        f"Characters: {', '.join(scene.characters) or '(none listed)'}\n"
        f"Dialogue lines: {scene.dialogue_lines}\n\n"
        f"Raw text:\n{scene.raw_text[:3500]}\n\n"
        f"Draft 3–7 shots covering this scene."
    )
    try:
        raw = await openai_client.chat(
            system=SYSTEM,
            user=user,
            max_tokens=900,
            temperature=0.4,
        )
        data = json.loads(_strip_fence(raw))
        if not isinstance(data, list):
            return []
    except Exception as e:
        print(f"[shot_list] scene {scene.number} failed: {e}")
        return []

    shots: list[ShotPlan] = []
    for i, s in enumerate(data):
        if not isinstance(s, dict):
            continue
        # Caller prepends scene number. Internal id = "shot_{scene}{code}".
        letter = (s.get("code") or chr(ord("A") + i))[:1].upper()
        shots.append(ShotPlan(
            id=f"shot_{scene.number}{letter}",
            scene_number=scene.number,
            code=f"{scene.number}{letter}",
            type=(s.get("type") or "MEDIUM").upper(),
            framing=s.get("framing") or "",
            lens_mm=int(s.get("lens_mm") or 50),
            camera_movement=(s.get("camera_movement") or "static").lower(),
            description=s.get("description") or "",
            duration_s=int(s.get("duration_s") or 3),
        ))
    return shots


async def draft(project: Project) -> Project:
    """
    Populate project.shot_list from project.scenes in parallel.
    Mutates + returns the project; caller persists.
    """
    if not project.scenes:
        return project

    tasks = [asyncio.create_task(_draft_one_scene(s, project.style)) for s in project.scenes]
    results = await asyncio.gather(*tasks)
    shots: list[ShotPlan] = [s for batch in results for s in batch]
    project.shot_list = shots
    return project


async def draft_scene(project: Project, scene_number: int) -> Project:
    """Re-draft coverage for a single scene (e.g. user wants fresh ideas)."""
    scene = next((s for s in project.scenes if s.number == scene_number), None)
    if not scene:
        return project
    new_shots = await _draft_one_scene(scene, project.style)
    # replace existing shots for that scene
    project.shot_list = [s for s in project.shot_list if s.scene_number != scene_number] + new_shots
    project.shot_list.sort(key=lambda s: (s.scene_number, s.code))
    return project
