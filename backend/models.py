from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


AgentName = Literal["analysis", "creative", "continuity", "vfx", "script", "orchestrator", "scene3d"]
Level = Literal["info", "suggest", "warn", "critical"]


class AgentMessage(BaseModel):
    agent: AgentName
    level: Level = "info"
    title: str
    body: Optional[str] = None
    data: Optional[dict[str, Any]] = None


class FrameRequest(BaseModel):
    image: str = Field(..., description="data URL or bare base64 JPEG/PNG")
    context: Optional[str] = None


class DirectorQuery(BaseModel):
    question: str
    frame: Optional[str] = None
    plate_url: Optional[str] = Field(None, description="Absolute URL of the plate image — backend fetches it directly, avoiding browser CORS.")
    available_cameras: list[str] = Field(default_factory=list, description="Camera slots that have footage uploaded, e.g. ['A','B']. Empty = demo mode.")


class ContinuityRequest(BaseModel):
    current: str
    reference: Optional[str] = None


class CreativeRequest(BaseModel):
    frame: str
    context: Optional[str] = None


class ScriptQuery(BaseModel):
    question: str


class VFXRequest(BaseModel):
    frame: str


class VFXImagineRequest(BaseModel):
    """Current plate (data URL or bare base64) + director note → Grok Imagine previs."""
    frame: str
    prompt: str = Field(..., description="What to add or change in the plate (director language).")


class MoodBoardRequest(BaseModel):
    prompt: str
    count: int = 4


class StoryboardRequest(BaseModel):
    description: str
    panels: int = 4


class SceneObject(BaseModel):
    id: str
    kind: Literal["camera", "actor", "prop", "light"]
    label: str
    x: float
    y: float
    z: float
    rotation: Optional[float] = None
