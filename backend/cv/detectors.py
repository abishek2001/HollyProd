"""
Local computer vision pipeline — YOLO detections + face/pose + brightness histogram.

Entirely optional. If the heavy deps (ultralytics, mediapipe, cv2) aren't installed
or loading fails, `available()` returns False and agents fall back to VLM-only mode.
"""
from __future__ import annotations

import base64
import io
from functools import lru_cache
from typing import Any

import numpy as np
from PIL import Image


@lru_cache(maxsize=1)
def _try_load():
    try:
        from ultralytics import YOLO  # type: ignore
    except Exception:
        return None
    try:
        model = YOLO("yolov8n.pt")
        return {"yolo": model}
    except Exception as e:
        print(f"[cv] failed to load YOLO: {e}")
        return None


def available() -> bool:
    from settings import get_settings
    if not get_settings().enable_local_cv:
        return False
    return _try_load() is not None


def analyze(image_b64: str) -> dict[str, Any]:
    out: dict[str, Any] = {}

    raw = base64.b64decode(image_b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    arr = np.array(img)

    # Brightness histogram (always available)
    lum = 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    out["brightness_mean"] = float(lum.mean())
    out["brightness_std"] = float(lum.std())
    out["under_exposed_ratio"] = float((lum < 20).mean())
    out["over_exposed_ratio"] = float((lum > 235).mean())

    models = _try_load()
    if models is None:
        return out

    try:
        results = models["yolo"].predict(arr, verbose=False, conf=0.35)
        dets: list[dict[str, Any]] = []
        for r in results:
            names = r.names
            for box in r.boxes:
                cls_id = int(box.cls.item())
                conf = float(box.conf.item())
                xyxy = [float(v) for v in box.xyxy[0].tolist()]
                dets.append({"label": names.get(cls_id, str(cls_id)), "conf": round(conf, 2), "bbox": xyxy})
        out["detections"] = dets
    except Exception as e:
        out["detections_error"] = str(e)

    return out
