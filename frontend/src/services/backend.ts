import type { AgentMessage, SceneObject } from '../store/appStore';
import type { Project, ProjectSummary, StyleProfile } from '../types/project';

type AgentMsgHandler = (msg: Omit<AgentMessage, 'id' | 'ts'>) => void;
type SceneHandler = (objs: SceneObject[]) => void;

export class BackendClient {
  private ws: WebSocket | null = null;
  private agentMsgHandlers: AgentMsgHandler[] = [];
  private sceneHandlers: SceneHandler[] = [];
  private reconnectTimer: number | null = null;
  private httpBase: string;
  private wsBase: string;

  constructor(public readonly baseUrl: string) {
    this.httpBase = baseUrl.replace(/\/$/, '');
    this.wsBase = this.httpBase.replace(/^http/, 'ws');
  }

  async connect(): Promise<void> {
    const res = await fetch(`${this.httpBase}/health`);
    if (!res.ok) throw new Error('backend unhealthy');
    this.openSocket();
  }

  private openSocket() {
    try {
      this.ws = new WebSocket(`${this.wsBase}/ws/client`);
      this.ws.addEventListener('message', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'agent_message') {
            this.agentMsgHandlers.forEach((h) => h(data.message));
          } else if (data.type === 'scene_update') {
            this.sceneHandlers.forEach((h) => h(data.objects));
          }
        } catch {}
      });
      this.ws.addEventListener('close', () => {
        this.ws = null;
        this.scheduleReconnect();
      });
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, 3000);
  }

  onAgentMessage(h: AgentMsgHandler): () => void {
    this.agentMsgHandlers.push(h);
    return () => {
      const i = this.agentMsgHandlers.indexOf(h);
      if (i !== -1) this.agentMsgHandlers.splice(i, 1);
    };
  }
  onSceneUpdate(h: SceneHandler): () => void {
    this.sceneHandlers.push(h);
    return () => {
      const i = this.sceneHandlers.indexOf(h);
      if (i !== -1) this.sceneHandlers.splice(i, 1);
    };
  }

  async analyzeFrame(dataUrl: string, contextHint?: string) {
    const res = await fetch(`${this.httpBase}/api/vision/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, context: contextHint }),
    });
    if (!res.ok) throw new Error('analyzeFrame failed');
    return res.json();
  }

  async askDirector(question: string, frameDataUrl?: string) {
    const res = await fetch(`${this.httpBase}/api/orchestrator/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, frame: frameDataUrl }),
    });
    if (!res.ok) throw new Error('askDirector failed');
    return res.json() as Promise<{ answer: string; citations?: unknown[] }>;
  }

  async checkContinuity(current: string, reference?: string) {
    const res = await fetch(`${this.httpBase}/api/continuity/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current, reference }),
    });
    return res.json();
  }

  async creativeSuggest(frameDataUrl: string, contextHint?: string) {
    const res = await fetch(`${this.httpBase}/api/creative/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frame: frameDataUrl, context: contextHint }),
    });
    return res.json();
  }

  async uploadScript(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`${this.httpBase}/api/script/upload`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error('uploadScript failed');
    return res.json() as Promise<{ title: string; scenes: number }>;
  }

  async askScript(question: string) {
    const res = await fetch(`${this.httpBase}/api/script/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    return res.json() as Promise<{ answer: string }>;
  }

  async vfxAnalyze(frameDataUrl: string) {
    const res = await fetch(`${this.httpBase}/api/vfx/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frame: frameDataUrl }),
    });
    return res.json();
  }

  /** Grok Imagine — plate + director prompt → previs image payload. */
  async vfxImagine(frameDataUrl: string, prompt: string) {
    const res = await fetch(`${this.httpBase}/api/vfx/imagine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frame: frameDataUrl, prompt }),
    });
    return res.json() as Promise<{
      preview_data_url?: string;
      mime_type?: string;
      kind?: string;
      error?: string;
    }>;
  }

  async getDemoScene(scene?: string, opts?: { force?: boolean }) {
    const res = await fetch(`${this.httpBase}/api/demo/scene`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: scene ?? null, force: !!opts?.force }),
    });
    if (!res.ok) throw new Error(`getDemoScene failed: ${res.status}`);
    return res.json() as Promise<{
      scene: string;
      cache_key: string;
      angles: { id: string; label: string; description: string; framing: string; imageUrl: string }[];
      errors: string[];
    }>;
  }

  async generateMoodBoard(prompt: string) {
    const res = await fetch(`${this.httpBase}/api/creative/moodboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    return res.json() as Promise<{ images: string[] }>;
  }

  async generateStoryboard(sceneDescription: string, panels = 4) {
    const res = await fetch(`${this.httpBase}/api/creative/storyboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: sceneDescription, panels }),
    });
    return res.json() as Promise<{ panels: { caption: string; image: string }[] }>;
  }

  // ──────────────── Project (onboarding + session) ────────────────

  projectMoodBoardUrl(pid: string, filename: string) {
    return `${this.httpBase}/api/projects/${pid}/moodboard/${filename}`;
  }

  async listProjects() {
    const res = await fetch(`${this.httpBase}/api/projects`);
    if (!res.ok) throw new Error('listProjects failed');
    return res.json() as Promise<{ projects: ProjectSummary[]; current_id: string | null }>;
  }

  async createProject(name: string, directorName?: string) {
    const res = await fetch(`${this.httpBase}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, director_name: directorName ?? '' }),
    });
    if (!res.ok) throw new Error('createProject failed');
    return res.json() as Promise<Project>;
  }

  async getCurrentProject() {
    const res = await fetch(`${this.httpBase}/api/projects/current`);
    if (!res.ok) return null;
    const data = await res.json();
    return (data ?? null) as Project | null;
  }

  async activateProject(pid: string) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/activate`, { method: 'POST' });
    if (!res.ok) throw new Error('activateProject failed');
    return res.json();
  }

  async deleteProject(pid: string) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('deleteProject failed');
    return res.json();
  }

  /**
   * Upload script file — backend runs full structured analysis
   * (scenes, characters, props, intent) and returns the updated project.
   * This call is long-running (~30s for a 40-page script). No timeout.
   */
  async uploadProjectScript(pid: string, file: File) {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/script`, {
      method: 'POST',
      body: fd,
    });
    if (!res.ok) throw new Error('uploadProjectScript failed');
    return res.json() as Promise<Project>;
  }

  async draftShotList(pid: string) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/shot-list`, { method: 'POST' });
    if (!res.ok) throw new Error('draftShotList failed');
    return res.json() as Promise<Project>;
  }

  async uploadMoodBoard(pid: string, files: File[]) {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/style/moodboard`, {
      method: 'POST',
      body: fd,
    });
    if (!res.ok) throw new Error('uploadMoodBoard failed');
    return res.json() as Promise<StyleProfile>;
  }

  async setStyleTextRefs(pid: string, references: string[]) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/style/text-refs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ references }),
    });
    if (!res.ok) throw new Error('setStyleTextRefs failed');
    return res.json() as Promise<StyleProfile>;
  }

  async selectScene(pid: string, sceneNumber: number, shotId?: string) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/session/scene`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene_number: sceneNumber, shot_id: shotId ?? null }),
    });
    if (!res.ok) throw new Error('selectScene failed');
    return res.json();
  }

  async setView(pid: string, view: 'board' | 'shoot') {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/session/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ view }),
    });
    if (!res.ok) throw new Error('setView failed');
    return res.json();
  }

  async saveCanvas(
    pid: string,
    payload: {
      layout?: Record<string, { x: number; y: number }>;
      zoom?: number;
      pan_x?: number;
      pan_y?: number;
    },
  ) {
    const res = await fetch(`${this.httpBase}/api/projects/${pid}/session/canvas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('saveCanvas failed');
    return res.json();
  }

  async setSceneStatus(
    pid: string,
    sceneNumber: number,
    status: 'pending' | 'shooting' | 'wrapped' | 'skipped',
    conversation: Array<{ role: string; text: string }> = [],
  ): Promise<Project> {
    const res = await fetch(
      `${this.httpBase}/api/projects/${pid}/scenes/${sceneNumber}/status`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, conversation }),
      },
    );
    if (!res.ok) throw new Error('setSceneStatus failed');
    return res.json() as Promise<Project>;
  }

  async deleteScene(pid: string, sceneNumber: number): Promise<Project> {
    const res = await fetch(
      `${this.httpBase}/api/projects/${pid}/scenes/${sceneNumber}`,
      { method: 'DELETE' },
    );
    if (!res.ok) throw new Error('deleteScene failed');
    return res.json() as Promise<Project>;
  }

  async getSceneBrief(pid: string, sceneNumber: number): Promise<unknown> {
    const res = await fetch(
      `${this.httpBase}/api/projects/${pid}/scenes/${sceneNumber}/brief`,
      { method: 'POST' },
    );
    if (!res.ok) throw new Error('getSceneBrief failed');
    return res.json();
  }

  /** Ask the Creative Director to pick the best of the 3 generated angles
   *  for the current (or a specific) scene. Returns chosen_id/label/reasoning. */
  async pickBestAngle(body: {
    project_id?: string;
    scene_number?: number;
    intent?: string;
  }): Promise<unknown> {
    const res = await fetch(`${this.httpBase}/api/pick-best-angle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('pickBestAngle failed');
    return res.json();
  }

  async patchScene(
    pid: string,
    sceneNumber: number,
    patch: Partial<{
      title: string;
      slug: string;
      synopsis: string;
      intent: string;
      location: string;
    }>,
  ): Promise<Project> {
    const res = await fetch(
      `${this.httpBase}/api/projects/${pid}/scenes/${sceneNumber}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    );
    if (!res.ok) throw new Error('patchScene failed');
    return res.json() as Promise<Project>;
  }
}
