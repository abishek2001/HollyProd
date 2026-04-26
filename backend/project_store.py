"""
Project store — single source of truth for the director's project.

Each project is a self-contained JSON document on disk that every agent
reads and writes. The active project is pointed to by `data/current.json`
so the server remembers which project to resume on next launch.

Design notes:
  - JSON, not SQLite: the whole project fits comfortably in one doc,
    we edit it in bursts, and "copy the file" is a valid export flow.
  - The Pydantic schema below is the canonical contract shared between
    backend agents and the frontend (mirrored in TS).
  - All ids are short, human-readable where possible (`char_maya`,
    `prop_revolver`, `shot_1A`) — debuggable in log tails.
"""
from __future__ import annotations

import json
import re
import time
import uuid
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, Field


# ──────────────── Locations ────────────────

DATA_DIR       = Path(__file__).resolve().parent / "data"
PROJECTS_DIR   = DATA_DIR / "projects"
MOODBOARD_DIR  = DATA_DIR / "moodboards"   # per-project subdirs
FOOTAGE_DIR    = DATA_DIR / "footage"       # per-project / per-scene frames
POINTER_FILE   = DATA_DIR / "current.json"


def _ensure_dirs() -> None:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    MOODBOARD_DIR.mkdir(parents=True, exist_ok=True)


# ──────────────── Schema ────────────────

class CharacterRef(BaseModel):
    id: str
    name: str
    arc: str = ""                      # one-line arc summary
    scene_count: int = 0
    line_count: int = 0
    role: str = ""                     # "protagonist", "antagonist", "supporting"


class PropRef(BaseModel):
    id: str
    name: str
    description: str = ""
    continuity_critical: bool = False  # script sup / continuity guardian cares
    scene_numbers: list[int] = Field(default_factory=list)


class SceneBeat(BaseModel):
    number: int                        # 1, 2, 3... in script order (stable id)
    slug: str                          # "INT. APARTMENT - NIGHT"
    title: str = ""                    # director-assigned nickname ("The Confession") — editable on the board
    location: str = ""
    time_of_day: str = ""              # NIGHT / DAY / DAWN / DUSK
    int_ext: str = ""                  # INT / EXT / INT-EXT
    synopsis: str = ""                 # 1-2 sentence summary
    intent: str = ""                   # emotional intent / beat
    characters: list[str] = Field(default_factory=list)  # character ids
    props: list[str] = Field(default_factory=list)       # prop ids
    dialogue_lines: int = 0
    raw_text: str = ""                 # the scene chunk, for RAG
    # Production board state — separate from narrative data so it can be
    # edited by the director on the canvas without re-running analysis.
    status: str = "pending"            # pending / shooting / wrapped / skipped
    # Director-uploaded footage — first frame extracted for AI analysis
    footage_frame_url: str = ""        # /api/projects/{pid}/scenes/{n}/footage-frame
    footage_filename: str = ""         # original filename for display
    # Per-camera-slot footage frames (A/B/C/D)
    camera_slots: dict = {}            # {"A": {"frame_url": "...", "filename": "..."}}
    # AI suggestions from previous scenes (cross-scene intelligence)
    ai_suggestions: list[str] = Field(default_factory=list)


class ShotPlan(BaseModel):
    id: str                            # "shot_1A"
    scene_number: int
    code: str                          # "1A", "1B"
    type: str                          # MASTER / OTS / CU / MCU / INSERT / POV / 2-SHOT
    framing: str                       # "Wide master of apartment"
    lens_mm: int = 50
    camera_movement: str = "static"    # static / push-in / pan / dolly / handheld / crane
    description: str = ""              # 1-sentence intent
    notes: str = ""
    duration_s: int = 3
    status: str = "planned"            # planned / shot / best / skipped


class StyleProfile(BaseModel):
    references: list[str] = Field(default_factory=list)       # text refs ("Fincher, Gone Girl")
    palette_hex: list[str] = Field(default_factory=list)
    tone_adjectives: list[str] = Field(default_factory=list)  # "cold", "melancholic"
    lighting_style: str = ""           # "low-key, hard shadows, motivated"
    framing_bias: str = ""             # "medium-close, shallow DOF"
    lens_bias: str = ""                # "50mm+, avoid wides"
    tempo: str = ""                    # "deliberate, long holds"
    mood_board_files: list[str] = Field(default_factory=list)  # filenames under moodboards/{project_id}/


class ScriptInfo(BaseModel):
    title: str = ""
    pages: int = 0
    summary: str = ""                  # logline
    genres: list[str] = Field(default_factory=list)
    raw_text: str = ""                 # full script, for RAG fallback


class CanvasPosition(BaseModel):
    x: float = 0
    y: float = 0


class SessionState(BaseModel):
    active_scene_number: Optional[int] = None
    active_shot_id: Optional[str] = None
    reference_frame_path: Optional[str] = None
    # Last view the director was on — "board" (production canvas) or
    # "shoot" (main multi-angle working surface). On reload we restore.
    view: str = "board"
    # Director's custom layout on the production board. Key = scene.number
    # (stringified). Default: auto-laid-out left-to-right on first render.
    canvas_layout: dict[str, CanvasPosition] = Field(default_factory=dict)
    canvas_zoom: float = 1.0
    canvas_pan_x: float = 0
    canvas_pan_y: float = 0


class Project(BaseModel):
    id: str
    name: str                          # user-facing project name
    director_name: str = ""
    created_at: float = 0
    updated_at: float = 0
    status: str = "draft"              # draft / ready / shooting / wrapped

    script: ScriptInfo = Field(default_factory=ScriptInfo)
    characters: list[CharacterRef] = Field(default_factory=list)
    props: list[PropRef]           = Field(default_factory=list)
    scenes: list[SceneBeat]        = Field(default_factory=list)
    shot_list: list[ShotPlan]      = Field(default_factory=list)
    style: StyleProfile            = Field(default_factory=StyleProfile)
    session: SessionState          = Field(default_factory=SessionState)


# ──────────────── Paths ────────────────

def project_path(project_id: str) -> Path:
    return PROJECTS_DIR / f"{project_id}.json"


def moodboard_dir(project_id: str) -> Path:
    d = MOODBOARD_DIR / project_id
    d.mkdir(parents=True, exist_ok=True)
    return d


# ──────────────── Project IO ────────────────

def _slugify(s: str) -> str:
    s = re.sub(r"[^\w\-]+", "_", s.strip().lower())
    return re.sub(r"_+", "_", s).strip("_") or "project"


def new_project_id(hint: str = "") -> str:
    """Generate a stable-ish id. If a name hint is given, slug it plus a short rand tail."""
    tail = uuid.uuid4().hex[:6]
    if hint:
        slug = _slugify(hint)[:32]
        return f"{slug}_{tail}"
    return f"prj_{tail}"


def save_project(p: Project) -> Project:
    _ensure_dirs()
    p.updated_at = time.time()
    project_path(p.id).write_text(p.model_dump_json(indent=2), encoding="utf-8")
    return p


def load_project(project_id: str) -> Optional[Project]:
    path = project_path(project_id)
    if not path.exists():
        return None
    try:
        return Project.model_validate_json(path.read_text(encoding="utf-8"))
    except Exception as e:
        print(f"[project_store] failed to load {project_id}: {e}")
        return None


def list_projects() -> list[dict]:
    """Lightweight summaries for a project picker."""
    _ensure_dirs()
    out: list[dict] = []
    for p in sorted(PROJECTS_DIR.glob("*.json"),
                    key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            out.append({
                "id": data.get("id"),
                "name": data.get("name"),
                "director_name": data.get("director_name"),
                "script_title": data.get("script", {}).get("title"),
                "scene_count": len(data.get("scenes") or []),
                "shot_count": len(data.get("shot_list") or []),
                "status": data.get("status"),
                "updated_at": data.get("updated_at"),
            })
        except Exception:
            continue
    return out


def create_project(name: str, director_name: str = "") -> Project:
    """Create and persist a fresh project shell."""
    p = Project(
        id=new_project_id(name),
        name=name or "Untitled Project",
        director_name=director_name or "",
        created_at=time.time(),
        updated_at=time.time(),
        status="draft",
    )
    return save_project(p)


def delete_project(project_id: str) -> bool:
    path = project_path(project_id)
    if not path.exists():
        return False
    path.unlink()
    # also blow away moodboard cache
    mb = moodboard_dir(project_id)
    for f in mb.glob("*"):
        try: f.unlink()
        except Exception: pass
    try: mb.rmdir()
    except Exception: pass
    # clear active pointer if needed
    if get_current_id() == project_id:
        set_current(None)
    return True


# ──────────────── Active-project pointer ────────────────

def get_current_id() -> Optional[str]:
    if not POINTER_FILE.exists():
        return None
    try:
        return json.loads(POINTER_FILE.read_text(encoding="utf-8")).get("id")
    except Exception:
        return None


def set_current(project_id: Optional[str]) -> None:
    _ensure_dirs()
    if project_id is None:
        POINTER_FILE.unlink(missing_ok=True)
        return
    POINTER_FILE.write_text(json.dumps({"id": project_id}), encoding="utf-8")


def get_current() -> Optional[Project]:
    cid = get_current_id()
    return load_project(cid) if cid else None


# ──────────────── Convenience mutators ────────────────

def update_project(project_id: str, mutate) -> Optional[Project]:
    """
    Load project, call `mutate(project)` (which modifies it in-place or returns
    a replacement), save and return it. Used by agents that write partial results.
    """
    p = load_project(project_id)
    if p is None:
        return None
    result = mutate(p)
    if isinstance(result, Project):
        p = result
    return save_project(p)
