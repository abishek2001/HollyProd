from __future__ import annotations

import base64
from typing import Any

import httpx

from settings import get_settings

_settings = get_settings()

# Image gen can be slow; keep generous timeout.
_IMAGINE_TIMEOUT = httpx.Timeout(180.0, connect=30.0)


async def second_opinion(prompt: str, *, system: str = "") -> str:
    """Use Grok as a second-opinion creative voice for directors."""
    if not _settings.grok_api_key:
        return "[grok offline]"
    sys_prompt = system or (
        "You are a witty, contrarian second-opinion film director. "
        "Given what the main AI suggested, offer a bold alternative take in 1-2 sentences."
    )
    async with httpx.AsyncClient(timeout=30) as http:
        r = await http.post(
            f"{_settings.grok_base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {_settings.grok_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": "grok-2-latest",
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.8,
                "max_tokens": 300,
            },
        )
        r.raise_for_status()
        data = r.json()
        return data["choices"][0]["message"]["content"]


async def _fetch_data_url(url: str, timeout: httpx.Timeout) -> str | None:
    """Download an image URL and encode as data URL, or return None on failure."""
    try:
        async with httpx.AsyncClient(timeout=timeout) as h2:
            ir = await h2.get(url)
            ir.raise_for_status()
            raw_b64 = base64.b64encode(ir.content).decode("ascii")
            ct = (ir.headers.get("content-type") or "image/png").split(";")[0].strip()
            return f"data:{ct};base64,{raw_b64}"
    except Exception:
        return None


async def imagine_generate(
    prompt: str,
    *,
    aspect_ratio: str = "16:9",
    resolution: str = "1k",
    model: str = "grok-imagine-image",
) -> dict[str, Any]:
    """Pure text → image via xAI /v1/images/generations (fallback when there's no plate)."""
    if not _settings.grok_api_key:
        return {"error": "GROK_API_KEY not configured"}

    body: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "aspect_ratio": aspect_ratio,
        "resolution": resolution,
        "response_format": "b64_json",
        "n": 1,
    }
    url = f"{_settings.grok_base_url.rstrip('/')}/images/generations"

    try:
        async with httpx.AsyncClient(timeout=_IMAGINE_TIMEOUT) as http:
            r = await http.post(
                url,
                headers={
                    "Authorization": f"Bearer {_settings.grok_api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            if r.status_code >= 400:
                detail: str
                try:
                    err = r.json()
                    detail = str(err.get("error") or err.get("message") or err)[:800]
                except Exception:
                    detail = (r.text or r.reason_phrase or "")[:800]
                return {"error": f"xAI images/generations HTTP {r.status_code}: {detail or 'unknown'}"}

            data = r.json()
            items = data.get("data") or []
            if not items:
                return {"error": "xAI returned no image data"}
            item = items[0]
            if item.get("b64_json"):
                mime = (item.get("mime_type") or "image/png").split(";")[0].strip()
                raw_b64 = str(item["b64_json"]).strip()
                return {"preview_data_url": f"data:{mime};base64,{raw_b64}", "mime_type": mime}
            if item.get("url"):
                data_url = await _fetch_data_url(str(item["url"]), _IMAGINE_TIMEOUT)
                if data_url:
                    return {"preview_data_url": data_url, "mime_type": data_url.split(";")[0][5:]}
            return {"error": "xAI response missing b64_json and url"}
    except httpx.HTTPError as e:
        return {"error": f"xAI request failed: {e}"}
    except Exception as e:
        return {"error": str(e)}


async def imagine_edit_plate(
    jpeg_b64: str,
    prompt: str,
    *,
    aspect_ratio: str = "16:9",
    resolution: str = "1k",
    model: str = "grok-imagine-image",
) -> dict[str, Any]:
    """
    Edit a film plate with Grok Imagine (xAI /v1/images/edits).

    `jpeg_b64` must be raw base64 (no data-URL prefix). Returns a small dict
    suitable for JSON to the frontend, including `preview_data_url` when successful.
    """
    if not _settings.grok_api_key:
        return {"error": "GROK_API_KEY not configured"}

    data_url = f"data:image/jpeg;base64,{jpeg_b64.strip()}"
    body: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "image": {"url": data_url, "type": "image_url"},
        "aspect_ratio": aspect_ratio,
        "resolution": resolution,
        "response_format": "b64_json",
        "n": 1,
    }

    url = f"{_settings.grok_base_url.rstrip('/')}/images/edits"

    try:
        async with httpx.AsyncClient(timeout=_IMAGINE_TIMEOUT) as http:
            r = await http.post(
                url,
                headers={
                    "Authorization": f"Bearer {_settings.grok_api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            detail: str | None = None
            if r.status_code >= 400:
                try:
                    err = r.json()
                    detail = str(err.get("error") or err.get("message") or err)[:800]
                except Exception:
                    detail = (r.text or r.reason_phrase or "")[:800]
                return {"error": f"xAI images/edits HTTP {r.status_code}: {detail or 'unknown'}"}

            data = r.json()
            items = data.get("data") or []
            if not items:
                return {"error": "xAI returned no image data"}

            item = items[0]
            if item.get("b64_json"):
                mime = (item.get("mime_type") or "image/png").split(";")[0].strip()
                raw_b64 = str(item["b64_json"]).strip()
                return {
                    "preview_data_url": f"data:{mime};base64,{raw_b64}",
                    "mime_type": mime,
                }

            if item.get("url"):
                data_url = await _fetch_data_url(str(item["url"]), _IMAGINE_TIMEOUT)
                if data_url:
                    return {"preview_data_url": data_url, "mime_type": data_url.split(";")[0][5:]}

            return {"error": "xAI response missing b64_json and url"}
    except httpx.HTTPError as e:
        return {"error": f"xAI request failed: {e}"}
    except Exception as e:
        return {"error": str(e)}
