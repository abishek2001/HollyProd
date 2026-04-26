import { create } from 'zustand';
import { getConfig, type AppConfig } from '../services/config';
import { BackendClient } from '../services/backend';
import type { SceneAngle } from '../config/demoSources';
import type { Project, ProjectSummary, CanvasPosition, SceneBrief } from '../types/project';

export type AppView = 'board' | 'shoot';

export type AgentTabId = 'analysis' | 'creative' | 'continuity' | 'vfx' | 'script' | 'scene3d';

export interface AgentMessage {
  id: string;
  agent: AgentTabId | 'orchestrator' | 'director';
  ts: number;
  level: 'info' | 'suggest' | 'warn' | 'critical';
  title: string;
  body?: string;
  data?: Record<string, unknown>;
}

/** One bubble in the Director ↔ AI conversation transcript shown in the
 *  right rail. `interim` means the chunk is still being transcribed —
 *  it gets appended/replaced in place until `isFinal` flips on. */
export interface ConversationTurn {
  id: string;
  role: 'director' | 'ai';
  text: string;
  ts: number;
  interim: boolean;
}

/** One entry in the AGENT ACTIVITY log — shows connection events, tool
 *  dispatches, and agent verdicts in chronological order. */
export interface AgentActivityEntry {
  id: string;
  ts: number;
  /** `thought` = one specialist's output for the last director question. */
  kind: 'connection' | 'tool_call' | 'tool_result' | 'thought' | 'info' | 'warn';
  agent?: AgentTabId | 'orchestrator' | 'director';
  title: string;
  detail?: string;
  data?: Record<string, unknown>;
}

export interface Shot {
  id: string;
  label: string;
  sceneNumber?: string;
  takes: Take[];
  createdAt: number;
  bestTakeId?: string;
}

export interface Take {
  id: string;
  shotId: string;
  startedAt: number;
  endedAt?: number;
  rating?: number;
  thumbnailDataUrl?: string;
  notes?: string;
}

export interface SceneObject {
  id: string;
  kind: 'camera' | 'actor' | 'prop' | 'light';
  label: string;
  x: number;
  y: number;
  z: number;
  rotation?: number;
}

interface AppState {
  config: AppConfig | null;
  backend: BackendClient | null;
  isLive: boolean;
  activeTab: AgentTabId;
  messages: AgentMessage[];
  shots: Shot[];
  activeShotId: string | null;
  sceneObjects: SceneObject[];
  scriptLoaded: boolean;
  scriptTitle?: string;

  sceneAngles: SceneAngle[];
  sceneStatus: 'idle' | 'loading' | 'ready' | 'error';
  sceneDescription: string;
  sceneError?: string;

  /** Monotonically-incremented counter. Components that own the Gemini
   *  Live connection (CameraPanel) watch this and toggle live on change,
   *  so distant UI (e.g. the Siri orb in the right rail) can trigger
   *  voice engagement without holding a reference to those internals. */
  voiceToggleRequest: number;

  /** Current project + onboarding state. Project is null when the user
   *  hasn't created/opened one yet (first-launch path). */
  project: Project | null;
  projectList: ProjectSummary[];
  onboardingOpen: boolean;
  /** True while bootstrap resolves — suppresses the onboarding modal
   *  flash on launch when we know there's a current project to load. */
  projectBootstrapping: boolean;

  /** Top-level surface the director is currently on. The production
   *  board is the "home" view; the shoot surface (multi-angle + agents)
   *  opens when a specific scene is selected. */
  view: AppView;

  /** Director's Brief for the currently open scene — populated ONLY when
   *  the director explicitly asks (via voice tool call or the Refresh
   *  button), not auto-run when entering a scene. */
  sceneBrief: SceneBrief | null;

  /** Live conversation transcript between director and AI (Gemini Live). */
  conversation: ConversationTurn[];
  /** Chronological log of agent activity — connection, tool calls, verdicts. */
  agentActivity: AgentActivityEntry[];
  /** Which specialist agent is currently "active" (last one dispatched). */
  activeAgent: AgentTabId | 'orchestrator' | null;
  /** High-level status of the voice layer — drives the big pill under the orb. */
  voiceStatus: 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
  /** True while the director is actively recording (orb held down). */
  voiceRecording: boolean;
  /** Monotonic counter — CameraPanel watches this to call startRecording(). */
  voiceRecordStart: number;
  /** Monotonic counter — CameraPanel watches this to call stopRecording(). */
  voiceRecordStop: number;
  /** Quick-ask / external text → same pipeline as typed voice (orchestrator + TTS). */
  voiceSubmitRequest: number;
  pendingVoiceText: string;

  /** Optimistic in-memory canvas state — merged from project.session on
   *  load, edited locally on drag/zoom, persisted to backend debounced. */
  canvasLayout: Record<string, CanvasPosition>;
  canvasZoom: number;
  canvasPan: { x: number; y: number };

  setProject: (p: Project | null) => void;
  setProjectList: (list: ProjectSummary[]) => void;
  openOnboarding: () => void;
  closeOnboarding: () => void;
  refreshProjects: () => Promise<void>;

  /** Fetch the Director's Brief for the active scene (creative+continuity+vfx). */
  analyzeSceneForBrief: (sceneNumber: number) => Promise<void>;
  /** Open a specific scene's shoot surface. Persists to backend. */
  enterShoot: (sceneNumber: number) => Promise<void>;
  /** Return to the production board. Persists to backend. */
  returnToBoard: () => Promise<void>;
  /** Set a scene's production status (pending/shooting/wrapped/skipped).
   *  When wrapping, passes conversation history for cross-scene AI suggestions. */
  setSceneStatus: (sceneNumber: number, status: 'pending' | 'shooting' | 'wrapped' | 'skipped') => Promise<void>;
  /** Remove a scene from the project (board + shot list + canvas layout). */
  deleteScene: (sceneNumber: number) => Promise<void>;
  /** Rename a scene (title only, for now — slug stays as script-derived). */
  updateSceneTitle: (sceneNumber: number, title: string) => Promise<void>;
  /** Move a node on the canvas (local optimistic update). */
  setNodePosition: (sceneNumber: number, pos: CanvasPosition) => void;
  /** Viewport pan / zoom (local optimistic update). */
  setCanvasPan: (pan: { x: number; y: number }) => void;
  setCanvasZoom: (zoom: number) => void;
  /** Debounced persistence of canvas state to backend. */
  persistCanvas: () => void;

  bootstrap: () => Promise<void>;
  loadSceneAngles: (scene?: string, opts?: { force?: boolean }) => Promise<void>;
  setActiveTab: (id: AgentTabId) => void;
  setLive: (live: boolean) => void;
  requestVoiceToggle: () => void;
  addMessage: (msg: Omit<AgentMessage, 'id' | 'ts'>) => void;
  clearMessages: () => void;

  /** Append/merge a conversation turn. If the most recent turn is from
   *  the same role and still interim, we UPDATE it instead of pushing a
   *  new one — this gives the live-transcript "typing" feel. */
  appendConversation: (role: 'director' | 'ai', text: string, isFinal: boolean) => void;
  /** Push an entry onto the agent activity log. */
  pushAgentActivity: (entry: Omit<AgentActivityEntry, 'id' | 'ts'>) => void;
  /** Clear both conversation and activity (used when starting a new session). */
  clearTranscript: () => void;
  setActiveAgent: (a: AgentTabId | 'orchestrator' | null) => void;
  setVoiceStatus: (s: AppState['voiceStatus']) => void;
  /** Hold-to-record: orb PointerDown → start, PointerUp → stop. */
  startVoiceRecord: () => void;
  stopVoiceRecord: () => void;
  /** Send text through the live voice pipeline (conversation + orchestrator + TTS). */
  submitVoiceText: (text: string) => void;
  /** Ask the Creative Director to pick the best of the 3 generated angles. */
  pickBestAngle: (intent?: string) => Promise<unknown>;
  addShot: (label: string) => string;
  startTake: (shotId: string) => string;
  endTake: (takeId: string, rating?: number) => void;
  setBestTake: (shotId: string, takeId: string) => void;
  setSceneObjects: (objs: SceneObject[]) => void;
  setScriptLoaded: (v: boolean, title?: string) => void;
}

let idCounter = 0;
const nextId = (prefix: string) => `${prefix}_${Date.now()}_${++idCounter}`;

const CONV_LS = 'hollyprod:conversation:';
function convStorageKey(projectId: string, sceneNumber: number) {
  return `${CONV_LS}${projectId}:${sceneNumber}`;
}
function loadConversationFromStorage(projectId: string, sceneNumber: number): ConversationTurn[] {
  try {
    const raw = localStorage.getItem(convStorageKey(projectId, sceneNumber));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ConversationTurn[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function saveConversationToStorage(projectId: string, sceneNumber: number, turns: ConversationTurn[]) {
  try {
    localStorage.setItem(convStorageKey(projectId, sceneNumber), JSON.stringify(turns.slice(-80)));
  } catch {
    /* quota / private mode */
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  config: null,
  backend: null,
  isLive: false,
  activeTab: 'analysis',
  messages: [],
  shots: [],
  activeShotId: null,
  sceneObjects: [
    { id: 'cam-a', kind: 'camera', label: 'Cam A', x: 0, y: 0, z: -4 },
    { id: 'actor-1', kind: 'actor', label: 'Actor 1', x: -1, y: 0, z: 0 },
    { id: 'actor-2', kind: 'actor', label: 'Actor 2', x: 1, y: 0, z: 0.5 },
    { id: 'light-key', kind: 'light', label: 'Key', x: -2, y: 2, z: -2 },
  ],
  scriptLoaded: false,

  sceneAngles: [],
  sceneStatus: 'idle',
  sceneDescription: '',
  voiceToggleRequest: 0,

  project: null,
  projectList: [],
  onboardingOpen: false,
  projectBootstrapping: true,

  view: 'board',
  sceneBrief: null,
  canvasLayout: {},
  canvasZoom: 1,
  canvasPan: { x: 0, y: 0 },

  conversation: [],
  agentActivity: [],
  activeAgent: null,
  voiceStatus: 'idle',
  voiceRecording: false,
  voiceRecordStart: 0,
  voiceRecordStop: 0,
  voiceSubmitRequest: 0,
  pendingVoiceText: '',

  loadSceneAngles: async (scene?: string, opts?: { force?: boolean }) => {
    const { backend } = get();
    if (!backend) return;
    set({ sceneStatus: 'loading', sceneError: undefined });
    try {
      const res = await backend.getDemoScene(scene, opts);
      const angles: SceneAngle[] = res.angles.map((a) => ({
        id: a.id,
        label: a.label,
        description: a.description,
        framing: a.framing,
        imageUrl: a.imageUrl,
      }));
      set({
        sceneAngles: angles,
        sceneDescription: res.scene,
        sceneStatus: angles.length ? 'ready' : 'error',
        sceneError: angles.length ? undefined : (res.errors?.[0] ?? 'no angles returned'),
      });
      if (angles.length) {
        get().addMessage({
          agent: 'orchestrator',
          level: 'info',
          title: 'Scene angles generated',
          body: `3 cameras covering the same scene: ${angles.map((a) => a.label).join(' · ')}`,
        });
      } else {
        get().addMessage({
          agent: 'orchestrator',
          level: 'warn',
          title: 'Scene generation failed',
          body: res.errors?.join('; ') ?? 'unknown error',
        });
      }
    } catch (err) {
      set({ sceneStatus: 'error', sceneError: String(err) });
      get().addMessage({
        agent: 'orchestrator',
        level: 'warn',
        title: 'Scene generation failed',
        body: String(err),
      });
    }
  },

  bootstrap: async () => {
    const config = await getConfig();
    const backend = new BackendClient(config.backendUrl);
    set({ config, backend });

    backend.onAgentMessage((msg) => {
      get().addMessage(msg);
      // When the backend sends cross-scene AI suggestions, patch them onto the scene
      if (msg?.data && Array.isArray(msg.data.suggestions) && typeof msg.data.scene_number === 'number') {
        const { project } = get();
        if (project) {
          set({
            project: {
              ...project,
              scenes: project.scenes.map((s) =>
                s.number === (msg.data as { scene_number: number; suggestions: string[] }).scene_number
                  ? { ...s, ai_suggestions: (msg.data as { scene_number: number; suggestions: string[] }).suggestions }
                  : s,
              ),
            },
          });
        }
      }
    });

    backend.onSceneUpdate((objs) => {
      set({ sceneObjects: objs });
    });

    try {
      await backend.connect();
      get().addMessage({
        agent: 'orchestrator',
        level: 'info',
        title: 'Backend connected',
        body: `Agents online · Gemini ${config.hasGemini ? '✓' : '✗'} · OpenAI ${config.hasOpenAI ? '✓' : '✗'}`,
      });
    } catch (err) {
      get().addMessage({
        agent: 'orchestrator',
        level: 'warn',
        title: 'Backend offline',
        body: 'Start the Python backend with `npm run dev:backend`. UI is running in demo mode.',
      });
    }

    // Resume current project if one exists; otherwise open onboarding.
    try {
      const current = await backend.getCurrentProject();
      const listing = await backend.listProjects();
      const view = (current?.session?.view as AppView) || 'board';
      set({
        project: current,
        projectList: listing.projects,
        onboardingOpen: !current,
        projectBootstrapping: false,
        view,
        canvasLayout: current?.session?.canvas_layout || {},
        canvasZoom: current?.session?.canvas_zoom ?? 1,
        canvasPan: {
          x: current?.session?.canvas_pan_x ?? 0,
          y: current?.session?.canvas_pan_y ?? 0,
        },
      });
    } catch {
      set({ onboardingOpen: true, projectBootstrapping: false });
    }
  },

  setProject: (p) => {
    // Hydrate canvas state from the incoming project so switching
    // projects always resets the board to THAT project's saved layout.
    const view = (p?.session?.view as AppView) || 'board';
    set({
      project: p,
      view,
      canvasLayout: p?.session?.canvas_layout || {},
      canvasZoom: p?.session?.canvas_zoom ?? 1,
      canvasPan: {
        x: p?.session?.canvas_pan_x ?? 0,
        y: p?.session?.canvas_pan_y ?? 0,
      },
    });
  },
  setProjectList: (list) => set({ projectList: list }),
  openOnboarding: () => set({ onboardingOpen: true }),
  closeOnboarding: () => set({ onboardingOpen: false }),
  refreshProjects: async () => {
    const { backend } = get();
    if (!backend) return;
    try {
      const listing = await backend.listProjects();
      set({ projectList: listing.projects });
    } catch {}
  },

  analyzeSceneForBrief: async (sceneNumber: number) => {
    const { backend, project } = get();
    if (!backend || !project) return;
    // Set loading state immediately so the right rail shows a spinner
    set({
      sceneBrief: {
        scene_number: sceneNumber,
        scene_slug: project.scenes.find((s) => s.number === sceneNumber)?.slug ?? '',
        loading: true,
        creative: { verdict: 'workable', one_liner: '', suggestions: [], alternatives: [] },
        continuity: { severity: 'none', issues: [], summary: '' },
        vfx: { one_liner: '' },
      },
    });
    try {
      const brief = await backend.getSceneBrief(project.id, sceneNumber) as SceneBrief;
      set({ sceneBrief: { ...brief, loading: false } });
    } catch (err) {
      console.warn('[analyzeSceneForBrief] failed', err);
      set((s) => s.sceneBrief ? { sceneBrief: { ...s.sceneBrief, loading: false } } : {});
    }
  },

  enterShoot: async (sceneNumber: number) => {
    const { backend, project } = get();
    const restored =
      project ? loadConversationFromStorage(project.id, sceneNumber) : [];
    set({
      view: 'shoot',
      sceneBrief: null,
      conversation: restored,
      agentActivity: [],
      activeAgent: null,
    });
    if (!backend || !project) return;
    try {
      await backend.selectScene(project.id, sceneNumber);
      await backend.setView(project.id, 'shoot');
      set((s) => ({
        project: s.project
          ? {
              ...s.project,
              session: { ...s.project.session, active_scene_number: sceneNumber, view: 'shoot' },
            }
          : s.project,
      }));
    } catch (err) {
      console.warn('[enterShoot] failed to persist', err);
    }
  },

  returnToBoard: async () => {
    const { backend, project } = get();
    set({ view: 'board' });
    if (!backend || !project) return;
    try {
      await backend.setView(project.id, 'board');
      set((s) => ({
        project: s.project
          ? { ...s.project, session: { ...s.project.session, view: 'board' } }
          : s.project,
      }));
    } catch (err) {
      console.warn('[returnToBoard] failed to persist', err);
    }
  },

  setSceneStatus: async (sceneNumber, status) => {
    const { backend, project } = get();
    // Optimistic local update first — board feels instant
    if (project) {
      set({
        project: {
          ...project,
          scenes: project.scenes.map((s) =>
            s.number === sceneNumber ? { ...s, status } : s,
          ),
        },
      });
    }
    if (!backend || !project) return;
    try {
      // When wrapping a scene, pass the conversation so the backend can
      // generate cross-scene suggestions for the next scene
      const convoKey = `hollyprod:conversation:${project.id}:${sceneNumber}`;
      let conversation: Array<{ role: string; text: string }> = [];
      if (status === 'wrapped') {
        try {
          const stored = localStorage.getItem(convoKey);
          if (stored) {
            const parsed = JSON.parse(stored) as Array<{ role: string; text: string; id: string }>;
            conversation = parsed.map((t) => ({ role: t.role, text: t.text }));
          }
        } catch { /* ignore */ }
      }
      const fresh = await backend.setSceneStatus(project.id, sceneNumber, status, conversation);
      set({ project: fresh });
    } catch (err) {
      console.warn('[setSceneStatus] failed', err);
    }
  },

  deleteScene: async (sceneNumber) => {
    const { backend, project, canvasLayout } = get();
    if (!project) return;
    // Optimistic update — node disappears immediately
    const { [String(sceneNumber)]: _removed, ...restLayout } = canvasLayout;
    set({
      canvasLayout: restLayout,
      project: {
        ...project,
        scenes: project.scenes.filter((s) => s.number !== sceneNumber),
        shot_list: project.shot_list.filter((sh) => sh.scene_number !== sceneNumber),
      },
    });
    if (!backend) return;
    try {
      const fresh = await backend.deleteScene(project.id, sceneNumber);
      set({ project: fresh });
    } catch (err) {
      console.warn('[deleteScene] failed', err);
    }
  },

  updateSceneTitle: async (sceneNumber, title) => {
    const { backend, project } = get();
    if (!project) return;
    const trimmed = title.trim();
    // Optimistic — title field flips immediately so the input feels native
    set({
      project: {
        ...project,
        scenes: project.scenes.map((s) =>
          s.number === sceneNumber ? { ...s, title: trimmed } : s,
        ),
      },
    });
    if (!backend) return;
    try {
      const fresh = await backend.patchScene(project.id, sceneNumber, { title: trimmed });
      set({ project: fresh });
    } catch (err) {
      console.warn('[updateSceneTitle] failed', err);
    }
  },

  setNodePosition: (sceneNumber, pos) => {
    set((s) => ({
      canvasLayout: { ...s.canvasLayout, [String(sceneNumber)]: pos },
    }));
    get().persistCanvas();
  },

  setCanvasPan: (pan) => set({ canvasPan: pan }),
  setCanvasZoom: (zoom) => set({ canvasZoom: zoom }),
  persistCanvas: (() => {
    // Module-scoped debounce timer so rapid drags coalesce into one PUT.
    let t: number | null = null;
    return () => {
      if (t) window.clearTimeout(t);
      t = window.setTimeout(async () => {
        const { backend, project, canvasLayout, canvasZoom, canvasPan } = get();
        if (!backend || !project) return;
        try {
          await backend.saveCanvas(project.id, {
            layout: canvasLayout,
            zoom: canvasZoom,
            pan_x: canvasPan.x,
            pan_y: canvasPan.y,
          });
        } catch (err) {
          console.warn('[persistCanvas] failed', err);
        }
      }, 500);
    };
  })(),

  setActiveTab: (id) => set({ activeTab: id }),
  setLive: (live) => set({ isLive: live }),
  requestVoiceToggle: () => set((s) => ({ voiceToggleRequest: s.voiceToggleRequest + 1 })),

  addMessage: (msg) => set((s) => ({
    messages: [...s.messages, { ...msg, id: nextId('msg'), ts: Date.now() }].slice(-200),
  })),

  clearMessages: () => set({ messages: [] }),

  appendConversation: (role, text, isFinal) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) {
      if (isFinal) {
        set((s) => {
          const next = s.conversation.map((t, i) =>
            i === s.conversation.length - 1 && t.interim && t.role === role
              ? { ...t, interim: false }
              : t,
          );
          const pid = s.project?.id;
          const sn = s.project?.session?.active_scene_number;
          if (pid != null && sn != null) saveConversationToStorage(pid, sn, next);
          return { conversation: next };
        });
      }
      return;
    }
    set((s) => {
      const last = s.conversation[s.conversation.length - 1];
      let next: ConversationTurn[];
      if (last && last.role === role && last.interim) {
        const merged: ConversationTurn = {
          ...last,
          text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
          interim: !isFinal,
          ts: Date.now(),
        };
        next = [...s.conversation.slice(0, -1), merged].slice(-60);
      } else {
        const turn: ConversationTurn = {
          id: nextId('turn'),
          role,
          text: clean,
          ts: Date.now(),
          interim: !isFinal,
        };
        next = [...s.conversation, turn].slice(-60);
      }
      const pid = s.project?.id;
      const sn = s.project?.session?.active_scene_number;
      if (pid != null && sn != null) saveConversationToStorage(pid, sn, next);
      return { conversation: next };
    });
  },

  pushAgentActivity: (entry) => set((s) => ({
    agentActivity: [
      ...s.agentActivity,
      { ...entry, id: nextId('act'), ts: Date.now() },
    ].slice(-80),
  })),

  clearTranscript: () => set((s) => {
    const pid = s.project?.id;
    const sn = s.project?.session?.active_scene_number;
    if (pid != null && sn != null) {
      try { localStorage.removeItem(convStorageKey(pid, sn)); } catch {}
    }
    return { conversation: [], agentActivity: [], activeAgent: null };
  }),

  setActiveAgent: (a) => set({ activeAgent: a }),
  setVoiceStatus: (s) => set({ voiceStatus: s }),
  startVoiceRecord: () => set((s) => ({
    voiceRecording: true,
    voiceRecordStart: s.voiceRecordStart + 1,
    voiceStatus: 'listening',
  })),
  stopVoiceRecord: () => set((s) => ({
    voiceRecording: false,
    voiceRecordStop: s.voiceRecordStop + 1,
    voiceStatus: 'thinking',
  })),

  submitVoiceText: (text) => {
    const t = text.trim();
    if (!t) return;
    set((s) => ({
      pendingVoiceText: t,
      voiceSubmitRequest: s.voiceSubmitRequest + 1,
    }));
  },

  pickBestAngle: async (intent?: string) => {
    const { backend, project } = get();
    if (!backend) return { ok: false, error: 'backend not connected' };
    const sceneNumber = project?.session.active_scene_number ?? undefined;
    set({ activeAgent: 'creative' });
    try {
      const res = await backend.pickBestAngle({
        project_id: project?.id,
        scene_number: sceneNumber,
        intent,
      }) as { chosen_id?: string; chosen_label?: string; reasoning?: string };
      const pick = res.chosen_label ?? res.chosen_id ?? '—';
      const thinking = [res.reasoning, `Pick: ${pick}`].filter(Boolean).join('\n\n');
      get().pushAgentActivity({
        kind: 'thought',
        agent: 'creative',
        title: 'Creative Director',
        detail: thinking || `Pick: ${pick}`,
        data: res as Record<string, unknown>,
      });
      return res;
    } catch (err) {
      get().pushAgentActivity({
        kind: 'warn',
        agent: 'creative',
        title: 'Creative Director failed',
        detail: String(err),
      });
      return { ok: false, error: String(err) };
    }
  },

  addShot: (label) => {
    const shot: Shot = {
      id: nextId('shot'),
      label,
      takes: [],
      createdAt: Date.now(),
    };
    set((s) => ({ shots: [...s.shots, shot], activeShotId: shot.id }));
    return shot.id;
  },

  startTake: (shotId) => {
    const take: Take = { id: nextId('take'), shotId, startedAt: Date.now() };
    set((s) => ({
      shots: s.shots.map((sh) =>
        sh.id === shotId ? { ...sh, takes: [...sh.takes, take] } : sh
      ),
    }));
    return take.id;
  },

  endTake: (takeId, rating) => set((s) => ({
    shots: s.shots.map((sh) => ({
      ...sh,
      takes: sh.takes.map((t) => (t.id === takeId ? { ...t, endedAt: Date.now(), rating } : t)),
    })),
  })),

  setBestTake: (shotId, takeId) => set((s) => ({
    shots: s.shots.map((sh) => (sh.id === shotId ? { ...sh, bestTakeId: takeId } : sh)),
  })),

  setSceneObjects: (objs) => set({ sceneObjects: objs }),

  setScriptLoaded: (v, title) => set({ scriptLoaded: v, scriptTitle: title }),
}));
