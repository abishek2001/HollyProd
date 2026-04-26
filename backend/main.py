from __future__ import annotations

import asyncio
import base64
import tempfile
from pathlib import Path

import httpx
from fastapi import FastAPI, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from agents import (
    vision, creative, continuity, script, vfx, orchestrator,
    creative_assets, scene_generator, shot_list as shot_list_agent, style as style_agent,
    angle_picker,
)
from broadcast import BUS
from models import (
    ContinuityRequest, CreativeRequest, DirectorQuery, FrameRequest,
    MoodBoardRequest, ScriptQuery, StoryboardRequest, VFXImagineRequest, VFXRequest,
)
from settings import get_settings
from state import STATE, decode_image, image_to_b64_jpeg
from project_store import (
    Project, create_project, save_project, load_project, list_projects,
    delete_project, get_current, get_current_id, set_current, moodboard_dir,
    FOOTAGE_DIR,
)


settings = get_settings()
app = FastAPI(title="HollyProd Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# -------------------- Demo video proxy --------------------
# Proxies public stock footage through the backend so the browser video element
# sees a same-origin source (no CORS / canvas tainting issues).

DEMO_VIDEO_UPSTREAMS = {
    # Blender Foundation hosts these directly. 640x360 m4v plays in Chromium.
    "big-buck-bunny": "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_640x360.m4v",
    "big-buck-bunny-small": "https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4",
}


@app.get("/api/demo/video/{slug}")
async def demo_video(slug: str, request: Request):
    url = DEMO_VIDEO_UPSTREAMS.get(slug)
    if not url:
        raise HTTPException(404, f"unknown demo video '{slug}'")

    fwd_headers = {}
    if (rng := request.headers.get("range")):
        fwd_headers["Range"] = rng

    client = httpx.AsyncClient(timeout=None, follow_redirects=True)
    req = client.build_request("GET", url, headers=fwd_headers)
    upstream = await client.send(req, stream=True)

    pass_headers = {}
    for h in ("content-length", "content-range", "accept-ranges",
             "last-modified", "etag"):
        if h in upstream.headers:
            pass_headers[h] = upstream.headers[h]
    # Force mp4 mime type so every browser plays it reliably
    pass_headers["content-type"] = "video/mp4"
    pass_headers.setdefault("accept-ranges", "bytes")
    pass_headers["cache-control"] = "public, max-age=86400"

    async def gen():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        gen(),
        status_code=upstream.status_code,
        headers=pass_headers,
    )


# -------------------- Demo scene (3 coherent camera angles) --------------------


class SceneRequest(BaseModel):
    scene: str | None = None
    force: bool = False


@app.post("/api/demo/scene")
async def demo_scene_generate(req: SceneRequest):
    """Generate (or return cached) 3 coherent camera angles of the SAME scene."""
    scene = (req.scene or scene_generator.DEFAULT_SCENE).strip()
    meta = await scene_generator.generate(scene, force=req.force)
    # Rewrite angles to include a server-served image URL with a cache-busting
    # version derived from the file mtime, so the Electron renderer picks up
    # newly regenerated images instead of using the stale cached PNG.
    angles = []
    for a in meta.get("angles", []):
        path = scene_generator.image_path(meta["cache_key"], a["file"])
        version = int(path.stat().st_mtime) if path else 0
        angles.append({
            "id": a["id"],
            "label": a["label"],
            "description": a["description"],
            "framing": a["framing"],
            "imageUrl": f"/api/demo/scene/{meta['cache_key']}/{a['file']}?v={version}",
        })
    return {
        "scene": meta["scene"],
        "cache_key": meta["cache_key"],
        "angles": angles,
        "errors": meta.get("errors", []),
    }


@app.get("/api/demo/scene/{cache_key}/{filename}")
async def demo_scene_image(cache_key: str, filename: str):
    path = scene_generator.image_path(cache_key, filename)
    if path is None:
        raise HTTPException(404, "image not found")
    return FileResponse(
        path,
        media_type="image/png",
        headers={"cache-control": "public, max-age=604800"},
    )


@app.get("/health")
async def health():
    return {
        "ok": True,
        "openai": settings.has_openai,
        "gemini": settings.has_gemini,
        "elevenlabs": settings.has_elevenlabs,
        "grok": settings.has_grok,
        "script_loaded": bool(STATE.script_text),
        "frames_seen": len(STATE.frames),
    }


@app.get("/api/config/public")
async def config_public():
    """
    Return keys that the frontend needs to reach third-party real-time
    services directly (currently: Gemini Live).

    Intended for LOCAL DEV ONLY — the backend is on 127.0.0.1 and CORS
    is open to the dev frontend, so this is no worse than Electron's
    preload handing the key to the renderer. In production we'd proxy
    Live audio through the backend instead.
    """
    return {
        "backendUrl": f"http://{settings.backend_host}:{settings.backend_port}",
        "hasGemini":    settings.has_gemini,
        "hasOpenAI":    settings.has_openai,
        "hasElevenLabs": settings.has_elevenlabs,
        "hasGrok":      settings.has_grok,
        "geminiApiKey": settings.gemini_api_key,
    }


# -------------------- Vision --------------------

@app.post("/api/vision/analyze")
async def vision_analyze(req: FrameRequest):
    img = decode_image(req.image)
    b64 = image_to_b64_jpeg(img, 70)
    STATE.add_frame(img)
    data = await vision.analyze(b64, context=req.context)
    summary = data.get("summary") if isinstance(data, dict) else None
    await BUS.agent_message("analysis", "Vision update",
                            body=summary or "frame analyzed",
                            data=data)
    return data


# -------------------- Creative --------------------

@app.post("/api/creative/suggest")
async def creative_suggest(req: CreativeRequest):
    img = decode_image(req.frame)
    b64 = image_to_b64_jpeg(img, 70)
    data = await creative.suggest(b64, intent=req.context)
    one = data.get("one_liner") if isinstance(data, dict) else None
    await BUS.agent_message("creative", data.get("verdict", "suggestion").title(),
                            body=one, level="suggest", data=data)
    return data


@app.post("/api/creative/moodboard")
async def creative_moodboard(req: MoodBoardRequest):
    images = await creative_assets.mood_board(req.prompt, req.count)
    return {"images": images}


@app.post("/api/creative/storyboard")
async def creative_storyboard(req: StoryboardRequest):
    panels = await creative_assets.storyboard(req.description, req.panels)
    return {"panels": panels}


# -------------------- Continuity --------------------

@app.post("/api/continuity/check")
async def continuity_check(req: ContinuityRequest):
    cur_img = decode_image(req.current)
    cur_b64 = image_to_b64_jpeg(cur_img, 70)
    ref_b64 = None
    if req.reference:
        ref_img = decode_image(req.reference)
        ref_b64 = image_to_b64_jpeg(ref_img, 70)
    elif STATE.reference_frame:
        ref_b64 = STATE.reference_frame.jpeg_b64
    data = await continuity.check(cur_b64, ref_b64)
    sev = (data or {}).get("severity", "none")
    level = {"none": "info", "minor": "warn", "major": "critical"}.get(sev, "info")
    await BUS.agent_message("continuity", f"Continuity: {sev}",
                            body=data.get("summary"), level=level, data=data)
    return data


# -------------------- Script --------------------

@app.post("/api/script/upload")
async def script_upload(file: UploadFile = File(...)):
    suffix = Path(file.filename or "script").suffix or ".txt"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await file.read())
        tmp_path = Path(tmp.name)
    try:
        text = script.parse_any(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)
    title = Path(file.filename or "Untitled").stem
    info = await script.ingest(title, text)
    await BUS.agent_message("script", "Script loaded",
                            body=f"{info['title']} — {info['scenes']} scenes indexed",
                            level="info")
    return info


@app.post("/api/script/ask")
async def script_ask(req: ScriptQuery):
    answer = await script.ask(req.question)
    await BUS.agent_message("script", req.question, body=answer)
    return {"answer": answer}


# -------------------- Project (onboarding + session) --------------------

class ProjectCreatePayload(BaseModel):
    name: str
    director_name: str | None = None


class TextRefsPayload(BaseModel):
    references: list[str]


class SceneSelectPayload(BaseModel):
    scene_number: int
    shot_id: str | None = None


class CanvasPositionPayload(BaseModel):
    x: float
    y: float


class CanvasLayoutPayload(BaseModel):
    """Bulk save of node positions + viewport. Frontend sends this on
    drag-end / pan-end so we persist the board state."""
    layout: dict[str, CanvasPositionPayload] = {}
    zoom: float | None = None
    pan_x: float | None = None
    pan_y: float | None = None


class SceneStatusPayload(BaseModel):
    status: str  # "pending" | "shooting" | "wrapped" | "skipped"
    conversation: list[dict] = []  # director conversation turns for cross-scene analysis


class ScenePatchPayload(BaseModel):
    """Partial scene edits from the board (title, slug, synopsis, etc.).
    Only fields that are not None are applied."""
    title: str | None = None
    slug: str | None = None
    synopsis: str | None = None
    intent: str | None = None
    location: str | None = None


class ViewPayload(BaseModel):
    view: str   # "board" | "shoot"


@app.get("/api/projects")
async def projects_list():
    return {
        "projects": list_projects(),
        "current_id": get_current_id(),
    }


@app.post("/api/projects")
async def projects_create(body: ProjectCreatePayload):
    p = create_project(body.name, body.director_name or "")
    set_current(p.id)
    return p.model_dump()


@app.get("/api/projects/current")
async def projects_current():
    p = get_current()
    return p.model_dump() if p else None


@app.post("/api/projects/{pid}/activate")
async def projects_activate(pid: str):
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    set_current(p.id)
    return {"ok": True, "id": p.id}


@app.delete("/api/projects/{pid}")
async def projects_delete(pid: str):
    ok = delete_project(pid)
    if not ok:
        raise HTTPException(404, "project not found")
    return {"ok": True}


@app.post("/api/projects/{pid}/script")
async def projects_script_upload(pid: str, file: UploadFile = File(...)):
    """Upload script file, parse, run full structured analysis, save to project."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")

    suffix = Path(file.filename or "script").suffix or ".txt"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(await file.read())
        tmp_path = Path(tmp.name)
    try:
        text = script.parse_any(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)

    p.script.title = p.script.title or Path(file.filename or p.name).stem
    await BUS.agent_message("script", "Script received",
                            body=f"Analysing {p.script.title}…", level="info")
    p = await script.analyze_full(p, text)
    save_project(p)
    await BUS.agent_message(
        "script", "Script analysed",
        body=(f"{p.script.title}: {len(p.scenes)} scenes · "
              f"{len(p.characters)} characters · {len(p.props)} props tracked"),
        level="info",
    )
    return p.model_dump()


@app.post("/api/projects/{pid}/shot-list")
async def projects_shot_list_draft(pid: str):
    """Auto-draft coverage plan for all scenes."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    if not p.scenes:
        raise HTTPException(400, "script not yet analysed — upload a script first")

    await BUS.agent_message("script", "Drafting shot list",
                            body=f"Planning coverage for {len(p.scenes)} scenes…", level="info")
    p = await shot_list_agent.draft(p)
    save_project(p)
    await BUS.agent_message(
        "script", "Shot list ready",
        body=f"{len(p.shot_list)} shots drafted across {len(p.scenes)} scenes",
        level="info",
    )
    return p.model_dump()


@app.post("/api/projects/{pid}/style/text-refs")
async def projects_style_text_refs(pid: str, body: TextRefsPayload):
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    p = await style_agent.build_profile(p, text_refs=body.references)
    save_project(p)
    return p.style.model_dump()


@app.post("/api/projects/{pid}/style/moodboard")
async def projects_style_moodboard(pid: str, files: list[UploadFile] = File(...)):
    """Upload one or more mood-board images and rebuild style profile."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")

    import uuid as _uuid
    mb_dir = moodboard_dir(p.id)
    saved_paths: list[Path] = []
    for f in files:
        name = Path(f.filename or "img").name.replace("/", "_")
        dest = mb_dir / f"{_uuid.uuid4().hex[:8]}_{name}"
        dest.write_bytes(await f.read())
        saved_paths.append(dest)
        p.style.mood_board_files.append(dest.name)

    p = await style_agent.build_profile(p, image_paths=saved_paths)
    save_project(p)
    await BUS.agent_message(
        "creative", "Style profile updated",
        body=(f"{len(saved_paths)} references indexed. "
              f"Tone: {', '.join(p.style.tone_adjectives[:3]) or '—'}"),
        level="info",
    )
    return p.style.model_dump()


@app.get("/api/projects/{pid}/moodboard/{filename}")
async def projects_moodboard_file(pid: str, filename: str):
    path = moodboard_dir(pid) / filename
    if not path.exists():
        raise HTTPException(404, "file not found")
    return FileResponse(path, headers={"cache-control": "public, max-age=604800"})


@app.post("/api/projects/{pid}/session/scene")
async def projects_select_scene(pid: str, body: SceneSelectPayload):
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    if not any(s.number == body.scene_number for s in p.scenes):
        raise HTTPException(400, f"scene {body.scene_number} not found in project")
    p.session.active_scene_number = body.scene_number
    p.session.active_shot_id = body.shot_id
    p.status = "shooting"
    save_project(p)
    return p.session.model_dump()


@app.post("/api/projects/{pid}/session/view")
async def projects_set_view(pid: str, body: ViewPayload):
    """Persist which view (board/shoot) the director is on. Lets the app
    resume to the same surface after a reload."""
    if body.view not in ("board", "shoot"):
        raise HTTPException(400, "view must be 'board' or 'shoot'")
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    p.session.view = body.view
    save_project(p)
    return {"view": p.session.view}


@app.post("/api/projects/{pid}/session/canvas")
async def projects_save_canvas(pid: str, body: CanvasLayoutPayload):
    """Save node positions + viewport pan/zoom for the production board.
    Called debounced on drag-end / pan-end from the frontend."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    # Merge rather than replace — partial saves (e.g. single-node drag) ok
    if body.layout:
        p.session.canvas_layout.update({
            k: v.dict() if hasattr(v, "dict") else {"x": v.x, "y": v.y}
            for k, v in body.layout.items()
        })
    if body.zoom is not None:
        p.session.canvas_zoom = body.zoom
    if body.pan_x is not None:
        p.session.canvas_pan_x = body.pan_x
    if body.pan_y is not None:
        p.session.canvas_pan_y = body.pan_y
    save_project(p)
    return {"ok": True}


@app.post("/api/projects/{pid}/scenes/{number}/status")
async def projects_set_scene_status(pid: str, number: int, body: SceneStatusPayload):
    """Mark a scene as pending / shooting / wrapped / skipped from the board.
    When a scene is marked 'wrapped', auto-generates cross-scene suggestions
    for the next scene in the background."""
    if body.status not in ("pending", "shooting", "wrapped", "skipped"):
        raise HTTPException(400, "bad status")
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    found = False
    for s in p.scenes:
        if s.number == number:
            s.status = body.status
            found = True
            break
    if not found:
        raise HTTPException(404, f"scene {number} not found")
    save_project(p)

    # ── Cross-scene intelligence: generate suggestions for next scene ──────
    if body.status == "wrapped":
        async def _generate_cross_scene():
            from agents import cross_scene
            wrapped = next((s for s in p.scenes if s.number == number), None)
            # Find the next pending/shooting scene
            remaining = sorted(
                [s for s in p.scenes if s.number > number and s.status not in ("skipped",)],
                key=lambda s: s.number,
            )
            next_scene = remaining[0] if remaining else None
            if not wrapped or not next_scene:
                return
            try:
                suggestions = await cross_scene.generate_suggestions(
                    wrapped_scene_brief=wrapped.model_dump(),
                    next_scene_brief=next_scene.model_dump(),
                    director_conversation=body.conversation or [],
                    script_title=p.script.title or p.name,
                )
                # Store on the next scene
                fresh = load_project(pid)
                if fresh:
                    for s in fresh.scenes:
                        if s.number == next_scene.number:
                            s.ai_suggestions = suggestions
                            break
                    save_project(fresh)
                # Push to frontend via WebSocket
                await BUS.agent_message(
                    "creative",
                    f"Scene {next_scene.number} suggestions ready",
                    body=f"Based on Scene {number} — {len(suggestions)} shooting tips for Scene {next_scene.number}.",
                    level="suggest",
                    data={"scene_number": next_scene.number, "suggestions": suggestions},
                )
            except Exception as e:
                print(f"[cross_scene] generation failed: {e}", flush=True)

        asyncio.create_task(_generate_cross_scene())

    return p.model_dump()


@app.patch("/api/projects/{pid}/scenes/{number}")
async def projects_patch_scene(pid: str, number: int, body: ScenePatchPayload):
    """Partial-update a scene's editable text fields. Used by the board to
    rename / retitle scenes directly on the canvas. Only fields present in
    the payload are applied; all others stay untouched."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    target = next((s for s in p.scenes if s.number == number), None)
    if target is None:
        raise HTTPException(404, f"scene {number} not found")
    patch = body.model_dump(exclude_none=True)
    for k, v in patch.items():
        setattr(target, k, v)
    save_project(p)
    return p.model_dump()


@app.post("/api/projects/{pid}/scenes/{number}/brief")
async def projects_scene_brief(pid: str, number: int):
    """Run Creative + Continuity + VFX agents for a scene and return a
    combined 'Director's Brief'. Uses the scene's cached wide-master image
    as the current frame and the previous scene's image as the continuity
    reference so the demo works without a live camera feed."""
    import asyncio, base64
    from pathlib import Path

    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")

    scene = next((s for s in p.scenes if s.number == number), None)
    if scene is None:
        raise HTTPException(404, f"scene {number} not found")

    # ── Locate cached scene images ────────────────────────────────────────
    # scene_generator caches by a hash of the scene description. Try to find
    # the PNG for this scene's wide master (angle-a). Fall back to any cached
    # image so the agents always have something to analyse.
    CACHE_DIR = Path(__file__).resolve().parent / "generated" / "scenes"

    def _first_png(sub: str) -> str | None:
        """Return the first PNG found in a cache sub-dir as base64."""
        d = CACHE_DIR / sub
        if not d.exists():
            return None
        for f in sorted(d.glob("*.png")):
            raw = f.read_bytes()
            return base64.b64encode(raw).decode()
        return None

    def _scene_key(s) -> str | None:
        """Derive a cache key matching scene_generator._key_for(synopsis)."""
        import hashlib
        text = (s.synopsis or s.slug or "").strip()[:500]
        if not text:
            return None
        return hashlib.sha1(text.encode()).hexdigest()[:12]

    # Current scene image
    curr_key = _scene_key(scene)
    curr_b64: str | None = None
    if curr_key:
        curr_b64 = _first_png(curr_key)

    # Fallback: use any cached scene image from disk
    if not curr_b64:
        for sub in CACHE_DIR.iterdir() if CACHE_DIR.exists() else []:
            curr_b64 = _first_png(sub.name)
            if curr_b64:
                break

    # Previous scene image (for continuity)
    prev_scene = next(
        (s for s in sorted(p.scenes, key=lambda x: x.number)
         if s.number < number),
        None
    )
    prev_b64: str | None = None
    if prev_scene:
        prev_key = _scene_key(prev_scene)
        if prev_key:
            prev_b64 = _first_png(prev_key)
        if not prev_b64 and curr_b64:
            prev_b64 = curr_b64  # same image → continuity agent will say "no issues"

    if not curr_b64:
        raise HTTPException(422, "No scene images available — generate the scene first.")

    # ── Run all three agents in parallel ─────────────────────────────────
    creative_task    = creative.suggest(curr_b64, intent=scene.intent or scene.synopsis)
    continuity_task  = continuity.check(curr_b64, reference_b64=prev_b64)
    vfx_task         = vfx.analyze(curr_b64)

    creative_result, continuity_result, vfx_result = await asyncio.gather(
        creative_task, continuity_task, vfx_task,
        return_exceptions=True,
    )

    def _safe(r, fallback):
        return r if isinstance(r, dict) else fallback

    return {
        "scene_number": number,
        "scene_slug":   scene.slug,
        "creative":    _safe(creative_result,  {"one_liner": "Unable to analyse.", "suggestions": [], "verdict": "workable"}),
        "continuity":  _safe(continuity_result, {"severity": "none", "issues": [], "summary": "No reference available."}),
        "vfx":         _safe(vfx_result,        {"one_liner": "Unable to analyse.", "color_grade": {}, "stabilization": {}}),
    }


@app.delete("/api/projects/{pid}/scenes/{number}")
async def projects_delete_scene(pid: str, number: int):
    """Remove a scene from the project entirely. Also removes its shots
    from the shot list and its position from canvas_layout. Used by the
    board to clean up script-extraction noise or scenes the director
    decides to cut."""
    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    before = len(p.scenes)
    p.scenes = [s for s in p.scenes if s.number != number]
    if len(p.scenes) == before:
        raise HTTPException(404, f"scene {number} not found")
    # Cascade: drop shots for that scene
    p.shot_list = [sh for sh in p.shot_list if sh.scene_number != number]
    # Cascade: drop saved canvas position
    p.session.canvas_layout.pop(str(number), None)
    # If the active scene was deleted, clear it
    if p.session.active_scene_number == number:
        p.session.active_scene_number = None
        p.session.active_shot_id = None
    save_project(p)
    return p.model_dump()


# -------------------- Footage upload (per scene) --------------------

def _extract_first_frame(data: bytes, filename: str) -> "Image.Image":
    """Extract the first frame from a video or return the image directly.
    Priority: cv2 (handles MP4/MOV/AVI) → ffmpeg subprocess → PIL fallback."""
    import io
    from PIL import Image as _PIL

    content_guess = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    is_video = content_guess in {"mp4", "mov", "avi", "mkv", "webm", "m4v", "flv", "wmv", "ts"}

    if not is_video:
        # Treat as image
        return _PIL.open(io.BytesIO(data)).convert("RGB")

    # ── cv2 path (fastest, no subprocess) ────────────────────────────
    try:
        import cv2, numpy as np
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{content_guess}") as tf:
            tf.write(data)
            tf_path = tf.name
        try:
            cap = cv2.VideoCapture(tf_path)
            # Seek to ~0.5s to avoid blank/black first frame
            fps = cap.get(cv2.CAP_PROP_FPS) or 30
            target = min(int(fps * 0.5), max(0, int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) - 1))
            cap.set(cv2.CAP_PROP_POS_FRAMES, target)
            ok, frame = cap.read()
            if not ok:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ok, frame = cap.read()
            cap.release()
            if ok and frame is not None:
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                return _PIL.fromarray(rgb)
        finally:
            Path(tf_path).unlink(missing_ok=True)
    except Exception as e:
        print(f"[footage] cv2 failed: {e}", flush=True)

    # ── ffmpeg subprocess fallback ────────────────────────────────────
    try:
        import subprocess, shutil
        if shutil.which("ffmpeg"):
            with tempfile.TemporaryDirectory() as td:
                src = Path(td) / filename
                src.write_bytes(data)
                dst = Path(td) / "frame.jpg"
                subprocess.run(
                    ["ffmpeg", "-y", "-ss", "0.5", "-i", str(src),
                     "-vframes", "1", "-f", "image2", str(dst)],
                    capture_output=True, timeout=30,
                )
                if dst.exists():
                    return _PIL.open(dst).convert("RGB")
    except Exception as e:
        print(f"[footage] ffmpeg failed: {e}", flush=True)

    raise ValueError(f"Could not extract a frame from '{filename}'. Install ffmpeg or use an image file.")


@app.post("/api/projects/{pid}/scenes/{number}/camera/{slot}/footage")
async def upload_camera_slot_footage(pid: str, number: int, slot: str, file: UploadFile = File(...)):
    """Upload footage to a specific camera slot (A/B/C/D).
    Extracts the first frame as JPEG, stores it, returns a data URL for immediate display.
    """
    import io, base64
    from PIL import Image as _PIL

    slot = slot.upper()
    if slot not in ("A", "B", "C", "D"):
        raise HTTPException(400, "slot must be A, B, C or D")

    p = load_project(pid)
    if not p:
        raise HTTPException(404, "project not found")
    scene = next((s for s in p.scenes if s.number == number), None)
    if not scene:
        raise HTTPException(404, f"scene {number} not found")

    data = await file.read()
    filename = file.filename or "footage"

    try:
        frame_img = _extract_first_frame(data, filename)
    except Exception as e:
        raise HTTPException(400, str(e))

    frame_img.thumbnail((1280, 720), _PIL.Resampling.LANCZOS)

    footage_dir = FOOTAGE_DIR / pid
    footage_dir.mkdir(parents=True, exist_ok=True)
    frame_path = footage_dir / f"scene_{number}_cam_{slot}.jpg"
    frame_img.save(frame_path, "JPEG", quality=88)

    frame_url = f"/api/projects/{pid}/scenes/{number}/camera/{slot}/frame"

    buf = io.BytesIO()
    frame_img.save(buf, "JPEG", quality=80)
    data_url = f"data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode()}"

    # Persist slot info on the scene
    if not hasattr(scene, 'camera_slots') or scene.camera_slots is None:
        scene.camera_slots = {}
    scene.camera_slots[slot] = {"frame_url": frame_url, "filename": filename}
    save_project(p)

    # Cache in session state
    from state import STATE, decode_image
    img_obj = decode_image(data_url)
    STATE.add_frame(img_obj)

    await BUS.agent_message(
        "analysis", f"Camera {slot} · Scene {number} loaded",
        body=f"First frame from '{filename}' ready for analysis.",
        level="info",
    )

    return {
        "slot": slot,
        "frame_url": frame_url,
        "frame_data_url": data_url,
        "filename": filename,
        "project": p.model_dump(),
    }


@app.get("/api/projects/{pid}/scenes/{number}/camera/{slot}/frame")
async def get_camera_slot_frame(pid: str, number: int, slot: str):
    """Serve the stored camera slot frame as JPEG."""
    frame_path = FOOTAGE_DIR / pid / f"scene_{number}_cam_{slot.upper()}.jpg"
    if not frame_path.exists():
        raise HTTPException(404, "No frame for this camera slot")
    return FileResponse(
        frame_path,
        media_type="image/jpeg",
        headers={"cache-control": "no-cache", "access-control-allow-origin": "*"},
    )


# Legacy single-footage endpoint (kept for backward compat)
@app.post("/api/projects/{pid}/scenes/{number}/footage")
async def upload_scene_footage(pid: str, number: int, file: UploadFile = File(...)):
    """Legacy footage upload — redirects to camera slot A."""
    return await upload_camera_slot_footage(pid, number, "A", file)


@app.get("/api/projects/{pid}/scenes/{number}/footage-frame")
async def get_scene_footage_frame(pid: str, number: int):
    """Legacy — serves camera slot A frame."""
    frame_path = FOOTAGE_DIR / pid / f"scene_{number}_cam_A.jpg"
    if not frame_path.exists():
        # Try old path
        old_path = FOOTAGE_DIR / pid / f"scene_{number}_frame.jpg"
        if old_path.exists():
            return FileResponse(old_path, media_type="image/jpeg",
                                headers={"cache-control": "no-cache", "access-control-allow-origin": "*"})
        raise HTTPException(404, "No footage frame for this scene")
    return FileResponse(
        frame_path,
        media_type="image/jpeg",
        headers={"cache-control": "no-cache", "access-control-allow-origin": "*"},
    )


# -------------------- Best-Angle Picker --------------------

class PickBestAnglePayload(BaseModel):
    """Body for /api/pick-best-angle. All fields optional — the demo
    always falls back to the default interrogation scene's 3 generated
    angles if no project context is given."""
    project_id: str | None = None
    scene_number: int | None = None
    intent: str | None = None


@app.post("/api/pick-best-angle")
async def pick_best_angle(body: PickBestAnglePayload):
    """
    Load the 3 pre-generated demo angles, ask the Creative Director to
    pick the best one given the scene's dramatic intent, and broadcast
    the verdict on the agent bus so the UI can log it.

    Returns: { chosen_id, chosen_label, reasoning, comparison, angles: [...] }
    """
    import base64 as _b64
    from pathlib import Path

    # 1. Make sure the 3 demo angles exist on disk
    meta = await scene_generator.generate()
    angles_meta = meta.get("angles", [])
    if not angles_meta:
        raise HTTPException(503, "No angles generated yet — run /api/scene/generate first.")

    cache_key = meta["cache_key"]
    CACHE_DIR = Path(__file__).resolve().parent / "generated" / "scenes" / cache_key

    candidates: list[dict] = []
    for a in angles_meta:
        f = CACHE_DIR / a["file"]
        if not f.exists():
            continue
        candidates.append({
            "id": a["id"],
            "label": a["label"],
            "description": a.get("description", ""),
            "b64": _b64.b64encode(f.read_bytes()).decode(),
        })

    if not candidates:
        raise HTTPException(503, "Angle files missing on disk.")

    # 2. Resolve intent — prefer caller, else look up scene on the project
    intent = (body.intent or "").strip()
    if not intent and body.project_id and body.scene_number is not None:
        p = load_project(body.project_id)
        if p:
            scene = next((s for s in p.scenes if s.number == body.scene_number), None)
            if scene:
                intent = (scene.intent or scene.synopsis or "").strip()

    # 3. Ask the Creative Director
    verdict = await angle_picker.pick(candidates, intent=intent or None)

    # 4. Broadcast on the agent bus for the UI activity log
    await BUS.agent_message(
        "creative",
        f"Best angle: {verdict.get('chosen_label') or verdict.get('chosen_id')}",
        body=verdict.get("reasoning"),
        level="suggest",
        data=verdict,
    )

    return {
        **verdict,
        "angles": [{k: v for k, v in a.items() if k != "b64"} for a in candidates],
    }


# -------------------- VFX --------------------

@app.post("/api/vfx/analyze")
async def vfx_analyze(req: VFXRequest):
    img = decode_image(req.frame)
    b64 = image_to_b64_jpeg(img, 70)
    data = await vfx.analyze(b64)
    one = data.get("one_liner") if isinstance(data, dict) else None
    await BUS.agent_message("vfx", "Post notes", body=one, level="info", data=data)
    return data


@app.post("/api/vfx/imagine")
async def vfx_imagine(req: VFXImagineRequest):
    """Grok Imagine — image edit on the supplied plate (optional direct UI calls)."""
    img = decode_image(req.frame)
    b64 = image_to_b64_jpeg(img, 70)
    data = await vfx.imagine(b64, req.prompt)
    if data.get("error"):
        await BUS.agent_message("vfx", "Imagine failed", body=str(data["error"]), level="warn", data=data)
    else:
        await BUS.agent_message("vfx", "Previs ready", body="Grok Imagine", level="suggest", data=data)
    return data


# -------------------- Voice (Whisper + TTS) --------------------

@app.post("/api/voice/transcribe")
async def voice_transcribe(audio: UploadFile = File(...)):
    """
    Accept a raw audio file (webm/mp4/wav — whatever MediaRecorder produces),
    pass it to OpenAI Whisper-1, and return the transcript.
    Returns: { text: string }
    """
    from services import openai_client as _oai
    c = _oai.client()
    if c is None:
        raise HTTPException(503, "OpenAI key not configured")
    data = await audio.read()
    ext = (audio.filename or "audio.webm").rsplit(".", 1)[-1]
    try:
        transcript = await c.audio.transcriptions.create(
            model="whisper-1",
            file=(f"audio.{ext}", data, audio.content_type or "audio/webm"),
            language="en",
        )
        return {"text": transcript.text}
    except Exception as e:
        raise HTTPException(500, str(e))


class TTSRequest(BaseModel):
    text: str
    voice: str = "onyx"   # onyx = authoritative male; try alloy, echo, fable, nova, shimmer


@app.post("/api/voice/speak")
async def voice_speak(body: TTSRequest):
    """
    Convert text to speech using OpenAI TTS-1.
    Returns MP3 audio bytes so the frontend can play them directly.
    """
    from fastapi.responses import StreamingResponse as SR
    from services import openai_client as _oai
    c = _oai.client()
    if c is None:
        raise HTTPException(503, "OpenAI key not configured")
    try:
        response = await c.audio.speech.create(
            model="tts-1",
            voice=body.voice,  # type: ignore[arg-type]
            input=body.text[:4096],
            response_format="mp3",
            speed=1.05,
        )
        audio_bytes = response.content
        return SR(
            iter([audio_bytes]),
            media_type="audio/mpeg",
            headers={"Content-Length": str(len(audio_bytes))},
        )
    except Exception as e:
        raise HTTPException(500, str(e))


# -------------------- Orchestrator --------------------

@app.post("/api/orchestrator/ask")
async def orchestrator_ask(req: DirectorQuery):
    result = await orchestrator.ask(req.question, req.frame, req.plate_url, req.available_cameras)
    await BUS.agent_message("orchestrator", req.question, body=result["answer"], level="suggest")
    return result


# -------------------- WebSocket --------------------

@app.websocket("/ws/client")
async def ws_client(ws: WebSocket):
    await BUS.register(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await BUS.unregister(ws)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host=settings.backend_host, port=settings.backend_port, reload=True)
