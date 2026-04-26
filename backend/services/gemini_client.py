from __future__ import annotations

import base64
from typing import Optional

from settings import get_settings

_settings = get_settings()
_client = None


def client():
    global _client
    if not _settings.gemini_api_key:
        return None
    if _client is None:
        from google import genai
        _client = genai.Client(api_key=_settings.gemini_api_key)
    return _client


async def vision_analyze(image_b64: str, prompt: str, *, model: Optional[str] = None) -> str:
    c = client()
    if c is None:
        return "[gemini offline — set GEMINI_API_KEY]"
    from google.genai import types

    model = model or _settings.gemini_vision_model
    raw = base64.b64decode(image_b64)
    try:
        resp = c.models.generate_content(
            model=model,
            contents=[
                types.Part.from_bytes(data=raw, mime_type="image/jpeg"),
                prompt,
            ],
        )
        return resp.text or ""
    except Exception as e:
        return f"[gemini error] {e}"


async def generate_image(prompt: str) -> Optional[str]:
    """Try Imagen via Gemini; return data URL or None."""
    c = client()
    if c is None:
        return None
    try:
        resp = c.models.generate_images(
            model=_settings.gemini_image_model,
            prompt=prompt,
            config={"number_of_images": 1, "aspect_ratio": "16:9"},
        )
        if not resp.generated_images:
            return None
        raw = resp.generated_images[0].image.image_bytes
        b64 = base64.b64encode(raw).decode("ascii")
        return f"data:image/png;base64,{b64}"
    except Exception as e:
        print(f"[gemini image] {e}")
        return None


async def generate_image_native(
    prompt: str,
    *,
    model: str = "gemini-2.5-flash-image",
) -> Optional[str]:
    """
    Generate an image via Gemini's native multimodal models (Nano Banana family).
    These follow compositional/framing prompts much better than Imagen for close-ups.
    """
    c = client()
    if c is None:
        return None
    from google.genai import types

    try:
        resp = c.models.generate_content(
            model=model,
            contents=[prompt],
            config=types.GenerateContentConfig(
                response_modalities=["IMAGE", "TEXT"],
            ),
        )
        for cand in resp.candidates or []:
            for part in cand.content.parts or []:
                inline = getattr(part, "inline_data", None)
                if inline and inline.data:
                    raw = inline.data
                    b64 = base64.b64encode(raw).decode("ascii")
                    mime = inline.mime_type or "image/png"
                    return f"data:{mime};base64,{b64}"
        return None
    except Exception as e:
        print(f"[gemini native image] {e}")
        return None
