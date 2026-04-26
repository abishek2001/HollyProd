"""
Mood board + storyboard generation.
Tries Gemini Imagen first; falls back to OpenAI DALL-E.
"""
from __future__ import annotations

import asyncio
from typing import Optional

from services import gemini_client, openai_client


async def _gen_one(prompt: str) -> Optional[str]:
    data_url = await gemini_client.generate_image(prompt)
    if data_url:
        return data_url
    return await openai_client.generate_image(prompt, size="1792x1024")


async def mood_board(prompt: str, count: int = 4) -> list[str]:
    base = (
        f"Cinematic film reference still, 16:9 letterbox. "
        f"{prompt}. "
        "Photorealistic, production design quality, atmospheric lighting, no text, no watermark."
    )
    variants = [
        f"{base} Wide establishing shot.",
        f"{base} Medium close-up with shallow depth of field.",
        f"{base} Moody color palette study.",
        f"{base} Environmental detail, texture and mood.",
    ][:count]
    results = await asyncio.gather(*[_gen_one(v) for v in variants])
    return [r for r in results if r]


STORYBOARD_CAPTIONS_PROMPT = """You are a storyboard artist. Break this scene into {n} sequential panels.
For each panel, return one line in the format:

<shot type>: <what we see, one sentence>

Scene: {scene}
"""


async def storyboard(scene_description: str, panels: int = 4) -> list[dict]:
    # 1) ask an LLM for panel captions
    captions_raw = await openai_client.chat(
        system="You write concise cinematic storyboard panel descriptions.",
        user=STORYBOARD_CAPTIONS_PROMPT.format(n=panels, scene=scene_description),
        max_tokens=400,
        temperature=0.5,
    )
    lines = [ln.strip(" -•\t") for ln in captions_raw.splitlines() if ln.strip()][:panels]
    while len(lines) < panels:
        lines.append(f"Panel {len(lines)+1}: {scene_description}")

    # 2) generate one image per caption
    prompts = [
        f"Black and white storyboard panel, hand-drawn cinematic sketch, 16:9. "
        f"{ln}. Scene context: {scene_description}. No text, no captions, no watermark."
        for ln in lines
    ]
    images = await asyncio.gather(*[_gen_one(p) for p in prompts])
    return [
        {"caption": cap, "image": img}
        for cap, img in zip(lines, images) if img
    ]
