"""
LLM client — Grok (xAI) primary, OpenAI fallback.

xAI's API is 100% OpenAI-SDK-compatible: same request/response format,
just a different base_url and model names. Since the user has a paid
Grok API key with generous rate limits, all chat completions go through
Grok by default. OpenAI is kept as a fallback for when Grok is unavailable.

Embeddings still go to OpenAI (text-embedding-3-small) — xAI embeddings
are available but the OpenAI model is well-tested for our RAG use case.
"""
from __future__ import annotations

import asyncio
import base64
import re
from typing import Optional

from openai import AsyncOpenAI, RateLimitError

from settings import get_settings

_settings = get_settings()

# ── Grok (xAI) client — primary ──────────────────────────────────────
_grok_client: Optional[AsyncOpenAI] = None

def _grok() -> Optional[AsyncOpenAI]:
    global _grok_client
    if not _settings.grok_api_key:
        return None
    if _grok_client is None:
        _grok_client = AsyncOpenAI(
            api_key=_settings.grok_api_key,
            base_url=_settings.grok_base_url,
        )
    return _grok_client

# ── OpenAI client — fallback ──────────────────────────────────────────
_openai_client: Optional[AsyncOpenAI] = None

def client() -> Optional[AsyncOpenAI]:
    """Original OpenAI client — kept for compatibility + embeddings."""
    global _openai_client
    if not _settings.openai_api_key:
        return None
    if _openai_client is None:
        _openai_client = AsyncOpenAI(api_key=_settings.openai_api_key)
    return _openai_client

# ── Model mapping: OpenAI model names → Grok equivalents ─────────────
_GROK_MODEL_MAP = {
    "gpt-4o":          "grok-3",         # main reasoning / creative
    "gpt-4o-mini":     "grok-3-mini",    # fast structured extraction
    "gpt-4-turbo":     "grok-3",
    "gpt-4":           "grok-3",
    "gpt-3.5-turbo":   "grok-3-mini",
}


def _to_grok_model(model: str) -> str:
    return _GROK_MODEL_MAP.get(model, model)


async def chat(
    system: str,
    user: str,
    *,
    image_b64: Optional[str] = None,
    images: Optional[list[tuple[str, str]]] = None,
    model: Optional[str] = None,
    max_tokens: int = 600,
    temperature: float = 0.6,
) -> str:
    """Chat completion — Grok primary, OpenAI fallback.

    images: list of (caption, base64_png_or_jpeg) for multi-image turns.
    """
    model = model or _settings.openai_reasoning_model

    content: list[dict] = [{"type": "text", "text": user}]
    if image_b64:
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:image/jpeg;base64,{image_b64}"},
        })
    if images:
        for caption, b64 in images:
            content.append({"type": "text", "text": f"[{caption}]"})
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/png;base64,{b64}"},
            })

    messages = [
        {"role": "system", "content": system},
        {"role": "user",   "content": content},
    ]

    # ── Try Grok first ────────────────────────────────────────────────
    grok = _grok()
    if grok:
        grok_model = _to_grok_model(model)
        try:
            resp = await grok.chat.completions.create(
                model=grok_model,
                messages=messages,
                max_tokens=max_tokens,
                temperature=temperature,
            )
            return resp.choices[0].message.content or ""
        except RateLimitError as e:
            print(f"[grok] 429 on {grok_model} — falling back to OpenAI: {e}", flush=True)
        except Exception as e:
            print(f"[grok] {grok_model} failed ({type(e).__name__}: {e}) — falling back to OpenAI", flush=True)

    # ── Fallback: OpenAI with retry ───────────────────────────────────
    oc = client()
    if oc is None:
        return "[LLM offline — set GROK_API_KEY or OPENAI_API_KEY]"

    last_err: Exception | None = None
    for attempt in range(4):
        try:
            resp = await oc.chat.completions.create(
                model=model,
                messages=messages,
                max_tokens=max_tokens,
                temperature=temperature,
            )
            return resp.choices[0].message.content or ""
        except RateLimitError as e:
            last_err = e
            msg = str(e)
            m = re.search(r"try again in ([\d.]+)s", msg)
            wait = float(m.group(1)) if m else 2.0 * (2 ** attempt)
            wait = min(wait + 0.25, 30.0)
            print(f"[openai] 429 on {model} — retrying in {wait:.1f}s (attempt {attempt+1}/4)", flush=True)
            await asyncio.sleep(wait)
    raise last_err if last_err else RuntimeError("LLM retries exhausted")


async def embed(texts: list[str]) -> list[list[float]]:
    """Embeddings — always OpenAI (text-embedding-3-small is fast + cheap)."""
    oc = client()
    if oc is None or not texts:
        return []
    resp = await oc.embeddings.create(
        model=_settings.openai_embedding_model,
        input=texts,
    )
    return [d.embedding for d in resp.data]


async def generate_image(prompt: str, *, size: str = "1024x1024") -> Optional[str]:
    """Image gen — kept on OpenAI DALL-E as fallback.
    For real previs, use grok_client.imagine_generate() directly."""
    oc = client()
    if oc is None:
        return None
    try:
        resp = await oc.images.generate(
            model=_settings.openai_image_model,
            prompt=prompt,
            size=size,  # type: ignore[arg-type]
            n=1,
            response_format="b64_json",
        )
        b64 = resp.data[0].b64_json
        if not b64:
            return None
        return f"data:image/png;base64,{b64}"
    except Exception as e:
        print(f"[openai image] {e}", flush=True)
        return None
