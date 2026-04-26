import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Loader2, Maximize2, Minimize2, MoreHorizontal, Pin, PinOff,
  RefreshCw, Sparkles, Square, Mic, X as XIcon, Upload, AlertTriangle, ShieldAlert,
} from 'lucide-react';
// Pin/PinOff used inside tiles and menu — keep imports.
import { useAppStore } from '../store/appStore';
import { BrowserVoiceClient } from '../services/browserVoice';
import {
  DEMO_SHOTS,
  resolveImageUrl,
  resolveVideoUrl,
  type SceneAngle,
  type VideoSource,
} from '../config/demoSources';

/** One camera tile in the CCTV grid / pinned layout. */
type Tile = {
  key: string;           // 'A' | 'B' | 'C' | 'D'
  label: string;         // 'Wide Master'
  shortLabel: string;    // short role name used in CAM pill
  source: VideoSource;   // scene angle or demo stock
  imageUrl?: string;     // resolved (for scene)
};

export default function CameraPanel() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // One <img> ref per tile; populated via callback ref.
  const tileImgRefs = useRef<Record<string, HTMLImageElement | null>>({});

  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [takeId, setTakeId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // Per-slot camera footage — A/B/C/D
  const SLOTS = ['A', 'B', 'C', 'D'] as const;
  type Slot = typeof SLOTS[number];
  const [slotFrames, setSlotFrames] = useState<Record<Slot, string | null>>({ A: null, B: null, C: null, D: null });
  const [slotFilenames, setSlotFilenames] = useState<Record<Slot, string | null>>({ A: null, B: null, C: null, D: null });
  const [uploadingSlot, setUploadingSlot] = useState<Slot | null>(null);
  const slotInputRefs = useRef<Record<Slot, HTMLInputElement | null>>({ A: null, B: null, C: null, D: null });

  // ── DEMO: Scene 2 continuity error ───────────────────────────────────
  // Fires once when any slot in Scene 2 gets footage.
  const [demoContinuityState, setDemoContinuityState] = useState<'idle' | 'analysing' | 'error'>('idle');
  const [demoAnalysisProgress, setDemoAnalysisProgress] = useState(0);
  const demoContinuityFired = useRef(false);

  // When Quick Ask fires an "imagine"-style prompt without a pinned camera,
  // we pop this picker so the director explicitly chooses the feed.
  const [cameraPicker, setCameraPicker] = useState<{ pending: string } | null>(null);

  const voiceRef = useRef<BrowserVoiceClient | null>(null);
  // Refs mirror latest pinnedKey / liveKey so the voice client's frame
  // provider can pick the current tile at the moment the director speaks.
  const pinnedKeyRef = useRef<string | null>(null);
  const liveKeyRef = useRef<string | null>(null);

  const {
    config, backend, isLive, setLive, addMessage, addShot, activeShotId,
    startTake, endTake,
    sceneAngles, sceneStatus, sceneDescription, loadSceneAngles,
    voiceToggleRequest,
    appendConversation, pushAgentActivity, setActiveAgent, setVoiceStatus,
    voiceRecordStart, voiceRecordStop,
    voiceSubmitRequest, project,
  } = useAppStore();

  // ── Scene bootstrap ────────────────────────────────────────────────
  useEffect(() => {
    if (backend && sceneStatus === 'idle') loadSceneAngles();
  }, [backend, sceneStatus, loadSceneAngles]);

  // Auto-pin first uploaded slot
  useEffect(() => {
    const first = SLOTS.find(s => slotFrames[s]);
    if (first && !pinnedKey) setPinnedKey(first);
  }, [slotFrames]);

  // DEMO: trigger continuity analysis when footage lands in Scene 2
  useEffect(() => {
    if (demoContinuityFired.current) return;
    if (project?.session?.active_scene_number !== 2) return;
    const hasFootage = SLOTS.some(s => slotFrames[s]);
    if (!hasFootage) return;
    demoContinuityFired.current = true;
    setDemoContinuityState('analysing');
    setDemoAnalysisProgress(0);
    // Tick progress bar over 20 seconds
    const TOTAL_MS = 20000;
    const TICK_MS = 200;
    let elapsed = 0;
    const ticker = setInterval(() => {
      elapsed += TICK_MS;
      setDemoAnalysisProgress(Math.min((elapsed / TOTAL_MS) * 100, 100));
      if (elapsed >= TOTAL_MS) {
        clearInterval(ticker);
        setDemoContinuityState('error');
      }
    }, TICK_MS);
    return () => clearInterval(ticker);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotFrames, project?.session?.active_scene_number]);

  // ── Restore saved footage frames when entering a scene ─────────────
  // slotFrames is local state that resets on unmount. Re-hydrate from the
  // project's camera_slots so frames survive leaving + re-entering the playground.
  // ALWAYS reset to empty first so Scene 1 footage never bleeds into Scene 2.
  useEffect(() => {
    if (!project || !project.session?.active_scene_number) return;
    const emptySlots: Record<typeof SLOTS[number], string | null> = { A: null, B: null, C: null, D: null };
    const emptyNames: Record<typeof SLOTS[number], string | null> = { A: null, B: null, C: null, D: null };

    const scene = project.scenes.find(s => s.number === project.session.active_scene_number);
    if (scene?.camera_slots && config?.backendUrl) {
      for (const slot of SLOTS) {
        const data = (scene.camera_slots as Record<string, { frame_url?: string; filename?: string }>)[slot];
        if (data?.frame_url) {
          emptySlots[slot] = `${config.backendUrl}${data.frame_url}?t=${Date.now()}`;
          emptyNames[slot] = data.filename ?? null;
        }
      }
    }

    setSlotFrames(emptySlots);
    setSlotFilenames(emptyNames);
    setPinnedKey(null);  // reset selection too
    // Reset demo continuity state when leaving/entering a scene
    setDemoContinuityState('idle');
    setDemoAnalysisProgress(0);
    demoContinuityFired.current = false;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.session?.active_scene_number]);

  // ── Keyboard shortcuts ─────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setIsFullscreen((v) => !v);
      } else if (e.key === 'Escape') {
        if (isFullscreen) setIsFullscreen(false);
        else if (pinnedKey) setPinnedKey(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen, pinnedKey]);

  // ── Build tiles from camera slots ───────────────────────────────────
  // Real project: always 4 fixed slots (A/B/C/D); each shows upload zone or footage frame.
  // Demo mode (no project): fall back to AI angles + demo stock.
  const tiles = useMemo<Tile[]>(() => {
    if (project) {
      // Real project — 4 camera slots
      return SLOTS.map((slot) => ({
        key: slot,
        label: `Camera ${slot}`,
        shortLabel: `Cam ${slot}`,
        source: { kind: 'scene' as const, angle: { id: slot, label: `Camera ${slot}`, description: '', imageUrl: '' } },
        imageUrl: slotFrames[slot] ?? undefined,
      }));
    }

    // Demo mode — AI angles + demo stock
    const out: Tile[] = [];
    const roles = ['Wide Master', 'Medium OTS', 'Close-up'];
    const keys = ['A', 'B', 'C'];
    for (let i = 0; i < 3; i++) {
      const angle: SceneAngle | undefined = sceneAngles[i];
      if (!angle) continue;
      out.push({
        key: keys[i],
        label: angle.label.replace(/—/g, '·'),
        shortLabel: roles[i],
        source: { kind: 'scene', angle },
        imageUrl: resolveImageUrl(angle, config?.backendUrl),
      });
    }
    if (DEMO_SHOTS[0]) {
      out.push({
        key: 'D',
        label: 'Stock B-roll',
        shortLabel: 'B-roll',
        source: { kind: 'demo', shot: DEMO_SHOTS[0] },
      });
    }
    return out;
  }, [sceneAngles, config?.backendUrl, project, slotFrames]);

  // ── AI recommendation ──────────────────────────────────────────────
  // Heuristic for now: emotional/tense/intimate scenes → Close-up,
  // establishing/reveal → Wide, otherwise Medium OTS. Real product wires
  // this to the Creative agent's structured output.
  // ── Live key: which tile is selected for AI analysis ─────────────
  // In real project mode, only auto-select slots that actually have footage.
  // In demo mode, use scene-description heuristic.
  const recommendedKey = useMemo<string | null>(() => {
    if (project) {
      return SLOTS.find(s => slotFrames[s]) ?? null;
    }
    const s = (sceneDescription || '').toLowerCase();
    if (/close|emotional|tense|intimate|reaction|hesit|beat/.test(s)) return 'C';
    if (/wide|establish|master|reveal|location/.test(s)) return 'A';
    return 'C';
  }, [sceneDescription, project, slotFrames]);

  const liveKey = (pinnedKey ?? recommendedKey) as string | null;
  const liveTile = tiles.find((t) => t.key === liveKey) ?? tiles[0] ?? null;

  // Keep ref mirrors fresh so the voice-client frame provider always sees
  // the latest director intent (no stale closure).
  useEffect(() => { pinnedKeyRef.current = pinnedKey; }, [pinnedKey]);
  useEffect(() => { liveKeyRef.current = liveKey; }, [liveKey]);

  // ── Keep the hidden <video> fed when live tile is the stock shot ───
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (liveTile?.source.kind !== 'demo') {
      v.pause();
      v.removeAttribute('src');
      v.load();
      return;
    }
    const shot = liveTile.source.shot;
    const proxyUrl = resolveVideoUrl(shot, config?.backendUrl);
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.loop = false;
    v.preload = 'auto';
    const onLoaded = () => {
      try { v.currentTime = shot.startAt; } catch { /* noop */ }
      v.play().catch(() => {});
    };
    const onTime = () => { if (v.currentTime >= shot.endAt) v.currentTime = shot.startAt; };
    v.addEventListener('loadedmetadata', onLoaded);
    v.addEventListener('timeupdate', onTime);
    v.src = proxyUrl;
    v.load();
    return () => {
      v.removeEventListener('loadedmetadata', onLoaded);
      v.removeEventListener('timeupdate', onTime);
    };
  }, [liveTile?.source.kind, liveTile?.source.kind === 'demo' ? liveTile.source.shot.id : null, config?.backendUrl]);

  // ── Voice: engage / disengage (Browser Speech APIs → GPT-4o) ───────
  const startLive = async () => {
    // Do not clear conversation — history is persisted per scene and should
    // survive reconnecting the voice session.
    await voiceRef.current?.disconnect();
    voiceRef.current = null;
    setVoiceStatus('connecting');

    const client = new BrowserVoiceClient(config?.backendUrl);
    voiceRef.current = client;

    await client.connect({
      onInputTranscript: (t, isFinal) => {
        appendConversation('director', t, isFinal);
        if (isFinal) setVoiceStatus('thinking');
      },
      onOutputTranscript: (t, isFinal) => {
        appendConversation('ai', t, isFinal);
        setVoiceStatus(isFinal ? 'listening' : 'speaking');
      },
      onTurnComplete: () => setVoiceStatus('listening'),
      onToolCall: async (n, a) => dispatchToolCall(n, a),
      onError: (e) => {
        const msg = String(e);
        if (msg === 'RECORDING_TOO_SHORT' || msg === 'NO_SPEECH_DETECTED') return;
        pushAgentActivity({ kind: 'warn', agent: 'orchestrator', title: 'Voice', detail: msg });
      },
    });

    const src = currentFrameSource();
    if (src) client.attachVideo(src);

    // Let the voice client pull the selected tile's URL so the backend can
    // fetch the real plate on every request — no canvas, no CORS.
    client.setFrameProvider(async () => {
      const key = pinnedKeyRef.current ?? liveKeyRef.current ?? null;
      const url = plateUrlFor(key);
      if (url) return { plateUrl: url };
      const dataUrl = await plateDataUrlFor(key);
      return { frame: dataUrl };
    });

    // Tell the orchestrator which cameras have real footage so it never
    // hallucinates cameras the director hasn't uploaded.
    client.setCamerasProvider(() => SLOTS.filter(s => slotFrames[s] !== null));

    try {
      await client.attachMic();
    } catch (err) {
      pushAgentActivity({ kind: 'warn', agent: 'orchestrator', title: 'Mic blocked', detail: String(err) });
    }

    setLive(true);
    setVoiceStatus('listening');
  };

  const stopLive = async () => {
    await voiceRef.current?.disconnect();
    voiceRef.current = null;
    setLive(false);
    setVoiceStatus('idle');
  };

  // When the live tile changes, re-attach the voice client's frame source.
  useEffect(() => {
    if (!isLive) return;
    const src = currentFrameSource();
    if (src) voiceRef.current?.attachVideo(src);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, isLive, tiles.length]);

  // Remote voice-toggle trigger — the Siri orb in the right rail
  // Toggle live session (orb tap)
  const prevVoiceReq = useRef(0);
  useEffect(() => {
    if (voiceToggleRequest === 0) return;
    if (voiceToggleRequest === prevVoiceReq.current) return;
    prevVoiceReq.current = voiceToggleRequest;
    if (isLive) stopLive();
    else startLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceToggleRequest]);

  // Hold-to-record: start
  const prevRecordStart = useRef(0);
  useEffect(() => {
    if (voiceRecordStart === 0) return;
    if (voiceRecordStart === prevRecordStart.current) return;
    prevRecordStart.current = voiceRecordStart;
    if (!isLive) { startLive().then(() => voiceRef.current?.startRecording()); return; }
    voiceRef.current?.startRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceRecordStart]);

  // Hold-to-record: stop + send
  const prevRecordStop = useRef(0);
  useEffect(() => {
    if (voiceRecordStop === 0) return;
    if (voiceRecordStop === prevRecordStop.current) return;
    prevRecordStop.current = voiceRecordStop;
    void voiceRef.current?.stopRecording();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceRecordStop]);

  // Return the <img> / <video> element to sample for a given tile key.
  const frameSourceFor = (key: string | null): HTMLImageElement | HTMLVideoElement | null => {
    if (!key) return null;
    const tile = tiles.find((t) => t.key === key);
    if (!tile) return null;
    if (tile.source.kind === 'demo') return videoRef.current;
    return tileImgRefs.current[tile.key] ?? null;
  };

  // Return the plate URL for AI analysis — uses the pinned/active slot's footage.
  const plateUrlFor = (key: string | null): string => {
    const slot = (key as typeof SLOTS[number] | null);
    if (slot && project && slotFrames[slot as typeof SLOTS[number]]) {
      return `${config?.backendUrl ?? ''}/api/projects/${project.id}/scenes/${project.session.active_scene_number}/camera/${slot}/frame`;
    }
    // Demo/AI-angle tiles: use the image URL directly
    const tile = tiles.find((t) => t.key === key);
    if (tile?.imageUrl) return tile.imageUrl;
    return '';
  };

  // Fetch the actual plate bytes for a tile as a data-url. We avoid canvas
  // sampling for scene <img> tiles because cached cross-origin loads can
  // taint the canvas. For the demo <video> tile the canvas path works
  // because the <video> element has crossOrigin='anonymous'.
  const plateDataUrlFor = async (key: string | null): Promise<string> => {
    if (!key) return '';
    const tile = tiles.find((t) => t.key === key);
    if (!tile) return '';
    // Scene images: let the backend fetch, nothing to do here (plateUrlFor handles it).
    // Only needed for demo <video> tiles where we must canvas-capture.
    if (tile.source.kind !== 'demo') return '';
    // Demo/video tile: sample live from the <video> element.
    const v = videoRef.current;
    if (!v) return '';
    try {
      const c = document.createElement('canvas');
      c.width = 1280; c.height = 720;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(v, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    } catch (err) {
      console.error('[CameraPanel] plateDataUrlFor: canvas capture failed', err);
      return '';
    }
  };

  // Actually send a Quick Ask. For imagine-style asks we send the tile's URL
  // so the backend fetches the plate directly — zero browser CORS involved.
  const sendTextWithFrame = async (text: string, sourceKey: string | null) => {
    if (!voiceRef.current?.isConnected) {
      await startLive();
    }
    const needsPlate = /\b(imagin\w*|previs\w*|visuali[sz]\w*)\b|what would (it|this|that) look like|\b(add|place|put|drop)\s+(a|an|the|some)\b/i.test(text);
    if (needsPlate) {
      const key = sourceKey ?? liveKey ?? null;
      const url = plateUrlFor(key);
      const dataUrl = url ? '' : await plateDataUrlFor(key); // fallback for video tiles
      console.log('[CameraPanel] imagine: plate_url=', url || '(none, using dataUrl bytes=' + dataUrl.length + ')');
      await voiceRef.current?.sendTextWithFrame(text, dataUrl, url || undefined);
      return;
    }
    // Non-imagine asks: the in-browser canvas path is fine.
    const src = frameSourceFor(sourceKey) ?? currentFrameSource();
    if (src) voiceRef.current?.attachVideo(src);
    if (src instanceof HTMLImageElement && !src.complete) {
      await new Promise<void>((resolve) => {
        const done = () => { src.removeEventListener('load', done); resolve(); };
        src.addEventListener('load', done);
        setTimeout(done, 500);
      });
    }
    await voiceRef.current?.sendText(text);
  };

  // Quick-ask / submitVoiceText from RightRail
  const prevVoiceSubmit = useRef(0);
  useEffect(() => {
    if (voiceSubmitRequest === 0) return;
    if (voiceSubmitRequest === prevVoiceSubmit.current) return;
    prevVoiceSubmit.current = voiceSubmitRequest;
    const text = useAppStore.getState().pendingVoiceText.trim();
    if (!text) return;

    // "imagine"-style asks need an explicit plate — if no camera is pinned
    // and there are multiple feeds, ask the director which one to use.
    const needsExplicitCamera = /\b(imagine|previs|visualize|visualise)\b/i.test(text);
    if (needsExplicitCamera && !pinnedKey && tiles.length > 1) {
      setCameraPicker({ pending: text });
      return;
    }

    void sendTextWithFrame(text, pinnedKey ?? liveKey ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceSubmitRequest]);

  const currentFrameSource = (): HTMLImageElement | HTMLVideoElement | null => {
    if (!liveTile) return null;
    if (liveTile.source.kind === 'demo') return videoRef.current;
    return tileImgRefs.current[liveTile.key] ?? null;
  };

  const dispatchToolCall = async (name: string, args: Record<string, unknown>) => {
    // Map agent/tool name → (human label, agent id)
    // This handles BOTH Gemini-style tool names and the orchestrator's
    // `agents_used[].name` values that the BrowserVoiceClient emits.
    const toolMeta: Record<string, { title: string; agent: 'analysis' | 'continuity' | 'creative' | 'script' | 'vfx' | 'orchestrator' }> = {
      // orchestrator agents_used names (new path)
      vision:           { title: 'Vision analysis',                    agent: 'analysis' },
      continuity:       { title: 'Continuity check',                   agent: 'continuity' },
      creative:         { title: 'Creative Director',                  agent: 'creative' },
      script:           { title: 'Script & Story lookup',              agent: 'script' },
      vfx:              { title: 'VFX / Post analysis',                agent: 'vfx' },
      vfx_imagine:      { title: 'Scene reimagined',                    agent: 'vfx' },
      pick_best_angle:  { title: 'Creative Director — best angle',     agent: 'creative' },
      // legacy direct tool names (kept for any future use)
      analyze_frame:    { title: 'Vision analysis',                    agent: 'analysis' },
      check_continuity: { title: 'Continuity check',                   agent: 'continuity' },
      creative_suggest: { title: 'Creative Director',                  agent: 'creative' },
      script_lookup:    { title: 'Script & Story lookup',              agent: 'script' },
      vfx_analyze:      { title: 'VFX / Post analysis',                agent: 'vfx' },
    };

    const meta = toolMeta[name];
    if (meta) {
      setActiveAgent(meta.agent);
      const summary = summarizeAgentResult(name, args);
      const agentLabel = agentDisplayName(name);
      const thinking = [summary.detail, summary.title].filter(Boolean).join('\n\n') || '—';
      pushAgentActivity({
        kind: 'thought',
        agent: meta.agent,
        title: agentLabel,
        detail: thinking,
        data: typeof args === 'object' && args ? args : undefined,
      });
    }
    return args;
  };

  const captureFrame = () => {
    const src = currentFrameSource();
    if (!src) return '';
    const c = document.createElement('canvas');
    c.width = 1280; c.height = 720;
    const ctx = c.getContext('2d'); if (!ctx) return '';
    try {
      ctx.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    } catch {
      return '';
    }
  };

  const analyzeOnce = async () => {
    if (!backend || !liveTile) return;
    const frame = captureFrame();
    if (!frame) return;
    addMessage({ agent: 'analysis', level: 'info', title: `Analyzing ${liveTile.label}…` });
    try {
      await backend.analyzeFrame(frame, liveTile.label);
      await backend.creativeSuggest(frame, liveTile.label);
    } catch (err) {
      addMessage({ agent: 'orchestrator', level: 'warn', title: 'Analyze failed', body: String(err) });
    }
  };

  const uploadSlotFootage = async (slot: typeof SLOTS[number], file: File) => {
    if (!backend || !project || !project.session.active_scene_number) {
      pushAgentActivity({ kind: 'warn', agent: 'orchestrator', title: 'No scene selected', detail: 'Open a scene from the board first.' });
      return;
    }
    setUploadingSlot(slot);
    setSlotFilenames(prev => ({ ...prev, [slot]: file.name }));
    pushAgentActivity({ kind: 'thought', agent: 'analysis', title: `Camera ${slot} — processing`, detail: `Extracting first frame from ${file.name}…` });
    try {
      const sceneNum = project.session.active_scene_number;
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(
        `${config?.backendUrl}/api/projects/${project.id}/scenes/${sceneNum}/camera/${slot}/footage`,
        { method: 'POST', body: fd },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const data = await res.json() as { frame_data_url: string; filename: string };
      setSlotFrames(prev => ({ ...prev, [slot]: data.frame_data_url }));
      setSlotFilenames(prev => ({ ...prev, [slot]: data.filename }));
      // Auto-pin the newly uploaded slot
      setPinnedKey(slot);
      pushAgentActivity({
        kind: 'thought', agent: 'analysis',
        title: `Camera ${slot} ready`,
        detail: `First frame from "${data.filename}" loaded. Ask anything — imagine, continuity, VFX.`,
      });
    } catch (err) {
      pushAgentActivity({ kind: 'warn', agent: 'orchestrator', title: `Camera ${slot} upload failed`, detail: String(err) });
    } finally {
      setUploadingSlot(null);
    }
  };

  const toggleRecord = () => {
    if (!recording && liveTile) {
      const shotId = activeShotId ?? addShot(liveTile.label);
      const tId = startTake(shotId);
      setTakeId(tId);
      setRecording(true);
    } else {
      if (takeId) endTake(takeId);
      setRecording(false);
      setTakeId(null);
    }
  };

  const isSceneLoading = sceneStatus === 'loading' && !project && tiles.every(t => !t.imageUrl);
  // Show upload zones only when this is a real project
  const isRealProject = !!project;

  // ── Render ─────────────────────────────────────────────────────────
  return (
    <div className="panel flex-1 flex flex-col min-h-0 overflow-hidden">
      <div
        ref={stageRef}
        className={
          isFullscreen
            ? 'fixed inset-0 z-[100] bg-stage-950 overflow-hidden'
            : 'relative flex-1 bg-stage-950 overflow-hidden rounded-2xl'
        }
      >
        {/* Loading state */}
        {isSceneLoading && (
          <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 text-stage-300 bg-stage-950">
            <Loader2 size={40} className="animate-spin text-accent-violet-bright" />
            <div className="text-sm font-medium">Generating scene previs…</div>
            <div className="text-xs text-stage-500 max-w-md text-center px-4">
              Creating AI reference frames for this scene.
            </div>
          </div>
        )}

        {/* Grid vs Pinned layout */}
        {pinnedKey ? (
          <PinnedLayout
            tiles={tiles}
            pinnedKey={pinnedKey}
            recommendedKey={recommendedKey}
            liveKey={liveKey}
            onPickTile={(k) => setPinnedKey(k)}
            onUnpin={() => setPinnedKey(null)}
            tileImgRefs={tileImgRefs}
            sceneDescription={sceneDescription}
            recording={recording}
            onUpload={isRealProject ? (key) => slotInputRefs.current[key as typeof SLOTS[number]]?.click() : undefined}
          />
        ) : (
          <GridLayout
            tiles={tiles}
            recommendedKey={recommendedKey}
            liveKey={liveKey}
            onPickTile={(k) => setPinnedKey(k)}
            tileImgRefs={tileImgRefs}
            onUpload={isRealProject ? (key) => slotInputRefs.current[key as typeof SLOTS[number]]?.click() : undefined}
          />
        )}

        {/* Hidden video for stock feed */}
        <video ref={videoRef} autoPlay muted playsInline className="hidden" />

        {/* ── Floating action row (top-right) — minimal icon-only ── */}
        <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
          {/* Subtle LIVE indicator (only visible when active) */}
          {isLive && (
            <div className="h-8 pl-2 pr-3 rounded-full flex items-center gap-2 bg-accent-rose/15 border border-accent-rose/40 backdrop-blur-md">
              <span className="rec-pulse" />
              <span className="text-[10px] font-semibold tracking-wider uppercase text-accent-rose">Live</span>
            </div>
          )}

          <button
            onClick={() => setIsFullscreen((v) => !v)}
            className="h-8 w-8 rounded-lg flex items-center justify-center bg-black/50 hover:bg-black/70 backdrop-blur-md border border-white/[0.10] text-stage-200 hover:text-stage-100 transition-colors"
            title={isFullscreen ? 'Exit fullscreen (F)' : 'Expand (F)'}
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>

          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="h-8 w-8 rounded-lg flex items-center justify-center bg-black/50 hover:bg-black/70 backdrop-blur-md border border-white/[0.10] text-stage-200 hover:text-stage-100 transition-colors"
              title="More options"
            >
              <MoreHorizontal size={13} />
            </button>
            {menuOpen && (
              <div
                className="absolute top-10 right-0 w-56 rounded-lg bg-stage-900/95 backdrop-blur-xl border border-white/[0.08] shadow-card overflow-hidden"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <button
                  onClick={() => { setMenuOpen(false); isLive ? stopLive() : startLive(); }}
                  className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 text-stage-200 hover:bg-white/[0.04]"
                >
                  {isLive
                    ? <><Square size={13} className="text-accent-rose" /> <span>Disengage AI Director</span></>
                    : <><Mic size={13} /> <span>Engage AI Director</span></>}
                </button>
                <button
                  onClick={() => { setMenuOpen(false); analyzeOnce(); }}
                  className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 text-stage-200 hover:bg-white/[0.04]"
                >
                  <Sparkles size={13} />
                  <span>Analyze current frame</span>
                </button>
                <div className="h-px bg-white/[0.06]" />
                <button
                  onClick={() => { setMenuOpen(false); loadSceneAngles(undefined, { force: true }); }}
                  disabled={sceneStatus === 'loading'}
                  className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 text-stage-200 hover:bg-white/[0.04] disabled:opacity-40"
                >
                  {sceneStatus === 'loading'
                    ? <Loader2 size={13} className="animate-spin" />
                    : <RefreshCw size={13} />}
                  <span>Regenerate scene</span>
                </button>
                {pinnedKey && (
                  <button
                    onClick={() => { setMenuOpen(false); setPinnedKey(null); }}
                    className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 text-stage-200 hover:bg-white/[0.04]"
                  >
                    <PinOff size={13} />
                    <span>Back to grid (Esc)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ── Floating Take button (bottom-right) ── */}
      </div>

      {/* Per-slot hidden file inputs */}
      {SLOTS.map(slot => (
        <input
          key={slot}
          ref={(el) => { slotInputRefs.current[slot] = el; }}
          type="file"
          accept="video/*,image/*,.mp4,.mov,.avi,.mkv,.webm"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadSlotFootage(slot, f);
            e.target.value = '';
          }}
        />
      ))}

      {/* Upload in progress indicator */}
      {uploadingSlot && (
        <div className="absolute bottom-3 left-3 z-30 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/70 backdrop-blur-md border border-accent-sky/40 text-[10px] text-accent-sky">
          <Loader2 size={10} className="animate-spin" />
          <span className="font-semibold">Camera {uploadingSlot} — processing…</span>
          <span className="text-white/40">·</span>
          <span className="text-white/50 max-w-[120px] truncate">{slotFilenames[uploadingSlot]}</span>
        </div>
      )}

      {cameraPicker && (
        <CameraPickerModal
          tiles={tiles}
          recommendedKey={recommendedKey}
          pendingText={cameraPicker.pending}
          onCancel={() => setCameraPicker(null)}
          onPick={(key) => {
            setPinnedKey(key);
            const text = cameraPicker.pending;
            setCameraPicker(null);
            setTimeout(() => { void sendTextWithFrame(text, key); }, 50);
          }}
          onUseRecommended={() => {
            const text = cameraPicker.pending;
            setCameraPicker(null);
            void sendTextWithFrame(text, recommendedKey);
          }}
        />
      )}

      {/* ── DEMO: Scene 2 Continuity Analysis Overlay ─────────────────── */}
      {demoContinuityState === 'analysing' && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/85 backdrop-blur-md rounded-2xl">
          {/* Pulsing scanner ring */}
          <div className="relative flex items-center justify-center mb-6">
            <div className="absolute w-24 h-24 rounded-full border-2 border-accent-sky/30 animate-ping" />
            <div className="absolute w-16 h-16 rounded-full border border-accent-sky/50 animate-pulse" />
            <div className="w-10 h-10 rounded-full bg-accent-sky/20 border border-accent-sky flex items-center justify-center">
              <Sparkles size={18} className="text-accent-sky animate-pulse" />
            </div>
          </div>
          <p className="text-white font-semibold text-sm tracking-widest uppercase mb-1">Analysing footage</p>
          <p className="text-white/50 text-[11px] mb-5">Checking continuity across scenes…</p>
          {/* Progress bar */}
          <div className="w-48 h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-accent-sky to-blue-400 rounded-full transition-all duration-200"
              style={{ width: `${demoAnalysisProgress}%` }}
            />
          </div>
          <p className="text-white/30 text-[10px] mt-2">{Math.round(demoAnalysisProgress)}%</p>
        </div>
      )}

      {/* ── DEMO: Scene 2 Continuity Error Card ───────────────────────── */}
      {demoContinuityState === 'error' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md rounded-2xl p-4">
          <div className="w-full max-w-sm bg-[#1a0a0a] border border-red-500/60 rounded-2xl overflow-hidden shadow-[0_0_40px_rgba(239,68,68,0.25)]">
            {/* Header */}
            <div className="flex items-center gap-2.5 px-4 py-3 bg-red-500/15 border-b border-red-500/30">
              <ShieldAlert size={16} className="text-red-400 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-red-300 font-bold text-xs tracking-widest uppercase">Continuity Error Detected</p>
                <p className="text-red-400/70 text-[10px] mt-0.5">Scene 1 → Scene 2 · Wardrobe mismatch</p>
              </div>
              <button
                type="button"
                onClick={() => setDemoContinuityState('idle')}
                className="text-white/30 hover:text-white/80 transition-colors"
              >
                <XIcon size={14} />
              </button>
            </div>

            {/* Alert banner */}
            <div className="flex items-center gap-2 mx-4 mt-3 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30">
              <AlertTriangle size={13} className="text-red-400 shrink-0" />
              <p className="text-red-300 text-[11px] font-medium">
                Different colour dress — wardrobe continuity broken
              </p>
            </div>

            {/* Frame comparison */}
            <div className="px-4 pt-3 pb-2">
              <p className="text-white/40 text-[10px] uppercase tracking-widest mb-2">Visual Comparison</p>
              <div className="grid grid-cols-2 gap-2">
                {/* Scene 1 frame */}
                <div className="relative rounded-lg overflow-hidden border border-white/10 bg-black aspect-video flex items-center justify-center">
                  {(() => {
                    const s1 = project?.scenes.find(s => s.number === 1);
                    const s1SlotA = s1?.camera_slots?.['A'];
                    const s1Url = s1SlotA?.frame_url
                      ? `${config?.backendUrl}${s1SlotA.frame_url}`
                      : null;
                    return s1Url
                      ? <img src={s1Url} alt="Scene 1" className="w-full h-full object-cover" />
                      : <span className="text-white/20 text-[9px] text-center px-2">Scene 1 frame</span>;
                  })()}
                  <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 border border-white/10 text-[8px] text-white/60 font-semibold uppercase tracking-wider">Scene 1</div>
                  <div className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/60 border border-white/15 text-[8px] font-bold text-white/80">Black dress</div>
                </div>
                {/* Scene 2 frame */}
                <div className="relative rounded-lg overflow-hidden border border-red-500/40 bg-black aspect-video flex items-center justify-center">
                  {(() => {
                    const firstFilledSlot = SLOTS.find(s => slotFrames[s]);
                    const frameUrl = firstFilledSlot ? slotFrames[firstFilledSlot] : null;
                    return frameUrl
                      ? <img src={frameUrl} alt="Scene 2" className="w-full h-full object-cover" />
                      : <span className="text-white/20 text-[9px] text-center px-2">Scene 2 frame</span>;
                  })()}
                  <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 border border-white/10 text-[8px] text-white/60 font-semibold uppercase tracking-wider">Scene 2</div>
                  <div className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-red-900/80 border border-red-500/40 text-[8px] font-bold text-red-300">White dress</div>
                </div>
              </div>
            </div>

            {/* Instruction */}
            <div className="px-4 pt-1 pb-4">
              <p className="text-white/35 text-[10px] leading-relaxed">
                The talent was wearing a <span className="text-white/60 font-semibold">black polo jumper</span> in Scene 1.
                Current footage shows a <span className="text-red-400 font-semibold">white hoodie</span>. Correct wardrobe before continuing to ensure continuity.
              </p>
              <button
                type="button"
                onClick={() => setDemoContinuityState('idle')}
                className="mt-3 w-full py-1.5 rounded-lg border border-white/10 bg-white/5 text-white/40 text-[10px] hover:text-white/70 hover:border-white/20 transition-all"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════ Camera Picker Modal ═══════════════════════ */

function CameraPickerModal({
  tiles, recommendedKey, pendingText, onPick, onUseRecommended, onCancel,
}: {
  tiles: Tile[];
  recommendedKey: string | null;
  pendingText: string;
  onPick: (key: string) => void;
  onUseRecommended: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="relative max-w-2xl w-full rounded-2xl border border-white/[0.08] bg-[#0a0a0f] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={14} className="text-[#38bdf8] shrink-0" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70">
              Which camera should I use?
            </span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="h-8 w-8 rounded-md flex items-center justify-center text-white/70 hover:bg-white/[0.06]"
            title="Cancel (Esc)"
          >
            <XIcon size={14} />
          </button>
        </div>

        <div className="px-4 pt-3 pb-2">
          <div className="text-[11px] text-white/60 italic line-clamp-2">
            {pendingText}
          </div>
          <div className="mt-1 text-[10px] text-white/35">
            Pick a tile below, or click any tile in the grid to select it as the active frame.
          </div>
        </div>

        <div className="px-4 pb-4 grid grid-cols-2 md:grid-cols-4 gap-2">
          {tiles.map((t) => {
            const isRecommended = t.key === recommendedKey;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => onPick(t.key)}
                className={`relative group rounded-lg overflow-hidden border text-left transition ${
                  isRecommended
                    ? 'border-[#38bdf8]/40 hover:border-[#38bdf8]/70'
                    : 'border-white/[0.08] hover:border-white/[0.24]'
                }`}
                title={`Use CAM ${t.key} — ${t.label}`}
              >
                <div className="aspect-video bg-black/60 flex items-center justify-center overflow-hidden">
                  {t.imageUrl ? (
                    <img
                      src={t.imageUrl}
                      alt={t.label}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[10px] text-white/40">{t.shortLabel}</span>
                  )}
                </div>
                <div className="px-2.5 py-1.5">
                  <div className="text-[10px] font-mono text-white/50">CAM {t.key}</div>
                  <div className="text-[11.5px] font-semibold text-white/85 truncate">
                    {t.shortLabel}
                  </div>
                </div>
                {isRecommended && (
                  <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#38bdf8]/15 border border-[#38bdf8]/40 text-[9px] font-bold tracking-wider uppercase text-[#38bdf8]">
                    AI Pick
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-3 rounded-md text-[11px] text-white/70 hover:bg-white/[0.06]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onUseRecommended}
            className="h-8 px-3 rounded-md text-[11px] text-white bg-[#38bdf8]/15 border border-[#38bdf8]/40 hover:bg-[#38bdf8]/25"
          >
            Use selected frame (CAM {recommendedKey})
          </button>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════ Grid Layout ══════════════════════════ */

function GridLayout(props: {
  tiles: Tile[];
  recommendedKey: string | null;
  liveKey: string | null;
  onPickTile: (key: string) => void;
  tileImgRefs: React.MutableRefObject<Record<string, HTMLImageElement | null>>;
  onUpload?: (key: string) => void;
}) {
  const { tiles, recommendedKey, liveKey, onPickTile, tileImgRefs, onUpload } = props;
  return (
    <div className="absolute inset-0 p-2 grid grid-cols-2 grid-rows-2 gap-2">
      {tiles.slice(0, 4).map((t) => (
        <CamTile
          key={t.key}
          tile={t}
          recommended={t.key === recommendedKey}
          live={t.key === liveKey}
          size="grid"
          onClick={() => onPickTile(t.key)}
          imgRef={(el) => { tileImgRefs.current[t.key] = el; }}
          onUpload={onUpload && !t.imageUrl ? () => onUpload(t.key) : undefined}
        />
      ))}
    </div>
  );
}

/* ════════════════════════ Pinned Layout ════════════════════════ */

function PinnedLayout(props: {
  tiles: Tile[];
  pinnedKey: string;
  recommendedKey: string | null;
  liveKey: string | null;
  onPickTile: (key: string) => void;
  onUnpin: () => void;
  tileImgRefs: React.MutableRefObject<Record<string, HTMLImageElement | null>>;
  sceneDescription?: string;
  recording: boolean;
  onUpload?: (key: string) => void;
}) {
  const { tiles, pinnedKey, recommendedKey, liveKey, onPickTile, onUnpin, tileImgRefs, sceneDescription, recording, onUpload } = props;
  const pinned = tiles.find((t) => t.key === pinnedKey);
  const others = tiles.filter((t) => t.key !== pinnedKey);
  if (!pinned) return null;
  return (
    <div className="absolute inset-0 flex gap-2 p-2">
      {/* Big pinned view */}
      <div className="relative flex-1 rounded-xl overflow-hidden bg-black">
        <CamTile
          tile={pinned}
          recommended={pinned.key === recommendedKey}
          live={pinned.key === liveKey}
          size="pinned"
          onClick={onUnpin}
          imgRef={(el) => { tileImgRefs.current[pinned.key] = el; }}
          onUpload={onUpload && !pinned.imageUrl ? () => onUpload(pinned.key) : undefined}
        />
        {/* Selected frame badge on pinned view */}
        {pinned.imageUrl && (
          <div className="absolute top-3 right-12 z-20 flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-sky/15 border border-accent-sky/45 backdrop-blur-md text-accent-sky text-[9px] font-bold tracking-wider uppercase">
            <Sparkles size={10} /> Selected · CAM {pinned.key}
          </div>
        )}
        {/* Scene caption (pinned only, subtle) */}
        {sceneDescription && pinned.imageUrl && (
          <div className="absolute bottom-3 left-3 max-w-[60%] text-[10px] text-stage-300/70 italic line-clamp-2 z-20 pointer-events-none">
            {sceneDescription}
          </div>
        )}
        {/* REC badge pinned */}
        {recording && (
          <div className="absolute top-3 left-3 chip border-accent-rose/50 text-accent-rose bg-black/50 backdrop-blur-md px-2.5 py-1 z-20">
            <span className="rec-pulse" /> REC
          </div>
        )}
      </div>

      {/* Sidebar thumbnails */}
      <div className="w-40 flex flex-col gap-2">
        {others.map((t) => (
          <CamTile
            key={t.key}
            tile={t}
            recommended={t.key === recommendedKey}
            live={t.key === liveKey}
            size="thumb"
            onClick={() => onPickTile(t.key)}
            imgRef={(el) => { tileImgRefs.current[t.key] = el; }}
            onUpload={onUpload && !t.imageUrl ? () => onUpload(t.key) : undefined}
          />
        ))}
      </div>
    </div>
  );
}

/* ══════════════════════════ CamTile ══════════════════════════ */

function CamTile(props: {
  tile: Tile;
  recommended: boolean;
  live: boolean;
  size: 'grid' | 'pinned' | 'thumb';
  onClick: () => void;
  imgRef: (el: HTMLImageElement | null) => void;
  onUpload?: () => void;
}) {
  const { tile, recommended, live, size, onClick, imgRef, onUpload } = props;
  const isThumb = size === 'thumb';
  const isPinned = size === 'pinned';
  const hasFootage = !!tile.imageUrl;

  // Border: always glowing sky-blue — same look whether empty or filled
  const borderStyle = isPinned
    ? 'border-transparent'
    : live && hasFootage
    ? 'border-accent-sky shadow-[0_0_12px_rgba(56,189,248,0.4),0_0_0_1px_rgba(56,189,248,0.2)]'
    : 'border-accent-sky/40 shadow-[0_0_8px_rgba(56,189,248,0.15)]';

  const isUploadAction = !hasFootage && !!onUpload;

  return (
    <button
      onClick={isUploadAction ? onUpload : onClick}
      className={`group relative w-full h-full rounded-xl overflow-hidden border ${borderStyle} bg-black text-left transition-all`}
      title={
        isUploadAction
          ? `Upload footage for Camera ${tile.key}`
          : isPinned
          ? 'Click to return to grid'
          : `Select Camera ${tile.key} as active frame`
      }
    >
      {hasFootage ? (
        <>
          <img
            ref={imgRef}
            src={tile.imageUrl}
            alt={tile.label}
            className="absolute inset-0 w-full h-full object-cover scene-kenburns"
            onError={(e) => console.error('[CamTile] image failed', tile.imageUrl, e)}
          />
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2"
          style={{ background: '#080a0c' }}
        >
          {onUpload ? (
            <>
              <Upload size={isPinned ? 28 : isThumb ? 14 : 18} className="text-white/25 group-hover:text-white/50 transition-colors" />
              <div className="text-center">
                <div className={`font-mono text-white/30 group-hover:text-white/55 transition-colors uppercase tracking-wider ${isPinned ? 'text-sm' : isThumb ? 'text-[8px]' : 'text-[10px]'}`}>
                  Camera {tile.key}
                </div>
                {!isThumb && (
                  <div className={`text-white/18 group-hover:text-white/32 transition-colors ${isPinned ? 'text-xs mt-1' : 'text-[9px] mt-0.5'}`}>
                    tap to upload
                  </div>
                )}
              </div>
            </>
          ) : (
            <span className="text-stage-500 text-xs">{tile.source.kind === 'demo' ? 'B-roll' : '—'}</span>
          )}
        </div>
      )}

      {/* ── Camcorder overlays (always visible) ── */}
      {/* Scanlines */}
      <div
        className="pointer-events-none absolute inset-0 z-[2]"
        style={{
          background: 'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.18) 2px, rgba(0,0,0,0.18) 4px)',
          mixBlendMode: 'multiply',
        }}
      />
      {/* Vignette */}
      <div
        className="pointer-events-none absolute inset-0 z-[2]"
        style={{
          background: 'radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,0.72) 100%)',
        }}
      />
      {/* Corner brackets — viewfinder look */}
      {!isThumb && (
        <>
          {/* top-left */}
          <div className="pointer-events-none absolute top-[10px] left-[10px] z-[4] w-5 h-5"
            style={{ borderTop: '2px solid rgba(255,255,255,0.25)', borderLeft: '2px solid rgba(255,255,255,0.25)', borderRadius: '1px 0 0 0' }} />
          {/* top-right */}
          <div className="pointer-events-none absolute top-[10px] right-[10px] z-[4] w-5 h-5"
            style={{ borderTop: '2px solid rgba(255,255,255,0.25)', borderRight: '2px solid rgba(255,255,255,0.25)', borderRadius: '0 1px 0 0' }} />
          {/* bottom-left */}
          <div className="pointer-events-none absolute bottom-[10px] left-[10px] z-[4] w-5 h-5"
            style={{ borderBottom: '2px solid rgba(255,255,255,0.25)', borderLeft: '2px solid rgba(255,255,255,0.25)', borderRadius: '0 0 0 1px' }} />
          {/* bottom-right */}
          <div className="pointer-events-none absolute bottom-[10px] right-[10px] z-[4] w-5 h-5"
            style={{ borderBottom: '2px solid rgba(255,255,255,0.25)', borderRight: '2px solid rgba(255,255,255,0.25)', borderRadius: '0 0 1px 0' }} />
          {/* Centre crosshair (tiny) */}
          {!hasFootage && (
            <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center">
              <div className="relative w-5 h-5 opacity-20">
                <div className="absolute top-1/2 left-0 right-0 h-px bg-white" />
                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white" />
              </div>
            </div>
          )}
        </>
      )}

      {/* Top gradient so badges are always readable */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-12 z-[2]"
        style={{ background: 'linear-gradient(to bottom, rgba(0,0,0,0.55), transparent)' }}
      />
      {/* Bottom gradient */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 z-[2]"
        style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.6), transparent)' }}
      />

      {/* CAM badge (top-left) */}
      <div className="absolute top-2 left-2 flex items-center gap-1.5 z-[3]">
        <span className={`chip backdrop-blur-md px-2 py-0.5 text-[10px] font-bold tracking-wider border ${
          live && hasFootage
            ? 'bg-accent-rose/20 border-accent-rose/70 text-accent-rose shadow-[0_0_6px_rgba(244,63,94,0.4)]'
            : 'bg-black/70 border-accent-rose/50 text-white/90'
        }`}>
          {live && hasFootage && <span className="rec-pulse" />}
          CAM {tile.key}
        </span>
        {!isThumb && hasFootage && (
          <span className="text-[10px] font-mono text-stage-200/70 bg-black/40 backdrop-blur-md px-1.5 py-0.5 rounded border border-white/[0.06]">
            {tile.shortLabel.toUpperCase()}
          </span>
        )}
      </div>

      {/* "Selected frame" badge — only on tiles with footage that are selected */}
      {!isPinned && live && hasFootage && (
        <div className="absolute top-2 right-2 z-[3] flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-sky/15 border border-accent-sky/45 backdrop-blur-md text-accent-sky text-[9px] font-bold tracking-wider uppercase">
          <Sparkles size={9} /> Selected
        </div>
      )}

      {/* Thumb-mode label */}
      {isThumb && hasFootage && (
        <div className="absolute bottom-0 left-0 right-0 px-2 py-1 z-[3]">
          <div className="text-[10px] font-semibold text-stage-100 truncate">
            CAM {tile.key}{live ? ' · Active' : ''}
          </div>
        </div>
      )}

      {/* Hover hint on filled grid tiles */}
      {size === 'grid' && hasFootage && !live && (
        <div className="absolute inset-0 z-[3] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-white/[0.15] text-[11px] font-semibold text-stage-100 shadow-lg">
            <Pin size={11} /> Select frame
          </div>
        </div>
      )}

      {/* Unpin affordance */}
      {isPinned && (
        <span
          role="button"
          className="absolute top-2 right-2 z-[4] w-7 h-7 rounded-md bg-black/60 hover:bg-black/80 backdrop-blur-md border border-white/[0.1] flex items-center justify-center text-stage-200"
          title="Back to grid"
        >
          <XIcon size={12} />
        </span>
      )}
    </button>
  );
}


function agentDisplayName(orchestratorKey: string): string {
  const m: Record<string, string> = {
    vision: 'Vision',
    creative: 'Creative Director',
    pick_best_angle: 'Creative Director',
    continuity: 'Continuity',
    script: 'Script & Story',
    vfx: 'VFX & Post',
    vfx_imagine: 'Scene reimagined',
    analyze_frame: 'Vision',
    check_continuity: 'Continuity',
    creative_suggest: 'Creative Director',
    script_lookup: 'Script & Story',
    vfx_analyze: 'VFX & Post',
  };
  return m[orchestratorKey] ?? orchestratorKey;
}

/* ══════════════════════ Agent result summarisation ═══════════════════
 * Turn each specialist agent's raw JSON result into a short legible
 * headline + detail line for the AGENT ACTIVITY log.
 *
 * Handles both the orchestrator's agents_used names (e.g. "creative",
 * "pick_best_angle") and legacy direct tool names.
 */
function summarizeAgentResult(
  name: string,
  r: unknown,
): { title: string; detail?: string } {
  if (typeof r === 'string') {
    return { title: name, detail: r.slice(0, 400) };
  }
  if (!r || typeof r !== 'object') return { title: name };
  const obj = r as Record<string, unknown>;

  if (name === 'vfx_imagine') {
    if (obj.error) return { title: 'Scene reimagined', detail: String(obj.error) };
    if (obj.preview_data_url) {
      return {
        title: 'Scene reimagined',
        detail: 'Your scene is reimagined, director.',
      };
    }
    return { title: 'Scene reimagined', detail: 'No preview returned.' };
  }

  if (obj.error) return { title: `${name} error`, detail: String(obj.error) };

  // ── pick_best_angle ────────────────────────────────────────────────
  if (name === 'pick_best_angle') {
    const label = str(obj.chosen_label) || str(obj.chosen_id) || '?';
    return {
      title: `Best angle → ${label}`,
      detail: str(obj.reasoning),
    };
  }

  // ── creative / creative_suggest ───────────────────────────────────
  if (name === 'creative' || name === 'creative_suggest') {
    const verdict = str(obj.verdict) || 'workable';
    const one = str(obj.one_liner);
    const suggestions = (obj.suggestions as unknown[]) ?? [];
    const first = suggestions[0] as Record<string, unknown> | undefined;
    const detail = one || (first ? `${first.action || ''}` : undefined);
    return { title: `Creative: ${verdict}`, detail };
  }

  // ── continuity / check_continuity ────────────────────────────────
  if (name === 'continuity' || name === 'check_continuity') {
    const sev = str(obj.severity) || 'checked';
    const summary = str(obj.summary);
    const issues = (obj.issues as unknown[]) ?? [];
    const first = issues[0] as Record<string, unknown> | undefined;
    const detail = summary || (first ? str(first.detail) : undefined);
    return { title: `Continuity: ${sev}`, detail: detail || 'No issues found' };
  }

  // ── vfx / vfx_analyze ────────────────────────────────────────────
  if (name === 'vfx' || name === 'vfx_analyze') {
    const cg = obj.color_grade as Record<string, unknown> | undefined;
    const stab = obj.stabilization as Record<string, unknown> | undefined;
    const flags: string[] = [];
    if (cg?.needs_work) flags.push(`Grade: ${str(cg.direction) || 'needed'}`);
    if (stab?.needed) flags.push(`Stabilize: ${str(stab.reason) || 'needed'}`);
    return {
      title: 'VFX & Post',
      detail: str(obj.one_liner) || (flags.length ? flags.join(' · ') : 'No issues'),
    };
  }

  // ── script / script_lookup ───────────────────────────────────────
  if (name === 'script' || name === 'script_lookup') {
    const answer = str(obj.answer) || str(obj.text) || str(obj.context);
    return { title: 'Script insight', detail: answer };
  }

  // ── vision / analyze_frame ───────────────────────────────────────
  if (name === 'vision' || name === 'analyze_frame') {
    return { title: 'Vision analysis', detail: str(obj.one_liner) || str(obj.summary) };
  }

  return { title: name };
}

function str(v: unknown): string | undefined {
  return v && typeof v === 'string' && v.trim() ? v.trim() : undefined;
}
