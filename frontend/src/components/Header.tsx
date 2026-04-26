import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Settings,
  Plus,
  Check,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/appStore';

/** Workspace marker for the project picker — a single dot that ties to
 *  the production. Think Linear's project color swatch. */
function ProjectMark({ active = false }: { active?: boolean }) {
  return (
    <span className="relative flex items-center justify-center w-5 h-5 rounded-[6px] bg-gradient-to-br from-stage-700 to-stage-900 border border-white/[0.10]">
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          active
            ? 'bg-accent-mint shadow-[0_0_6px_rgba(16,185,129,0.7)]'
            : 'bg-accent-amber shadow-[0_0_6px_rgba(245,158,11,0.6)]'
        }`}
      />
    </span>
  );
}

/** Brand mark — a minimal geometric logo (two offset rings, like
 *  camera iris blades) instead of a kid's clapperboard square. */
function BrandMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="w-[22px] h-[22px] text-stage-100"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    </svg>
  );
}

/** Project picker popover — real project list + "new project" entry. */
function ProjectPicker() {
  const project = useAppStore((s) => s.project);
  const projectList = useAppStore((s) => s.projectList);
  const openOnboarding = useAppStore((s) => s.openOnboarding);
  const refreshProjects = useAppStore((s) => s.refreshProjects);
  const setProject = useAppStore((s) => s.setProject);
  const backend = useAppStore((s) => s.backend);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [open]);

  const activate = async (pid: string) => {
    if (!backend) return;
    try {
      await backend.activateProject(pid);
      const p = await backend.getCurrentProject();
      setProject(p);
      setOpen(false);
    } catch {}
  };

  const remove = async (e: React.MouseEvent, pid: string) => {
    e.stopPropagation();
    if (!backend) return;
    if (!confirm('Delete this project and all its data?')) return;
    try {
      await backend.deleteProject(pid);
      await refreshProjects();
      if (project?.id === pid) setProject(null);
    } catch {}
  };

  const startNew = () => {
    setOpen(false);
    openOnboarding();
  };

  const label = project?.name ?? 'No project';

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="group flex items-center gap-2 h-8 pl-1.5 pr-2.5 rounded-md hover:bg-white/[0.04] transition-colors"
        title="Switch project"
      >
        <ProjectMark active={!!project} />
        <span className={`text-[13px] font-medium ${project ? 'text-stage-100' : 'text-stage-400'}`}>
          {label}
        </span>
        <ChevronDown
          size={13}
          className={`transition-transform text-stage-400 group-hover:text-stage-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-1.5 w-[280px] panel p-1 z-50 shadow-card">
          {projectList.length > 0 && (
            <>
              <div className="section-label px-3 py-1.5">Projects</div>
              <div className="max-h-[280px] overflow-y-auto scroll-thin">
                {projectList.map((p) => {
                  const isActive = project?.id === p.id;
                  return (
                    <div
                      key={p.id}
                      onClick={() => activate(p.id)}
                      className="group flex items-center gap-2 px-2.5 py-2 rounded-md hover:bg-white/[0.04] cursor-pointer"
                    >
                      <div className="w-4 flex items-center justify-center">
                        {isActive && <Check size={12} className="text-accent-mint" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-stage-100 truncate">
                          {p.name}
                        </div>
                        {p.script_title && (
                          <div className="text-[11px] text-stage-500 truncate">
                            {p.script_title} · {p.scene_count} scenes
                          </div>
                        )}
                      </div>
                      <button
                        onClick={(e) => remove(e, p.id)}
                        className="opacity-0 group-hover:opacity-100 text-stage-500 hover:text-accent-rose p-1 transition-opacity"
                        title="Delete project"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="mx-1 my-1 h-px bg-white/[0.06]" />
            </>
          )}
          <button
            onClick={startNew}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md hover:bg-white/[0.04] text-left"
          >
            <div className="w-4 flex items-center justify-center">
              <Plus size={13} className="text-accent-sky" />
            </div>
            <span className="text-[13px] font-medium text-stage-100">New project</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function Header() {
  const { isLive } = useAppStore();
  const project = useAppStore((s) => s.project);
  const view = useAppStore((s) => s.view);
  const openOnboarding = useAppStore((s) => s.openOnboarding);

  // Breadcrumb — only meaningful in shoot view
  const activeScene = project?.session.active_scene_number
    ? project.scenes.find((s) => s.number === project.session.active_scene_number)
    : null;
  const sceneLabel = activeScene ? `Scene ${String(activeScene.number).padStart(2, '0')}` : 'No scene';
  const activeShot = project?.session.active_shot_id
    ? project.shot_list.find((s) => s.id === project.session.active_shot_id)
    : null;
  const shotLabel = activeShot ? activeShot.code : '—';
  return (
    <header className="relative h-14 px-5 flex items-center justify-between border-b border-white/[0.06] bg-stage-950/70 backdrop-blur-xl shrink-0 z-10">
      {/* very faint top hairline for depth */}
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.06] to-transparent" />

      {/* ─────────── LEFT — brand + project ─────────── */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5 pr-3 border-r border-white/[0.06]">
          <BrandMark />
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-semibold tracking-tightest text-stage-100">
              Hollyprod
            </span>
            <span className="font-display italic text-[13px] text-stage-400 leading-none">
              director copilot
            </span>
          </div>
        </div>

        <ProjectPicker />

        {/* Shoot-view breadcrumb — no back button here, it lives in the
            surface bar below. Just show scene/shot context at a glance. */}
        {project && view === 'shoot' && (
          <div className="hidden md:flex items-center gap-2 pl-2 text-[12px] font-mono tracking-wide text-stage-400">
            <span className="text-stage-600">/</span>
            <span className="text-stage-300">{sceneLabel}</span>
            <span className="text-stage-600">·</span>
            <span className="text-stage-300">{shotLabel}</span>
          </div>
        )}
      </div>

      {/* ─────────── RIGHT — status + actions ─────────── */}
      <div className="flex items-center gap-2">
        {/* Live/idle status — single, unambiguous, red only when live */}
        {isLive ? (
          <div className="flex items-center gap-2 h-8 pl-2 pr-3 rounded-full border border-accent-rose/30 bg-accent-rose/10">
            <span className="rec-pulse" />
            <span className="text-[11px] font-semibold tracking-wider text-accent-rose uppercase">
              Live
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 h-8 pl-2 pr-3 rounded-full border border-white/[0.08] bg-white/[0.03]">
            <span className="w-1.5 h-1.5 rounded-full bg-stage-400" />
            <span className="text-[11px] font-semibold tracking-wider text-stage-300 uppercase">
              Idle
            </span>
          </div>
        )}

        <div className="hair-divider mx-1" />

        {/* Settings — opens the project setup / onboarding modal */}
        <button
          onClick={openOnboarding}
          className="btn-icon"
          title="Project settings"
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
}
