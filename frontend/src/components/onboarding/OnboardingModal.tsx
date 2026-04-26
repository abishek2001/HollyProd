/**
 * OnboardingModal — streamlined 2-step production setup.
 *
 * Step 0: "Your story" — project name + director name + script drop
 *          Everything in one screen.  Click "Build my production →" to go.
 *
 * Step 1: "Building" — auto-runs script analysis + shot list in parallel,
 *          shows live agent progress, then flips to a briefing summary.
 *          Single CTA: "Open production board →"
 *
 * Style / mood-board live in the board itself (via header) so they don't
 * block the director from starting.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../store/appStore';
import type { Project } from '../../types/project';

type Step = 0 | 1;

const BUILDING_CAPTIONS = [
  'Parsing script pages…',
  'Mapping scenes and locations…',
  'Identifying characters and arcs…',
  'Flagging continuity-critical props…',
  'Drafting shot coverage per scene…',
  'Shaping beats and intents…',
  'Almost there — nearly ready…',
];

export default function OnboardingModal() {
  const open          = useAppStore((s) => s.onboardingOpen);
  const closeOnboarding = useAppStore((s) => s.closeOnboarding);
  const setProject    = useAppStore((s) => s.setProject);
  const refreshProjects = useAppStore((s) => s.refreshProjects);
  const backend       = useAppStore((s) => s.backend);

  const [step, setStep]               = useState<Step>(0);
  const [projectName, setProjectName] = useState('');
  const [directorName, setDirectorName] = useState('');
  const [scriptFile, setScriptFile]   = useState<File | null>(null);
  const [dragOver, setDragOver]       = useState(false);
  const [project, setLocalProject]    = useState<Project | null>(null);
  const [error, setError]             = useState<string | null>(null);

  // Step 1 — building state
  const [phase, setPhase]             = useState<'script' | 'shots' | 'done'>('script');
  const [captionIdx, setCaptionIdx]   = useState(0);
  const [liveStatus, setLiveStatus]   = useState<string | null>(null);
  const captionTimer                  = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef                  = useRef<HTMLInputElement | null>(null);

  // Reset on open
  useEffect(() => {
    if (!open) return;
    setStep(0);
    setProjectName('');
    setDirectorName('');
    setScriptFile(null);
    setLocalProject(null);
    setError(null);
    setPhase('script');
    setCaptionIdx(0);
    setLiveStatus(null);
  }, [open]);

  // Rotate captions while building
  useEffect(() => {
    if (step !== 1) return;
    if (phase === 'done') { if (captionTimer.current) clearInterval(captionTimer.current); return; }
    captionTimer.current = setInterval(() => setCaptionIdx((i) => (i + 1) % BUILDING_CAPTIONS.length), 2600);
    return () => { if (captionTimer.current) clearInterval(captionTimer.current); };
  }, [step, phase]);

  const build = useCallback(async () => {
    if (!backend || !scriptFile || projectName.trim().length < 2) return;
    setError(null);
    setStep(1);
    setPhase('script');
    setLiveStatus(null);

    // Subscribe to live agent messages
    const unsub = backend.onAgentMessage((msg: any) => {
      if (msg?.agent === 'script') setLiveStatus(msg.title || null);
    });

    try {
      // Create project
      const p = await backend.createProject(projectName.trim(), directorName.trim() || undefined);
      setLocalProject(p);

      // Script analysis
      const analyzed = await backend.uploadProjectScript(p.id, scriptFile);
      setLocalProject(analyzed);

      // Shot list — auto-draft in background
      setPhase('shots');
      setLiveStatus('Drafting shot coverage per scene…');
      const withShots = await backend.draftShotList(analyzed.id);
      setLocalProject(withShots);

      setPhase('done');
      setLiveStatus(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStep(0);
    } finally {
      unsub?.();
    }
  }, [backend, scriptFile, projectName, directorName]);

  const finish = async () => {
    if (!project) return;
    setProject(project);
    await refreshProjects();
    closeOnboarding();
  };

  const onFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) setScriptFile(f);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/95 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
    >
      {/* Dismiss — only if project already exists */}
      <button
        type="button"
        onClick={closeOnboarding}
        className="absolute top-5 right-5 btn-icon text-stage-500 hover:text-stage-200"
        aria-label="Close"
      >×</button>

      <div className="w-full max-w-[680px]">
        {/* ── Progress bar ── */}
        <div className="flex gap-1.5 mb-6">
          {([0, 1] as Step[]).map((s) => (
            <div
              key={s}
              className={[
                'h-[3px] flex-1 rounded-full transition-all duration-500',
                s < step ? 'bg-accent-mint' : s === step ? 'bg-white' : 'bg-white/10',
              ].join(' ')}
            />
          ))}
        </div>

        <div className="panel overflow-hidden flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin p-8">

            {/* ══════════ STEP 0 — Your Story ══════════ */}
            {step === 0 && (
              <>
                <div className="mb-7">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent-sky mb-3">
                    Welcome to HollyProd
                  </div>
                  <h1 className="font-display italic text-[38px] leading-[1.05] tracking-tightest text-stage-50">
                    Drop your story.<br />We'll do the rest.
                  </h1>
                  <p className="mt-3 text-sm text-stage-400 max-w-prose">
                    Upload your script and we'll instantly build your scenes, shot list, and
                    production board — ready to walk in, say "imagine", and shoot.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 mb-6">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-stage-300">
                      Production title
                    </span>
                    <input
                      autoFocus
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && scriptFile && projectName.trim().length >= 2) build(); }}
                      placeholder="e.g. Shadowline"
                      className="input-field"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-stage-300">
                      Director <span className="text-stage-600 normal-case tracking-normal font-normal">(optional)</span>
                    </span>
                    <input
                      value={directorName}
                      onChange={(e) => setDirectorName(e.target.value)}
                      placeholder="e.g. Amara Okafor"
                      className="input-field"
                    />
                  </label>
                </div>

                {/* Script drop zone */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={onFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={[
                    'cursor-pointer rounded-2xl border-2 border-dashed px-8 py-10 text-center transition-all',
                    dragOver
                      ? 'border-accent-sky bg-accent-sky/[0.06]'
                      : scriptFile
                      ? 'border-accent-mint/40 bg-accent-mint/[0.04]'
                      : 'border-white/10 hover:border-white/25 hover:bg-white/[0.03]',
                  ].join(' ')}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.fountain,.fdx,.txt,application/pdf,text/plain"
                    className="hidden"
                    onChange={(e) => setScriptFile(e.target.files?.[0] ?? null)}
                  />
                  {scriptFile ? (
                    <>
                      <div className="mx-auto mb-3 w-12 h-12 rounded-xl bg-accent-mint/10 border border-accent-mint/30 flex items-center justify-center text-2xl">
                        ✓
                      </div>
                      <div className="text-sm font-semibold text-stage-100">{scriptFile.name}</div>
                      <div className="text-xs text-stage-400 mt-1">
                        {(scriptFile.size / 1024).toFixed(1)} KB · ready
                      </div>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setScriptFile(null); }}
                        className="mt-3 text-[11px] text-stage-500 hover:text-stage-300 underline underline-offset-2"
                      >
                        Choose a different file
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="mx-auto mb-3 w-12 h-12 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center text-stage-400 text-xl">
                        ↑
                      </div>
                      <div className="text-sm font-semibold text-stage-200">
                        Drag your script here, or <span className="text-accent-sky">click to browse</span>
                      </div>
                      <div className="text-xs text-stage-500 mt-2">PDF · Fountain · FDX · TXT</div>
                    </>
                  )}
                </div>

                {error && (
                  <div className="mt-4 p-3 rounded-lg border border-accent-rose/30 bg-accent-rose/[0.06] text-accent-rose text-xs">
                    {error}
                  </div>
                )}
              </>
            )}

            {/* ══════════ STEP 1 — Building ══════════ */}
            {step === 1 && (
              <>
                {phase !== 'done' ? (
                  /* ── Running agents ── */
                  <div className="py-8 text-center">
                    <div className="mx-auto mb-6 w-16 h-16 rounded-full border-2 border-white/10 border-t-accent-sky animate-spin" />
                    <h1 className="font-display italic text-[32px] leading-tight text-stage-50 mb-3">
                      Building your production…
                    </h1>
                    <div className="h-5 text-sm text-accent-sky font-medium">
                      {liveStatus || BUILDING_CAPTIONS[captionIdx % BUILDING_CAPTIONS.length]}
                    </div>
                    <div className="mt-6 text-[11px] text-stage-500 uppercase tracking-wider">
                      This takes about 10–20 seconds
                    </div>
                  </div>
                ) : (
                  /* ── Done — show briefing ── */
                  project && <BuildingSummary project={project} />
                )}

                {error && (
                  <div className="mt-4 p-3 rounded-lg border border-accent-rose/30 bg-accent-rose/[0.06] text-accent-rose text-xs">
                    {error}
                  </div>
                )}
              </>
            )}
          </div>

          {/* ── Action bar ── */}
          <div className="border-t border-white/[0.06] px-8 py-4 flex items-center justify-between bg-black/20">
            {step === 0 ? (
              <>
                <span />
                <button
                  type="button"
                  onClick={build}
                  disabled={projectName.trim().length < 2 || !scriptFile}
                  className="btn-primary gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Build my production →
                </button>
              </>
            ) : (
              <>
                <span />
                {phase === 'done' ? (
                  <button
                    type="button"
                    onClick={finish}
                    className="btn-primary gap-2"
                  >
                    Open production board →
                  </button>
                ) : (
                  <span className="text-[11px] text-stage-500">This takes about 10–20 seconds…</span>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}


// ══════════════════════════ Building Summary ══════════════════════════

function BuildingSummary({ project }: { project: Project }) {
  const { script, scenes, characters, props, shot_list } = project;
  const criticalProps = props.filter((p) => p.continuity_critical);

  return (
    <>
      <div className="mb-6">
        <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent-mint mb-3">
          Your production is ready
        </div>
        <h1 className="font-display italic text-[34px] leading-[1.05] tracking-tightest text-white">
          {script.title || project.name} — all set.
        </h1>
        {script.summary && (
          <p className="mt-2 text-sm text-white/70 italic max-w-prose">"{script.summary}"</p>
        )}
        {script.genres?.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {script.genres.map((g) => (
              <span key={g} className="chip border-white/20 text-white/70">{g}</span>
            ))}
          </div>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3 mb-6">
        <BigStat value={scenes.length} label="Scenes" />
        <BigStat value={characters.length} label="Characters" />
        <BigStat value={shot_list.length} label="Shots drafted" accent="mint" />
        <BigStat value={script.pages || '—'} label="Pages" />
      </div>

      {/* Scene preview — first 5 */}
      <div className="rounded-xl border border-white/[0.10] bg-white/[0.04] divide-y divide-white/[0.06] overflow-hidden mb-4">
        {scenes.slice(0, 5).map((s) => (
          <div key={s.number} className="flex items-center gap-3 px-4 py-2.5">
            <div className="w-7 h-7 shrink-0 rounded-md bg-white/10 text-[11px] font-mono text-white/60 flex items-center justify-center">
              {String(s.number).padStart(2, '0')}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {s.slug || `Scene ${s.number}`}
              </div>
              {s.intent && (
                <div className="text-[11px] text-white/50 truncate">{s.intent}</div>
              )}
            </div>
            <div className="text-[10px] text-white/40 uppercase tracking-wider shrink-0">
              {s.int_ext} · {s.time_of_day}
            </div>
          </div>
        ))}
        {scenes.length > 5 && (
          <div className="px-4 py-2 text-[11px] text-white/40">
            + {scenes.length - 5} more scenes on the board
          </div>
        )}
      </div>

      {/* Continuity watchlist */}
      {criticalProps.length > 0 && (
        <div className="rounded-xl border border-accent-amber/30 bg-accent-amber/[0.08] px-4 py-3 mb-4">
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent-amber mb-2">
            Continuity watchlist · {criticalProps.length} props flagged
          </div>
          <div className="flex flex-wrap gap-1.5">
            {criticalProps.map((p) => (
              <span key={p.id} className="chip border-accent-amber/30 bg-accent-amber/[0.06] text-accent-amber">
                {p.name}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="text-[11px] text-white/40 italic">
        Each scene node on the board opens its own playground — voice, imagine, continuity, everything.
        You can also upload your footage per scene and the AI will analyse it.
      </div>
    </>
  );
}


// ══════════════════════════ Atoms ══════════════════════════

function BigStat({ value, label, accent }: { value: number | string; label: string; accent?: 'mint' }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
      <div className={`font-display italic text-[30px] leading-none tabular-nums ${accent === 'mint' ? 'text-accent-mint' : 'text-white'}`}>
        {value}
      </div>
      <div className="mt-1 text-[10px] uppercase tracking-[0.14em] text-white/40">{label}</div>
    </div>
  );
}
