import { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import Header from './components/Header';
import CameraPanel from './components/CameraPanel';
import RightRail from './components/RightRail';
import StatusBar from './components/StatusBar';
import OnboardingModal from './components/onboarding/OnboardingModal';
import ProductionBoard from './components/board/ProductionBoard';
import { useAppStore } from './store/appStore';

export default function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const view      = useAppStore((s) => s.view);
  const project   = useAppStore((s) => s.project);
  const returnToBoard = useAppStore((s) => s.returnToBoard);

  useEffect(() => { bootstrap(); }, [bootstrap]);

  // Global keyboard shortcut — Esc or ⌘/Ctrl+B returns to the board from
  // the shoot surface. Belt-and-braces in case the director can't spot
  // the visible back button during a fast demo.
  useEffect(() => {
    if (view !== 'shoot') return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      );
      if (typing) return;
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b')) {
        e.preventDefault();
        returnToBoard();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, returnToBoard]);

  // Show the board view when either: no project yet (empty state will
  // prompt script upload), or explicitly on the 'board' view.
  const showBoard = !project || view === 'board';

  const activeScene = project?.session.active_scene_number
    ? project.scenes.find((s) => s.number === project.session.active_scene_number)
    : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-app-gradient text-stage-100">
      <Header />

      <div className="flex-1 flex min-h-0 gap-3 p-3">
        {showBoard ? (
          // Production Board — director's spatial home view
          <main className="flex-1 flex flex-col min-w-0 relative rounded-2xl border border-white/[0.06] bg-black/40 overflow-hidden">
            <ProductionBoard />
          </main>
        ) : (
          <>
            {/* Shoot surface — multi-angle viewport */}
            <main className="flex-1 flex flex-col min-w-0 gap-3">
              {/* SHOOT-VIEW CONTEXT BAR — an honest, always-visible row at
                  the top of the surface. Anchors the "you are here, here's
                  how to get back" moment. Sized tight to not eat screen. */}
              <div className="flex items-center gap-3 h-10 px-1">
                <button
                  onClick={returnToBoard}
                  className="group flex items-center gap-2 h-9 pl-2 pr-3.5 rounded-lg border border-white/[0.10] bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/25 transition-all"
                  title="Back to production board (Esc or ⌘B)"
                >
                  <span className="w-6 h-6 rounded-md bg-white/[0.06] group-hover:bg-white/[0.12] flex items-center justify-center transition-colors">
                    <ArrowLeft size={13} className="text-stage-100" />
                  </span>
                  <span className="text-[12px] font-semibold text-stage-100">Board</span>
                  <span className="hidden sm:inline-flex items-center gap-1 ml-1">
                    <span className="kbd text-[9px]">Esc</span>
                  </span>
                </button>

                <div className="w-px h-5 bg-white/[0.08]" />

                {activeScene ? (
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stage-500 shrink-0">
                      Scene {String(activeScene.number).padStart(2, '0')}
                    </span>
                    <span className="text-[12px] text-stage-200 truncate font-medium">
                      {activeScene.slug || '—'}
                    </span>
                    {activeScene.intent && (
                      <span className="hidden md:inline text-[11px] text-stage-500 truncate italic">
                        — {activeScene.intent}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-[11px] text-stage-500">No scene selected</span>
                )}
              </div>

              <CameraPanel />
            </main>

            {/* Right rail — Siri orb + collapsibles. Narrow, ambient. */}
            <aside className="w-[256px] shrink-0 flex flex-col min-h-0">
              <RightRail />
            </aside>
          </>
        )}
      </div>

      <StatusBar />

      {/* First-launch / new-project setup flow */}
      <OnboardingModal />
    </div>
  );
}
