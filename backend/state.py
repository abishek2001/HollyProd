from __future__ import annotations

import base64
import io
import re
import time
from dataclasses import dataclass, field
from typing import Optional

from PIL import Image


DATA_URL_RE = re.compile(r"^data:image/[a-zA-Z+]+;base64,")


def decode_image(data: str) -> Image.Image:
    """Accept a data URL or bare base64 and return a PIL image."""
    if not data:
        raise ValueError("empty image payload")
    b64 = DATA_URL_RE.sub("", data)
    raw = base64.b64decode(b64)
    return Image.open(io.BytesIO(raw)).convert("RGB")


def image_to_b64_jpeg(img: Image.Image, quality: int = 75) -> str:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return base64.b64encode(buf.getvalue()).decode("ascii")


@dataclass
class FrameRecord:
    ts: float
    jpeg_b64: str
    caption: Optional[str] = None
    agent_notes: dict = field(default_factory=dict)


@dataclass
class SessionState:
    """In-memory state across the current shoot session."""
    frames: list[FrameRecord] = field(default_factory=list)
    reference_frame: Optional[FrameRecord] = None
    script_text: Optional[str] = None
    script_title: Optional[str] = None
    script_chunks: list[str] = field(default_factory=list)
    script_embeddings: list[list[float]] = field(default_factory=list)

    MAX_FRAMES = 60

    def add_frame(self, img: Image.Image, caption: Optional[str] = None) -> FrameRecord:
        rec = FrameRecord(ts=time.time(), jpeg_b64=image_to_b64_jpeg(img, 70), caption=caption)
        self.frames.append(rec)
        if len(self.frames) > self.MAX_FRAMES:
            self.frames = self.frames[-self.MAX_FRAMES:]
        if self.reference_frame is None:
            self.reference_frame = rec
        return rec

    def last_frame(self) -> Optional[FrameRecord]:
        return self.frames[-1] if self.frames else None

    def prev_frame(self) -> Optional[FrameRecord]:
        return self.frames[-2] if len(self.frames) >= 2 else None


STATE = SessionState()
