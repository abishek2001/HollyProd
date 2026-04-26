from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic_settings import BaseSettings


ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")


class Settings(BaseSettings):
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    elevenlabs_api_key: str = os.getenv("ELEVENLABS_API_KEY", "")
    elevenlabs_voice_id: str = os.getenv("ELEVENLABS_VOICE_ID", "Rachel")
    grok_api_key: str = os.getenv("GROK_API_KEY", "")
    grok_base_url: str = os.getenv("GROK_BASE_URL", "https://api.x.ai/v1")

    backend_host: str = os.getenv("BACKEND_HOST", "127.0.0.1")
    backend_port: int = int(os.getenv("BACKEND_PORT", "8787"))

    enable_local_cv: bool = os.getenv("ENABLE_LOCAL_CV", "true").lower() == "true"
    enable_depth_anything: bool = os.getenv("ENABLE_DEPTH_ANYTHING", "false").lower() == "true"
    enable_sam2: bool = os.getenv("ENABLE_SAM2", "false").lower() == "true"

    openai_reasoning_model: str = "gpt-4o"
    openai_fast_model: str = "gpt-4o-mini"
    openai_embedding_model: str = "text-embedding-3-small"
    openai_image_model: str = "dall-e-3"

    gemini_vision_model: str = "gemini-2.5-flash"
    gemini_image_model: str = "imagen-4.0-generate-001"

    @property
    def has_openai(self) -> bool: return bool(self.openai_api_key)

    @property
    def has_gemini(self) -> bool: return bool(self.gemini_api_key)

    @property
    def has_elevenlabs(self) -> bool: return bool(self.elevenlabs_api_key)

    @property
    def has_grok(self) -> bool: return bool(self.grok_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
