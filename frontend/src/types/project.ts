/**
 * TypeScript mirror of backend/project_store.py.
 * Keep in sync — shared over the wire.
 */

export interface CharacterRef {
  id: string;
  name: string;
  arc: string;
  scene_count: number;
  line_count: number;
  role: string;
}

export interface PropRef {
  id: string;
  name: string;
  description: string;
  continuity_critical: boolean;
  scene_numbers: number[];
}

export interface SceneBeat {
  number: number;
  slug: string;
  title: string;
  location: string;
  time_of_day: string;
  int_ext: string;
  synopsis: string;
  intent: string;
  characters: string[]; // slug ids, reference CharacterRef.id (minus "char_" prefix)
  props: string[];
  dialogue_lines: number;
  raw_text: string;
  status: SceneStatus;
  footage_frame_url: string;
  footage_filename: string;
  camera_slots: Record<string, { frame_url: string; filename: string }>;
  ai_suggestions: string[];
}

export type SceneStatus = 'pending' | 'shooting' | 'wrapped' | 'skipped';

export interface CanvasPosition {
  x: number;
  y: number;
}

export interface ShotPlan {
  id: string;
  scene_number: number;
  code: string;
  type: string;
  framing: string;
  lens_mm: number;
  camera_movement: string;
  description: string;
  notes: string;
  duration_s: number;
  status: string;
}

export interface StyleProfile {
  references: string[];
  palette_hex: string[];
  tone_adjectives: string[];
  lighting_style: string;
  framing_bias: string;
  lens_bias: string;
  tempo: string;
  mood_board_files: string[];
}

export interface ScriptInfo {
  title: string;
  pages: number;
  summary: string;
  genres: string[];
  raw_text: string;
}

export interface SessionState {
  active_scene_number: number | null;
  active_shot_id: string | null;
  reference_frame_path: string | null;
  view: 'board' | 'shoot';
  canvas_layout: Record<string, CanvasPosition>;
  canvas_zoom: number;
  canvas_pan_x: number;
  canvas_pan_y: number;
}

export interface Project {
  id: string;
  name: string;
  director_name: string;
  created_at: number;
  updated_at: number;
  status: 'draft' | 'ready' | 'shooting' | 'wrapped';
  script: ScriptInfo;
  characters: CharacterRef[];
  props: PropRef[];
  scenes: SceneBeat[];
  shot_list: ShotPlan[];
  style: StyleProfile;
  session: SessionState;
}

// ── Director's Brief — returned by POST /scenes/{n}/brief ──────────────────

export interface CreativeSuggestion {
  category: string;
  action: string;
  why: string;
}

export interface ContinuityIssue {
  type: string;
  detail: string;
  confidence: number;
}

export interface SceneBrief {
  scene_number: number;
  scene_slug: string;
  loading: boolean;
  creative: {
    verdict: string;
    one_liner: string;
    suggestions: CreativeSuggestion[];
    alternatives: string[];
  };
  continuity: {
    severity: 'none' | 'minor' | 'major';
    issues: ContinuityIssue[];
    summary: string;
  };
  vfx: {
    one_liner: string;
    color_grade?: { needs_work: boolean; direction: string };
    stabilization?: { needed: boolean; reason: string };
    green_screen?: { clean_separation: boolean; score: number; notes: string };
    tracking_points?: string[];
    masking_areas?: string[];
    compositing_hints?: string[];
  };
}

export interface ProjectSummary {
  id: string;
  name: string;
  director_name: string;
  script_title: string;
  scene_count: number;
  shot_count: number;
  status: string;
  updated_at: number;
}
