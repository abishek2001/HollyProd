"""
Style Agent — builds a project-wide visual style profile.

Two sources of input:
  1. Text references (film names, directors, "Fincher's Gone Girl meets
     Drive") — cheap to parse with GPT.
  2. Mood-board images — sent to Gemini vision for palette + tonal
     adjectives + lighting + framing/lens bias per image, then
     aggregated into a single profile.

The final `StyleProfile` is injected into every downstream agent
(Creative, Vision, Shot List) as a style hint, so the whole system
speaks in the project's visual language.
"""
from __future__ import annotations

import asyncio
import base64
import json
import re
from pathlib import Path
from typing import Optional

from services import openai_client, gemini_client
from project_store import Project, StyleProfile


IMAGE_SYS = """You are a cinematography analyst studying a mood-board reference frame.

Output STRICT JSON only — no markdown, no commentary. Keys:
  palette_hex        array of 3-5 hex strings (e.g. "#1a1a2e") sampling the dominant colours
  tone_adjectives    array of 2-4 short adjectives ("cold", "romantic", "melancholic", "electric")
  lighting_style     string — one-phrase description (e.g. "low-key, hard side-light, motivated")
  framing_bias       string — one-phrase description (e.g. "medium-close, shallow DOF, centred subject")
  lens_mm_guess      integer — best guess of focal length for this composition (24, 35, 50, 85, 100)
  tempo_hint         string — one word: "fast" | "deliberate" | "languid" | "staccato"
"""


TEXT_REF_SYS = """You interpret a director's text references into a cinematography style profile.

Output STRICT JSON only — no markdown, no commentary. Keys:
  palette_hex        array of 3-5 hex strings (best guess of the palette evoked)
  tone_adjectives    array of 2-4 short adjectives
  lighting_style     string
  framing_bias       string
  lens_bias          string — e.g. "50mm+", "wide anamorphic", "mixed"
  tempo              string — e.g. "deliberate, long holds" / "restless handheld"
"""


AGG_SYS = """You aggregate per-image style analyses into ONE coherent style profile.

Given several JSON analyses, synthesise a single profile that is the director's
intended visual language. Collapse close duplicates, pick the dominant palette,
and keep adjectives to 3-5 strong ones.

Output STRICT JSON only:
  palette_hex        array of 4-6 hex strings, dominant → accent
  tone_adjectives    array of 3-5 adjectives
  lighting_style     string — one sentence
  framing_bias       string — one sentence
  lens_bias          string — one short phrase
  tempo              string — one short phrase
"""


def _strip_fence(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*", "", s)
    s = re.sub(r"\s*```$", "", s)
    return s


async def _analyse_image_bytes(raw: bytes) -> dict:
    b64 = base64.b64encode(raw).decode("ascii")
    out = await gemini_client.vision_analyze(b64, IMAGE_SYS)
    try:
        return json.loads(_strip_fence(out))
    except Exception as e:
        print(f"[style] image parse failed: {e} -- got: {out[:200]}")
        return {}


async def _analyse_text_refs(refs: list[str]) -> dict:
    if not refs:
        return {}
    out = await openai_client.chat(
        system=TEXT_REF_SYS,
        user="Director's references: " + "; ".join(refs),
        max_tokens=400,
        temperature=0.4,
    )
    try:
        return json.loads(_strip_fence(out))
    except Exception:
        return {}


async def _aggregate(partials: list[dict]) -> dict:
    if not partials:
        return {}
    if len(partials) == 1:
        return partials[0]
    out = await openai_client.chat(
        system=AGG_SYS,
        user="Per-image analyses:\n\n" + json.dumps(partials, indent=2),
        max_tokens=500,
        temperature=0.3,
    )
    try:
        return json.loads(_strip_fence(out))
    except Exception:
        # Fallback naive merge
        palette: list[str] = []
        tones: list[str] = []
        for p in partials:
            palette += p.get("palette_hex") or []
            tones += p.get("tone_adjectives") or []
        # Dedupe keeping order
        palette = list(dict.fromkeys(palette))[:6]
        tones = list(dict.fromkeys(tones))[:5]
        return {
            "palette_hex": palette,
            "tone_adjectives": tones,
            "lighting_style": next((p.get("lighting_style") for p in partials if p.get("lighting_style")), ""),
            "framing_bias": next((p.get("framing_bias") for p in partials if p.get("framing_bias")), ""),
            "lens_bias": "",
            "tempo": "",
        }


async def build_profile(
    project: Project,
    *,
    image_paths: Optional[list[Path]] = None,
    text_refs: Optional[list[str]] = None,
) -> Project:
    """
    Build/refresh the project's StyleProfile.

    image_paths: absolute paths to mood-board images on disk
    text_refs:   list of strings like "Fincher — Gone Girl"

    Mutates + returns the project; caller persists.
    """
    image_paths = image_paths or []
    text_refs   = text_refs or []

    # Persist references text on the profile immediately
    if text_refs:
        # merge-dedupe
        existing = set(project.style.references)
        for r in text_refs:
            if r and r not in existing:
                project.style.references.append(r)
                existing.add(r)

    tasks: list[asyncio.Task] = []
    if text_refs:
        tasks.append(asyncio.create_task(_analyse_text_refs(text_refs)))

    img_bytes_list: list[bytes] = []
    for p in image_paths:
        try:
            img_bytes_list.append(Path(p).read_bytes())
        except Exception as e:
            print(f"[style] could not read {p}: {e}")
    for raw in img_bytes_list:
        tasks.append(asyncio.create_task(_analyse_image_bytes(raw)))

    partials: list[dict] = []
    if tasks:
        results = await asyncio.gather(*tasks, return_exceptions=True)
        partials = [r for r in results if isinstance(r, dict) and r]

    agg = await _aggregate(partials) if partials else {}

    # Preserve any existing profile bits; overwrite only what we have
    new_profile = StyleProfile(
        references       = project.style.references,
        palette_hex      = agg.get("palette_hex")      or project.style.palette_hex,
        tone_adjectives  = agg.get("tone_adjectives")  or project.style.tone_adjectives,
        lighting_style   = agg.get("lighting_style")   or project.style.lighting_style,
        framing_bias     = agg.get("framing_bias")     or project.style.framing_bias,
        lens_bias        = agg.get("lens_bias")        or project.style.lens_bias,
        tempo            = agg.get("tempo")            or project.style.tempo,
        mood_board_files = project.style.mood_board_files,  # file list handled at API layer
    )
    project.style = new_profile
    return project


def style_prompt_fragment(style: StyleProfile) -> str:
    """
    Compact one-paragraph style hint to prepend to other agents' prompts.
    Used by Creative, Vision, Shot List.
    """
    bits: list[str] = []
    if style.references:
        bits.append(f"Visual references: {', '.join(style.references[:3])}.")
    if style.tone_adjectives:
        bits.append(f"Tone: {', '.join(style.tone_adjectives)}.")
    if style.palette_hex:
        bits.append(f"Palette: {', '.join(style.palette_hex[:4])}.")
    if style.lighting_style:
        bits.append(f"Lighting: {style.lighting_style}.")
    if style.framing_bias:
        bits.append(f"Framing bias: {style.framing_bias}.")
    if style.lens_bias:
        bits.append(f"Lens bias: {style.lens_bias}.")
    if style.tempo:
        bits.append(f"Tempo: {style.tempo}.")
    return " ".join(bits)
