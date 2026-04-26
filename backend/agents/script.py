"""
Script & Story Agent — ingests a script, extracts structured production
metadata, and answers narrative questions via RAG.

Responsibilities:
  - parse .pdf / .fountain / .fdx / .txt into plain text + scene chunks
  - build a structured dossier: scenes, characters (with arcs), props
    (continuity-critical flagged), logline, genres, emotional beats
  - populate the project's `script`, `scenes`, `characters`, `props`
    fields in-place (project is persisted by the caller)
  - classic RAG Q&A on loaded script

The expensive structured-extraction step uses GPT-4o in parallel per
scene via asyncio.gather, so a 40-page script lands in ~30s.
"""
from __future__ import annotations

import asyncio
import json
import re
import uuid
from pathlib import Path
from typing import Optional

from services import openai_client
from state import STATE
from project_store import (
    CharacterRef, PropRef, SceneBeat, ScriptInfo, Project,
)


SYSTEM = """You are the Script & Story Agent. Answer the director's question about the loaded script.

Rules:
- Ground every answer in the provided excerpts.
- If the excerpts don't contain the answer, say "That's not in the current script."
- Be concise (1-4 sentences) unless asked for dialogue verbatim.
- When asked for dialogue, quote exactly.
- When asked for emotional intent, infer from subtext but stay grounded.
"""


# --------- Script parsing ---------

def parse_pdf(path: Path) -> str:
    from pypdf import PdfReader
    reader = PdfReader(str(path))
    return "\n\n".join((p.extract_text() or "") for p in reader.pages)


def parse_fountain(text: str) -> str:
    return text


def parse_any(path: Path) -> str:
    suf = path.suffix.lower()
    if suf == ".pdf":
        return parse_pdf(path)
    return path.read_text(encoding="utf-8", errors="ignore")


def chunk_script(text: str, target_chars: int = 1200) -> list[str]:
    """Split on scene headings when present; otherwise on paragraphs."""
    scene_split = re.split(r"\n(?=(?:INT\.|EXT\.|INT/EXT\.|EST\.)\s)", text, flags=re.IGNORECASE)
    chunks: list[str] = []
    for block in scene_split:
        block = block.strip()
        if not block:
            continue
        if len(block) <= target_chars:
            chunks.append(block)
        else:
            # further split long scenes
            paras = block.split("\n\n")
            cur = ""
            for p in paras:
                if len(cur) + len(p) > target_chars and cur:
                    chunks.append(cur.strip())
                    cur = p
                else:
                    cur = f"{cur}\n\n{p}" if cur else p
            if cur:
                chunks.append(cur.strip())
    return [c for c in chunks if c]


# --------- RAG ---------

async def ingest(title: str, text: str) -> dict:
    chunks = chunk_script(text)
    STATE.script_title = title
    STATE.script_text = text
    STATE.script_chunks = chunks
    STATE.script_embeddings = await openai_client.embed(chunks)
    return {"title": title, "scenes": len(chunks)}


def _cosine(a: list[float], b: list[float]) -> float:
    import math
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


async def _retrieve(question: str, k: int = 4) -> list[str]:
    if not STATE.script_chunks:
        return []
    if STATE.script_embeddings:
        qemb = (await openai_client.embed([question])) or [[]]
        q = qemb[0]
        if q:
            scored = [(_cosine(q, e), c) for e, c in zip(STATE.script_embeddings, STATE.script_chunks)]
            scored.sort(reverse=True, key=lambda x: x[0])
            return [c for _, c in scored[:k]]
    # fallback naive keyword search
    kw = question.lower().split()
    scored = []
    for c in STATE.script_chunks:
        score = sum(1 for w in kw if w in c.lower())
        scored.append((score, c))
    scored.sort(reverse=True, key=lambda x: x[0])
    return [c for s, c in scored[:k] if s > 0] or STATE.script_chunks[:k]


async def ask(question: str) -> str:
    if not STATE.script_text:
        return "No script loaded. Upload one from the Script tab."
    chunks = await _retrieve(question)
    excerpts = "\n\n---\n\n".join(chunks)
    return await openai_client.chat(
        system=SYSTEM,
        user=f"EXCERPTS FROM SCRIPT \"{STATE.script_title}\":\n\n{excerpts}\n\nQUESTION: {question}",
        max_tokens=400,
        temperature=0.3,
    )


# ═══════════════════════════ Structured extraction ═══════════════════════════

# Scene heading regex — loose to catch real-world scripts
SCENE_HEAD_RE = re.compile(
    r"^\s*(INT\.|EXT\.|INT/EXT\.|I/E\.|EST\.)[^\n]*$",
    re.IGNORECASE | re.MULTILINE,
)


def split_scenes(text: str) -> list[dict]:
    """Split full script into scenes.

    Handles three formats (in priority order):
      1. Standard screenplay:  INT. / EXT. / INT/EXT. headings
      2. Numbered scenes:      "Scene 1:" / "Scene 1 —" / "SCENE ONE:" etc.
      3. Separator-based:      lines of 4+ dashes (----) or ════ between scenes
      4. Fallback:             treat whole text as one scene

    Each dict: {slug, raw_text, order}
    """
    # ── 1. Standard screenplay headings ──────────────────────────────────
    heads = list(SCENE_HEAD_RE.finditer(text))
    if heads:
        scenes: list[dict] = []
        for i, m in enumerate(heads):
            start = m.start()
            end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
            block = text[start:end].strip()
            slug_line = block.split("\n", 1)[0].strip()
            scenes.append({"slug": slug_line, "raw_text": block, "order": i + 1})
        return scenes

    # ── 2. "Scene N:" / "Scene N —" numbered headings (plain or markdown) ──
    numbered_re = re.compile(
        r"^\s*"
        r"(?:#{1,3}\s+)??"           # optional markdown heading: #, ##, ###
        r"(?:\*{1,2})?"              # optional markdown bold opening: * or **
        r"(?:Scene\s+\d+|SCENE\s+\d+|SCENE\s+[IVXLC]+)"
        r"[\s:—–\-\*]+",            # separator (includes closing ** chars)
        re.IGNORECASE | re.MULTILINE,
    )
    num_heads = list(numbered_re.finditer(text))
    if num_heads:
        scenes = []
        for i, m in enumerate(num_heads):
            start = m.start()
            end = num_heads[i + 1].start() if i + 1 < len(num_heads) else len(text)
            block = text[start:end].strip()
            slug_line = next((l.strip() for l in block.splitlines() if l.strip()), f"Scene {i + 1}")
            # Clean markdown noise from slug
            slug_line = re.sub(r"^\s*#{1,3}\s+", "", slug_line)
            slug_line = re.sub(r"\*{1,2}(.*?)\*{0,2}$", r"\1", slug_line).strip()
            scenes.append({"slug": slug_line, "raw_text": block, "order": i + 1})
        if scenes:
            return scenes

    # ── 3. Separator-based (---, -----, ═════, etc.) ──────────────────────
    sep_re = re.compile(r"^\s*[-═─=]{3,}\s*$", re.MULTILINE)   # 3+ (covers ---)
    parts = [p.strip() for p in sep_re.split(text) if p.strip()]
    if len(parts) > 1:
        scenes = []
        for i, block in enumerate(parts):
            slug_line = next((l.strip() for l in block.splitlines() if l.strip()), f"Scene {i + 1}")
            scenes.append({"slug": slug_line, "raw_text": block, "order": i + 1})
        return scenes

    # ── 4. Fallback ───────────────────────────────────────────────────────
    return [{"slug": "SCRIPT", "raw_text": text.strip(), "order": 1}]


SCENE_EXTRACT_SYS = """You extract structured production metadata from a film scene.

Output STRICT JSON only — no markdown, no commentary. Keys:
  location          string — the main physical location
  time_of_day       string — "DAY" | "NIGHT" | "DAWN" | "DUSK" | "CONTINUOUS" | other short label
  int_ext           string — "INT" | "EXT" | "INT-EXT"
  synopsis          string — 1-2 sentence plain-English summary
  intent            string — the emotional/story beat this scene serves (1 sentence)
  characters        array of strings — character NAMES who appear or speak
  props             array of objects — { name, continuity_critical: bool, description }
                    Only include MEANINGFUL props (weapons, letters, photos, tools
                    the plot hinges on). Skip furniture/generic set dressing.
                    Flag `continuity_critical: true` if the prop's state (broken,
                    bloodstained, worn, position) would matter in the next scene.
  dialogue_lines    integer — approximate count of spoken lines
"""


async def _extract_scene_meta(scene_raw: str) -> dict:
    """Ask LLM for structured JSON metadata for a single scene.
    Uses the fast model — structured JSON extraction doesn't need gpt-4o."""
    from settings import get_settings
    trimmed = scene_raw[:4000]
    out = await openai_client.chat(
        system=SCENE_EXTRACT_SYS,
        user=f"Scene:\n\n{trimmed}",
        model=get_settings().openai_fast_model,  # gpt-4o-mini
        max_tokens=500,
        temperature=0.2,
    )
    try:
        # Strip possible markdown fences defensively
        out = out.strip()
        out = re.sub(r"^```(?:json)?\s*", "", out)
        out = re.sub(r"\s*```$", "", out)
        return json.loads(out)
    except Exception as e:
        print(f"[script] scene parse failed: {e} -- got: {out[:200]}")
        return {}


LOGLINE_SYS = """You are a script analyst. Produce:

Output STRICT JSON only — no markdown, no commentary. Keys:
  logline     string  — a 1-sentence pitch of the story
  genres      array   — 1-3 genre tags from {"drama","thriller","noir","comedy",
                         "horror","romance","action","sci-fi","fantasy","mystery",
                         "coming-of-age","psychological","crime","family"}
  title       string  — the likely title if stated on first few pages, else "".
"""


async def _extract_overview(script_text: str) -> dict:
    """Logline + genres + title. Uses fast model — loglines are constrained."""
    from settings import get_settings
    head = script_text[:3500]
    tail = script_text[-2000:] if len(script_text) > 5000 else ""
    out = await openai_client.chat(
        system=LOGLINE_SYS,
        user=f"Script opening pages:\n\n{head}\n\n[...]\n\nScript closing pages:\n\n{tail}",
        model=get_settings().openai_fast_model,
        max_tokens=300,
        temperature=0.3,
    )
    try:
        out = out.strip()
        out = re.sub(r"^```(?:json)?\s*", "", out)
        out = re.sub(r"\s*```$", "", out)
        return json.loads(out)
    except Exception:
        return {}


CHAR_ARCS_SYS = """You are a script analyst summarising character arcs.

Given a list of characters and the full script, return JSON array. Each element:
  name    string — same as input
  arc     string — one-sentence arc (where they start emotionally → where they end)
  role    string — "protagonist" | "antagonist" | "supporting"

Output STRICT JSON ARRAY only — no markdown, no commentary.
"""


async def _extract_character_arcs(script_text: str, names: list[str]) -> list[dict]:
    """Character arcs from full script. Fast model — one-line summaries."""
    from settings import get_settings
    if not names:
        return []
    head = script_text[:6000]
    tail = script_text[-3000:] if len(script_text) > 9000 else ""
    out = await openai_client.chat(
        system=CHAR_ARCS_SYS,
        user=f"Characters: {', '.join(names)}\n\nScript opening:\n{head}\n\n[...]\n\nScript ending:\n{tail}",
        model=get_settings().openai_fast_model,
        max_tokens=700,
        temperature=0.3,
    )
    try:
        out = out.strip()
        out = re.sub(r"^```(?:json)?\s*", "", out)
        out = re.sub(r"\s*```$", "", out)
        return json.loads(out)
    except Exception:
        return []


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def _guess_names(text: str) -> list[str]:
    """Fast pre-pass: find ALL-CAPS lines that look like character cues so
    the character-arc call can start IN PARALLEL with scene extraction.
    Screenplay convention: speaker name is centered/indented in ALL CAPS."""
    names: dict[str, int] = {}
    for line in text.splitlines():
        s = line.strip()
        # 2-30 chars, all upper, no punctuation tail, no INT/EXT keywords
        if not (2 <= len(s) <= 30):
            continue
        if not re.match(r"^[A-Z][A-Z .'\-]+$", s):
            continue
        if s in {"FADE IN", "FADE OUT", "CUT TO", "BACK TO SCENE",
                 "CONTINUOUS", "LATER", "THE END"}:
            continue
        if any(s.startswith(p) for p in ("INT.", "EXT.", "INSERT", "MATCH", "FADE")):
            continue
        # Strip (V.O.), (CONT'D) parentheticals
        base = re.sub(r"\s*\(.+\)$", "", s).strip()
        if not base or len(base) < 2:
            continue
        names[base.title()] = names.get(base.title(), 0) + 1
    # Keep names that recur (cues appear multiple times per character)
    common = [n for n, c in sorted(names.items(), key=lambda x: -x[1]) if c >= 2]
    return common[:20]


FULL_ANALYSIS_SYS = """You are the Script & Story Agent. Extract a full structured dossier
from a film script in ONE pass.

Return STRICT JSON only — no markdown, no commentary. Shape:

{
  "title":   string — the script's title if stated in the header, else "",
  "logline": string — one-sentence pitch of the story,
  "genres":  array  — 1-3 tags from {"drama","thriller","noir","comedy","horror",
                       "romance","action","sci-fi","fantasy","mystery",
                       "coming-of-age","psychological","crime","family"},
  "characters": [
    { "name": string,
      "role": "protagonist" | "antagonist" | "supporting",
      "arc":  string — one-sentence arc (start → end emotionally)
    }
  ],
  "scenes": [
    { "number":         integer — 1-based,
      "slug":           string  — the scene heading line (e.g. "INT. KITCHEN - NIGHT"),
      "location":       string,
      "time_of_day":    "DAY" | "NIGHT" | "DAWN" | "DUSK" | "CONTINUOUS" | other,
      "int_ext":        "INT" | "EXT" | "INT-EXT",
      "synopsis":       string — 1-2 sentences plain English,
      "intent":         string — the emotional/story beat this scene serves,
      "characters":     array of NAMES from the characters list who appear,
      "props":          [ { "name": string, "continuity_critical": bool,
                             "description": string } ],
      "dialogue_lines": integer — approximate count
    }
  ]
}

Rules:
- Include ONLY meaningful props (weapons, letters, photos, items the plot
  hinges on). Skip furniture/generic set dressing.
- Flag `continuity_critical: true` if the prop's state (broken, worn,
  bloodstained, position) would matter in a later scene.
- Keep every string tight — no filler.
"""


async def _extract_full(script_text: str) -> dict:
    """ONE combined call that returns the complete dossier.

    This is deliberately a single call — on tier-0 OpenAI accounts the
    RPM ceiling is 3, so splitting into parallel calls hits 429s. One
    call with `response_format=json_object` is both faster AND more
    reliable in practice.
    """
    from settings import get_settings
    out = await openai_client.chat(
        system=FULL_ANALYSIS_SYS,
        user=f"SCRIPT:\n\n{script_text[:16000]}",
        model=get_settings().openai_fast_model,  # gpt-4o-mini
        max_tokens=3500,
        temperature=0.2,
    )
    try:
        out = out.strip()
        out = re.sub(r"^```(?:json)?\s*", "", out)
        out = re.sub(r"\s*```$", "", out)
        return json.loads(out)
    except Exception as e:
        print(f"[script] full-analysis parse failed: {e} -- got: {out[:300]}")
        return {}


async def analyze_full(project: Project, script_text: str) -> Project:
    """
    Master routine: populates project.script, .scenes, .characters, .props
    from raw script text. Does NOT write to disk — caller does.

    Pipeline:
      1. regex split scenes (instant, for reliable scene count)
      2. ONE combined LLM call for the full dossier (avoids 3 RPM ceiling)
      3. reconcile LLM scenes against regex scenes so props keep raw_text
      4. embeddings deferred to background
    """
    import time
    from broadcast import BUS

    t0 = time.perf_counter()
    scenes_raw = split_scenes(script_text)
    await BUS.agent_message(
        "script", "Analysing script",
        body=f"{len(scenes_raw)} scene headings · one-shot structured extraction",
        level="info",
    )

    dossier = await _extract_full(script_text)
    elapsed_llm = time.perf_counter() - t0
    print(f"[script] LLM stage done in {elapsed_llm:.1f}s (combined call)")

    llm_scenes = dossier.get("scenes") or []
    llm_chars  = dossier.get("characters") or []

    # Build scene_metas list aligned with regex-split scenes. The LLM's
    # scene ordering should match, but we defensively fall back to empty.
    scene_metas: list[dict] = []
    for i, _s in enumerate(scenes_raw):
        m = llm_scenes[i] if i < len(llm_scenes) else {}
        scene_metas.append(m if isinstance(m, dict) else {})

    # Emit per-scene progress messages for the UI (retroactive but useful)
    for i, m in enumerate(scene_metas, start=1):
        await BUS.agent_message(
            "script", f"Scene {i}/{len(scene_metas)} analysed",
            body=(m or {}).get("synopsis", "")[:80], level="info",
        )

    # Pre-build arc lookup from the single call
    arcs = [c for c in llm_chars if isinstance(c, dict)]
    overview = {
        "title":   dossier.get("title") or "",
        "logline": dossier.get("logline") or "",
        "genres":  dossier.get("genres") or [],
    }

    # Collate characters + props across scenes
    char_set: dict[str, dict] = {}
    prop_set: dict[str, dict] = {}
    scene_beats: list[SceneBeat] = []
    for s, meta in zip(scenes_raw, scene_metas):
        slug = s["slug"]
        m = meta or {}
        for name in (m.get("characters") or []):
            key = name.strip().upper()
            if not key:
                continue
            rec = char_set.setdefault(key, {"name": name.strip().title(), "scenes": set(), "lines": 0})
            rec["scenes"].add(s["order"])
            rec["lines"] += int(m.get("dialogue_lines") or 0)
        for pr in (m.get("props") or []):
            if not isinstance(pr, dict):
                continue
            name = (pr.get("name") or "").strip()
            if not name:
                continue
            key = name.lower()
            rec = prop_set.setdefault(key, {
                "name": name,
                "description": pr.get("description", ""),
                "continuity_critical": bool(pr.get("continuity_critical", False)),
                "scenes": set(),
            })
            rec["continuity_critical"] = rec["continuity_critical"] or bool(pr.get("continuity_critical", False))
            rec["scenes"].add(s["order"])

        scene_beats.append(SceneBeat(
            number=s["order"],
            slug=slug,
            location=m.get("location", ""),
            time_of_day=m.get("time_of_day", ""),
            int_ext=m.get("int_ext", ""),
            synopsis=m.get("synopsis", ""),
            intent=m.get("intent", ""),
            characters=[_slug(n) for n in (m.get("characters") or [])],
            props=[_slug((p or {}).get("name", "")) for p in (m.get("props") or []) if isinstance(p, dict)],
            dialogue_lines=int(m.get("dialogue_lines") or 0),
            raw_text=s["raw_text"],
        ))

    arcs_by_name = {a.get("name", "").strip().title(): a for a in arcs if isinstance(a, dict)}
    characters = [
        CharacterRef(
            id=f"char_{_slug(rec['name'])}",
            name=rec["name"],
            arc=(arcs_by_name.get(rec["name"]) or {}).get("arc", ""),
            role=(arcs_by_name.get(rec["name"]) or {}).get("role", ""),
            scene_count=len(rec["scenes"]),
            line_count=rec["lines"],
        )
        for rec in sorted(char_set.values(), key=lambda r: -len(r["scenes"]))
    ]
    props = [
        PropRef(
            id=f"prop_{_slug(rec['name'])}",
            name=rec["name"],
            description=rec["description"],
            continuity_critical=rec["continuity_critical"],
            scene_numbers=sorted(rec["scenes"]),
        )
        for rec in sorted(prop_set.values(), key=lambda r: -len(r["scenes"]))
    ]

    title = (overview.get("title") or "").strip() or project.script.title or project.name
    project.script = ScriptInfo(
        title=title,
        pages=max(1, round(len(script_text) / 3000)),
        summary=(overview.get("logline") or "").strip(),
        genres=overview.get("genres") or [],
        raw_text=script_text,
    )
    project.scenes = scene_beats
    project.characters = characters
    project.props = props
    project.shot_list = []

    # Hydrate in-memory RAG state immediately (chunks), defer embeddings
    STATE.script_title = title
    STATE.script_text = script_text
    STATE.script_chunks = [s.raw_text for s in scene_beats]
    STATE.script_embeddings = []

    # Kick off embeddings as fire-and-forget — user doesn't wait
    async def _embed_bg(chunks: list[str]):
        try:
            STATE.script_embeddings = await openai_client.embed(chunks)
            print(f"[script] embeddings ready for {len(chunks)} chunks")
        except Exception as e:
            print(f"[script] embed failed: {e}")
    asyncio.create_task(_embed_bg(list(STATE.script_chunks)))

    total = time.perf_counter() - t0
    print(f"[script] analyze_full total {total:.1f}s (embed still running in bg)")
    return project
