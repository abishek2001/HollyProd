"""
Scene Angle Generator — generates 3 coherent camera-angle images of the SAME scene.

This powers the demo: instead of 3 different scenes from a movie, we show how
the AI would see a single shoot from a 3-camera setup (Wide Master, Medium OTS,
Tight Close-up) — which is exactly how professional film coverage works.

Uses DALL-E 3 (via OpenAI). Images are cached on disk keyed by scene description
so switching between angles is instant after the first generation.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from services import gemini_client, openai_client


CACHE_DIR = Path(__file__).resolve().parent.parent / "generated" / "scenes"
CACHE_DIR.mkdir(parents=True, exist_ok=True)


# The three angles that define classic coverage
ANGLE_TEMPLATES = [
    {
        "id": "angle-a",
        "label": "Camera A — Wide Master",
        "description": "Wide establishing master shot showing the full geography of the scene",
        "framing": (
            "Wide master shot, 2.39:1 anamorphic aspect ratio. Full view of the set and both "
            "actors in frame, shot at eye level from slightly low angle. Both characters clearly "
            "visible with equal prominence. Shows the whole environment."
        ),
    },
    {
        "id": "angle-b",
        "label": "Camera B — Medium OTS",
        "description": "Over-the-shoulder medium shot favoring the primary character",
        "framing": (
            "Over-the-shoulder medium shot, 2.39:1 anamorphic aspect ratio. Camera positioned "
            "behind the left shoulder of one character (out-of-focus foreground silhouette), "
            "looking across toward the other character whose face is sharp and in focus. "
            "Shallow depth of field, classic shot/reverse-shot setup."
        ),
    },
    {
        "id": "angle-c",
        "label": "Camera C — Tight Close-up",
        "description": "Extreme close-up on the emotional beat — eyes and micro-expression",
        "framing": (
            "EXTREME close-up portrait. Only one character visible — the nervous suspect. "
            "Their face fills at least 80% of the frame, from chin to just above the "
            "eyebrows. Both eyes clearly visible, sweat on the forehead, pores and skin "
            "texture readable. Long focal length (135mm equivalent), razor-thin depth of "
            "field, everything behind the face is completely out of focus. 2.39:1 anamorphic "
            "crop. No wide shot, no table, no second person in view."
        ),
    },
]


def _key_for(scene: str) -> str:
    return hashlib.sha1(scene.strip().lower().encode()).hexdigest()[:16]


def _cache_paths(scene: str) -> tuple[Path, Path]:
    key = _key_for(scene)
    return CACHE_DIR / f"{key}.json", CACHE_DIR / key


def _load_cached(scene: str) -> dict[str, Any] | None:
    meta_path, img_dir = _cache_paths(scene)
    if not meta_path.exists() or not img_dir.exists():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        return meta
    except Exception:
        return None


def _save_cache(scene: str, meta: dict[str, Any]) -> None:
    meta_path, img_dir = _cache_paths(scene)
    img_dir.mkdir(parents=True, exist_ok=True)
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")


def _style_preamble() -> str:
    return (
        "Photorealistic cinematic film still, 35mm film grain, anamorphic lens, "
        "professional production design, dramatic practical lighting. No text, "
        "no logos, no watermark, no captions."
    )


def _build_prompt(scene: str, angle: dict[str, Any]) -> str:
    return (
        f"{angle['framing']}\n\n"
        f"{_style_preamble()}\n\n"
        f"SCENE CONTEXT (set design, wardrobe, lighting must match this exactly): {scene}\n\n"
        "Render exactly ONE camera angle as described above, filling the entire "
        "frame. Do not split the frame, do not show multiple shots, do not include "
        "any inset or picture-in-picture."
    )


def _pct_encode_id(i: str) -> str:
    return re.sub(r"[^a-z0-9-]", "-", i.lower())


async def _try_providers(prompt: str) -> str | None:
    """
    Provider order:
      1. gemini-2.5-flash-image (Nano Banana) — best at honoring compositional/framing prompts
      2. Imagen 4 — beautiful but biased toward symmetric wides
      3. OpenAI DALL-E — good prompt adherence, often rate-limited
    """
    data_url = await gemini_client.generate_image_native(prompt)
    if data_url and data_url.startswith("data:image/"):
        return data_url
    data_url = await gemini_client.generate_image(prompt)
    if data_url and data_url.startswith("data:image/"):
        return data_url
    data_url = await openai_client.generate_image(prompt, size="1792x1024")
    if data_url and data_url.startswith("data:image/"):
        return data_url
    return None


async def _generate_one(scene: str, angle: dict[str, Any], cache_key: str) -> dict[str, Any] | None:
    prompt = _build_prompt(scene, angle)
    data_url = await _try_providers(prompt)
    if not data_url:
        return None
    _, b64 = data_url.split(",", 1)
    raw = base64.b64decode(b64)
    filename = f"{_pct_encode_id(angle['id'])}.png"
    target_dir = CACHE_DIR / cache_key
    target_dir.mkdir(parents=True, exist_ok=True)
    (target_dir / filename).write_bytes(raw)
    return {
        "id": angle["id"],
        "label": angle["label"],
        "description": angle["description"],
        "framing": angle["framing"],
        "file": filename,
    }


DEFAULT_SCENE = (
    "A tense 1970s neo-noir interrogation. Two characters — a weary hard-boiled "
    "detective and a nervous suspect — sit across a bare metal table in a "
    "claustrophobic concrete room lit by a single swinging incandescent bulb "
    "overhead. The suspect is sweating. Rain visible through a frosted window "
    "behind them."
)


async def generate(scene: str = DEFAULT_SCENE, *, force: bool = False) -> dict[str, Any]:
    if not force:
        cached = _load_cached(scene)
        if cached and len(cached.get("angles", [])) == len(ANGLE_TEMPLATES):
            return cached

    cache_key = _key_for(scene)
    # Parallel generation of all 3 angles
    results = await asyncio.gather(
        *[_generate_one(scene, a, cache_key) for a in ANGLE_TEMPLATES],
        return_exceptions=True,
    )
    angles: list[dict[str, Any]] = []
    errors: list[str] = []
    for r in results:
        if isinstance(r, Exception):
            errors.append(str(r))
        elif r is None:
            errors.append("image generation returned no data")
        else:
            angles.append(r)

    meta = {
        "scene": scene,
        "cache_key": cache_key,
        "angles": angles,
        "errors": errors,
    }
    if angles:
        _save_cache(scene, meta)
    return meta


def image_path(cache_key: str, filename: str) -> Path | None:
    p = CACHE_DIR / cache_key / filename
    return p if p.exists() else None
