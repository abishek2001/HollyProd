from __future__ import annotations

from typing import Optional

import httpx

from settings import get_settings

_settings = get_settings()


async def tts(text: str, *, voice_id: Optional[str] = None) -> Optional[bytes]:
    if not _settings.elevenlabs_api_key:
        return None
    voice = voice_id or _settings.elevenlabs_voice_id
    async with httpx.AsyncClient(timeout=60) as http:
        r = await http.post(
            f"https://api.elevenlabs.io/v1/text-to-speech/{voice}",
            headers={
                "xi-api-key": _settings.elevenlabs_api_key,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg",
            },
            json={
                "text": text,
                "model_id": "eleven_turbo_v2_5",
                "voice_settings": {"stability": 0.5, "similarity_boost": 0.75},
            },
        )
        r.raise_for_status()
        return r.content
