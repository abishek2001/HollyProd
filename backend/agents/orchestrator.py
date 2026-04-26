"""
Orchestrator Agent — the director's 1st AD.

Routes questions to the right specialist agents, merges results, and returns
a concise answer + a list of which agents ran (so the UI can log them).

Routing rules (keywords → agents):
  angle / shot / camera / best shot → pick_best_angle + creative
  continuity / costume / prop / match → continuity
  vfx / post / grade / stabilize / green → vfx
  imagine / previs / visualize / "what would it look like" → vfx_imagine (Grok Imagine plate edit)
  script / dialogue / line / intent / scene / character → script
  everything else → vision + creative (general visual read)
"""
from __future__ import annotations

import asyncio
from typing import Any, Optional

from services import openai_client
from state import STATE, decode_image, image_to_b64_jpeg

from . import vision, creative, continuity, script, vfx, angle_picker
from agents import scene_generator


SYSTEM = """You are the Orchestrator — the director's on-set AI co-pilot.

You receive specialist agent reports and must synthesise a crisp, actionable
answer. Speak like a seasoned 1st AD: grounded, terse, no waffle. 2-4
sentences max unless the question demands more.

Rules (in priority order):
- If VFX_IMAGINE generated a previs image (report says SUCCESS), lead with that:
  confirm the previs is ready in the activity log and briefly describe what was
  added/changed and one practical staging note (placement, lighting, DOF, etc.).
- If VFX_IMAGINE was skipped or errored, say so honestly — do NOT invent a preview.
- Else, if angle/camera was ranked, lead with the winner and why.
- Else, if continuity flags were raised, name the specific issue first.
- Else, if script context was returned, quote or closely paraphrase the key line.
- Never make up information not in the specialist reports.
- If no specialists ran (all errored or all skipped), say so honestly.
"""


def _digest_for_synthesis(name: str, result: Any) -> str:
    """Keep orchestrator LLM context small (no base64 dumps)."""
    if name == "vfx_imagine" and isinstance(result, dict):
        if result.get("error"):
            return f"SKIPPED/FAILED — error: {result['error']}"
        if result.get("preview_data_url"):
            mode = result.get("mode") or "generate"
            return f"SUCCESS — previs image generated (mode={mode}). UI will show the image."
        return "SKIPPED/FAILED — no image returned."
    if isinstance(result, dict):
        text = str(result)
        return text[:4000] + ("…" if len(text) > 4000 else "")
    return str(result)[:4000]


async def ask(question: str, frame_data_url: Optional[str], plate_url: Optional[str] = None, available_cameras: list[str] | None = None) -> dict[str, Any]:
    q = question.strip()
    q_lower = q.lower()

    # ── Camera context: what slots does the director actually have? ───
    # If provided, skip the demo angle-picker and inject real camera context.
    real_cameras = [c.upper() for c in (available_cameras or [])]
    if real_cameras:
        context_lines: list[str] = [
            f"DIRECTOR QUESTION: {q}",
            f"AVAILABLE CAMERAS: {', '.join(f'Camera {c}' for c in real_cameras)} — ONLY recommend from these cameras. Do NOT mention any other camera letters.",
        ]
    else:
        context_lines = [f"DIRECTOR QUESTION: {q}"]
    frame_b64: str | None = None
    frame_source = "none"
    if frame_data_url:
        try:
            img = decode_image(frame_data_url)
            STATE.add_frame(img)
            frame_b64 = image_to_b64_jpeg(img, 70)
            frame_source = f"request({len(frame_data_url)}B)"
        except Exception as e:
            print(f"[ORCH] decode_image failed: {e}", flush=True)

    if not frame_b64 and plate_url:
        # Backend fetches the plate directly — zero browser-CORS involvement.
        try:
            import httpx, base64, io
            from PIL import Image as _Image
            async with httpx.AsyncClient(timeout=30.0) as _c:
                r = await _c.get(plate_url)
                r.raise_for_status()
                img = _Image.open(io.BytesIO(r.content)).convert("RGB")
                STATE.add_frame(img)
                frame_b64 = image_to_b64_jpeg(img, 70)
                frame_source = f"plate_url({len(r.content)}B)"
        except Exception as e:
            print(f"[ORCH] plate_url fetch failed {plate_url!r}: {e}", flush=True)

    if not frame_b64:
        last = STATE.last_frame()
        if last:
            frame_b64 = last.jpeg_b64
            frame_source = "state.last_frame"
    print(f"[ORCH] frame_source={frame_source} frame_b64_bytes={len(frame_b64) if frame_b64 else 0}", flush=True)

    # ── Route to relevant specialist(s) ──────────────────────────────
    agents_used: list[dict[str, Any]] = []
    tasks: dict[str, Any] = {}

    # Grok Imagine previs — plate + director ask (voice / quick ask).
    # Check this FIRST: when the director says "imagine / previs / visualize",
    # that's the primary intent and we suppress all the other specialists so
    # the answer stays focused on the previs (and we don't waste API calls).
    import re
    _IMAGINE_RE = re.compile(
        r"\b(imagin\w*|previs\w*|pre-vis\w*|visuali[sz]\w*)\b"  # imagine/imagining/imagined, previs(ual)…, visualize/visualise…
        r"|what would (it|this|that) look like"
        r"|\b(add|place|put|drop)\s+(a|an|the|some)\b",
        re.IGNORECASE,
    )
    is_imagine = bool(_IMAGINE_RE.search(q_lower))

    # If imagine is fired, nothing else runs. Keeps tool use clean and avoids
    # the "angle-picker stole the answer" bug when the query also mentions
    # "camera" or "scene".
    if is_imagine:
        is_angle_q = False
        is_continuity = False
        is_vfx = False
        is_script = False
        is_visual = False
    else:
        # Note: "camera" (full word) is included, but loose "cam" is NOT,
        # because "cam" substring-matches too many unrelated words.
        is_angle_q    = any(w in q_lower for w in ["angle", "best shot", "best camera", "which camera", "which shot", "which angle", "camera a", "camera b", "camera c", "camera d"])
        is_continuity = any(w in q_lower for w in ["continuity", "costume", "prop", "match", "consistent", "previous", "last take", "before", "different"])
        is_vfx        = any(w in q_lower for w in ["vfx", "post", "color grade", "stabilize", "stabilisation", "green screen", "composite", "tracking"])
        is_script     = any(w in q_lower for w in ["dialogue", "line", "script", "intent", "emotion", "character", "next scene", "missing", "scene"])
        is_visual     = not (is_angle_q or is_continuity or is_vfx or is_script)

    # Always include a general vision pass when we have a frame, unless it's
    # pure script / continuity (those don't need frame analysis).
    if frame_b64 and (is_angle_q or is_visual):
        tasks["vision"] = vision.analyze(frame_b64, context=q)

    if is_angle_q:
        if real_cameras:
            # Real project — LLM already knows which cameras exist from context_lines.
            # No need to run the demo angle picker; synthesis will answer directly.
            pass
        else:
            # Demo mode — Load the 3 pre-generated angles and ask Creative Director to pick
            try:
                meta = await scene_generator.generate()
                import base64
                from pathlib import Path
                CACHE_DIR = Path(__file__).resolve().parent.parent / "generated" / "scenes" / meta["cache_key"]
                candidates = []
                for a in meta.get("angles", []):
                    f = CACHE_DIR / a["file"]
                    if f.exists():
                        candidates.append({
                            "id": a["id"],
                            "label": a["label"],
                            "description": a.get("description", ""),
                            "b64": base64.b64encode(f.read_bytes()).decode(),
                        })
                if candidates:
                    tasks["pick_best_angle"] = angle_picker.pick(candidates, intent=q)
            except Exception as e:
                context_lines.append(f"ANGLE PICKER error: {e}")

    if is_visual and frame_b64:
        tasks["creative"] = creative.suggest(frame_b64, intent=q)

    if is_continuity and frame_b64 and STATE.reference_frame:
        tasks["continuity"] = continuity.check(frame_b64, STATE.reference_frame.jpeg_b64)

    if is_vfx and frame_b64:
        tasks["vfx"] = vfx.analyze(frame_b64)

    if is_imagine:
        tasks["vfx_imagine"] = vfx.imagine(frame_b64, q)

    if is_script and STATE.script_text and not is_imagine:
        tasks["script"] = script.ask(q)

    print(f"[ORCH] q={q[:80]!r} imagine={is_imagine} angle={is_angle_q} visual={is_visual} tasks={list(tasks.keys())}", flush=True)

    if tasks:
        results = await asyncio.gather(*tasks.values(), return_exceptions=True)
        for name, result in zip(tasks.keys(), results):
            if isinstance(result, Exception):
                print(f"[ORCH] {name} FAILED: {type(result).__name__}: {result}", flush=True)
                context_lines.append(f"{name.upper()} error: {result}")
            else:
                context_lines.append(f"{name.upper()}: {_digest_for_synthesis(name, result)}")
                agents_used.append({"name": name, "result": result})

    # ── Synthesise final answer ───────────────────────────────────────
    answer = await openai_client.chat(
        system=SYSTEM,
        user="\n\n".join(context_lines),
        max_tokens=350,
        temperature=0.55,
    )

    return {"answer": answer, "agents_used": agents_used}


# Legacy helpers (kept for compatibility)
def _is_script_query(q: str) -> bool:
    q = q.lower()
    return any(k in q for k in ["dialogue", "line", "script", "scene", "intent", "emotion", "character", "next scene", "missing"])


def _is_continuity_query(q: str) -> bool:
    q = q.lower()
    return any(k in q for k in ["continuity", "consistent", "match", "previous", "before", "last take", "different"])
