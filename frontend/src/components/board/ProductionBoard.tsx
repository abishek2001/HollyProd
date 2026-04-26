/**
 * ProductionBoard — the director's home view.
 *
 * A spatial canvas of scene nodes with Figma-style connectors between
 * them. Scenes are click → enter shoot surface. Drag a node to rearrange,
 * drag empty space to pan, wheel to zoom.
 *
 * Layout strategy:
 *   - If a scene has a saved position in `project.session.canvas_layout`,
 *     use it.
 *   - Otherwise, auto-place left-to-right in narrative order.
 *   - All positions are in a shared "world" coordinate space. The viewport
 *     transform (pan + zoom) is applied as a single CSS transform on the
 *     content layer.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { X as XIcon } from 'lucide-react';
import { useAppStore } from '../../store/appStore';
import SceneNode, { NODE_H, NODE_W } from './SceneNode';
import BoardConnectors, { type NodePlacement } from './BoardConnectors';
import type { CharacterRef } from '../../types/project';

const HINT_DISMISSED_KEY = 'hollyprod.board.hintDismissed';

const NODE_GAP_X = 80;
const AUTOLAY_Y   = 0;

function autoPlace(n: number): { x: number; y: number } {
  return { x: n * (NODE_W + NODE_GAP_X), y: AUTOLAY_Y };
}

export default function ProductionBoard() {
  const project     = useAppStore((s) => s.project);
  const canvasLayout = useAppStore((s) => s.canvasLayout);
  const canvasZoom  = useAppStore((s) => s.canvasZoom);
  const canvasPan   = useAppStore((s) => s.canvasPan);
  const setCanvasPan  = useAppStore((s) => s.setCanvasPan);
  const setCanvasZoom = useAppStore((s) => s.setCanvasZoom);
  const persistCanvas = useAppStore((s) => s.persistCanvas);
  const openOnboarding = useAppStore((s) => s.openOnboarding);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null);

  const [hoveredChar, setHoveredChar] = useState<string | null>(null);
  const [hoveredProp, setHoveredProp] = useState<string | null>(null);
  const [hintVisible, setHintVisible] = useState(() => {
    try { return localStorage.getItem(HINT_DISMISSED_KEY) !== '1'; }
    catch { return true; }
  });
  const dismissHint = useCallback(() => {
    setHintVisible(false);
    try { localStorage.setItem(HINT_DISMISSED_KEY, '1'); } catch {}
  }, []);

  // Character id lookup — accept both slug id and full "char_X" form
  const charMap = useMemo(() => {
    const m = new Map<string, CharacterRef>();
    (project?.characters || []).forEach((c) => {
      m.set(c.id, c);
      m.set(c.id.replace(/^char_/, ''), c);
    });
    return m;
  }, [project?.characters]);

  // Node placements — prefer saved layout, fall back to auto
  const placements: NodePlacement[] = useMemo(() => {
    if (!project) return [];
    return project.scenes.map((s, i) => {
      const saved = canvasLayout[String(s.number)];
      const pos = saved ?? autoPlace(i);
      return { sceneNumber: s.number, x: pos.x, y: pos.y, w: NODE_W, h: NODE_H };
    });
  }, [project, canvasLayout]);

  // Fit-to-view on mount (first time, when nothing's been saved)
  const didFitRef = useRef(false);
  useEffect(() => {
    if (didFitRef.current) return;
    if (!project || !placements.length) return;
    // Only auto-fit if nothing has been saved yet (zoom=1 default, no pan)
    if (canvasZoom === 1 && canvasPan.x === 0 && canvasPan.y === 0) {
      const vp = viewportRef.current;
      if (!vp) return;
      const { width, height } = vp.getBoundingClientRect();
      const minX = Math.min(...placements.map((p) => p.x));
      const maxX = Math.max(...placements.map((p) => p.x + p.w));
      const minY = Math.min(...placements.map((p) => p.y));
      const maxY = Math.max(...placements.map((p) => p.y + p.h));
      const worldW = Math.max(1, maxX - minX);
      const worldH = Math.max(1, maxY - minY);
      // Use a generous "margin" so nodes don't crowd the edges.
      const fitZoom = Math.min((width - 160) / worldW, (height - 200) / worldH);
      // Clamp FLOOR at 0.75 so we don't over-shrink small layouts (5 scenes
      // etc.); ceiling at 1.0 so we never start artificially zoomed in.
      const z = Math.max(0.75, Math.min(1.0, fitZoom));
      const panX = width / 2 - ((minX + worldW / 2) * z);
      const panY = height / 2 - ((minY + worldH / 2) * z);
      setCanvasZoom(z);
      setCanvasPan({ x: panX, y: panY });
      didFitRef.current = true;
    } else {
      didFitRef.current = true;
    }
  }, [project, placements, canvasZoom, canvasPan.x, canvasPan.y, setCanvasZoom, setCanvasPan]);

  // ─── Pan (drag empty space) ───
  const onBgPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // Only when the target IS the background (not a node or chip)
    if (e.target !== e.currentTarget) return;
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    panRef.current = {
      sx: e.clientX,
      sy: e.clientY,
      px: canvasPan.x,
      py: canvasPan.y,
    };
  }, [canvasPan.x, canvasPan.y]);

  const onBgPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const p = panRef.current;
    if (!p) return;
    setCanvasPan({ x: p.px + (e.clientX - p.sx), y: p.py + (e.clientY - p.sy) });
  }, [setCanvasPan]);

  const onBgPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (panRef.current) {
      panRef.current = null;
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
      persistCanvas();
    }
  }, [persistCanvas]);

  // ─── Zoom (wheel) — cursor-centered ───
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      // Always zoom on wheel (Figma uses ctrl+wheel, but for a hackathon
      // demo single-modifier wheel-zoom is more intuitive — mouse wheel
      // over a canvas ~= zoom to most users.)
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const { canvasZoom: z, canvasPan: pan } = useAppStore.getState();
      // World point under the cursor
      const wx = (cx - pan.x) / z;
      const wy = (cy - pan.y) / z;
      const scale = Math.exp(-e.deltaY * 0.0015);
      const nz = Math.max(0.25, Math.min(2.5, z * scale));
      // Keep world point under cursor fixed
      const npx = cx - wx * nz;
      const npy = cy - wy * nz;
      useAppStore.setState({
        canvasZoom: nz,
        canvasPan: { x: npx, y: npy },
      });
      // Debounced persist — avoid hammering backend on every wheel tick
      useAppStore.getState().persistCanvas();
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  // Keyboard: space+drag to pan, "0" to fit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '0' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        didFitRef.current = false;
        // force re-fit: reset then let effect re-run on next render
        setCanvasZoom(1);
        setCanvasPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setCanvasZoom, setCanvasPan]);

  if (!project) return null;

  const hasScenes = project.scenes.length > 0;

  // Stats for the overlay header
  const wrapped = project.scenes.filter((s) => s.status === 'wrapped').length;
  const total = project.scenes.length;

  return (
    <div className="flex-1 relative overflow-hidden" ref={viewportRef}>
      {/* Dot-grid backdrop for spatial awareness */}
      <div
        className="absolute inset-0 pointer-events-none opacity-40"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: `${24 * canvasZoom}px ${24 * canvasZoom}px`,
          backgroundPosition: `${canvasPan.x}px ${canvasPan.y}px`,
        }}
      />

      {/* Stats strip */}
      {hasScenes && (
        <div className="absolute top-4 right-6 z-20 pointer-events-auto flex items-center gap-3 px-3.5 py-2 rounded-lg border border-white/[0.10] bg-black/60 backdrop-blur-md text-[11px]">
          <Stat label="Scenes" value={total} />
          <span className="w-px h-3.5 bg-white/[0.12]" />
          <Stat label="Wrapped" value={`${wrapped}/${total}`} />
          <span className="w-px h-3.5 bg-white/[0.12]" />
          <Stat label="Shots" value={project.shot_list.length} />
        </div>
      )}

      {/* Viewport — transformed by pan/zoom */}
      <div
        className="absolute inset-0"
        onPointerDown={onBgPointerDown}
        onPointerMove={onBgPointerMove}
        onPointerUp={onBgPointerUp}
        onPointerCancel={onBgPointerUp}
        style={{ cursor: panRef.current ? 'grabbing' : 'grab' }}
      >
        <div
          className="absolute origin-top-left"
          style={{
            transform: `translate(${canvasPan.x}px, ${canvasPan.y}px) scale(${canvasZoom})`,
          }}
        >
          <BoardConnectors
            placements={placements}
            scenes={project.scenes}
            highlightedCharacterId={hoveredChar}
            highlightedPropId={hoveredProp}
          />
          {project.scenes.map((scene, i) => {
            const pos = canvasLayout[String(scene.number)] ?? autoPlace(i);
            return (
              <SceneNode
                key={scene.number}
                scene={scene}
                x={pos.x}
                y={pos.y}
                charMap={charMap}
                zoom={canvasZoom}
                onHoverCharacter={setHoveredChar}
                onHoverProp={setHoveredProp}
              />
            );
          })}
        </div>
      </div>

      {/* Zoom controls — bottom-right */}
      <div className="absolute bottom-5 right-6 z-20 flex items-center gap-1 bg-black/60 border border-white/10 rounded-lg backdrop-blur-xl p-1">
        <BoardIconBtn
          title="Zoom out"
          onClick={() => {
            const z = Math.max(0.25, canvasZoom * 0.8);
            setCanvasZoom(z);
            persistCanvas();
          }}
        >
          −
        </BoardIconBtn>
        <div className="px-2 text-[10px] font-mono tabular-nums text-stage-400 min-w-[42px] text-center">
          {Math.round(canvasZoom * 100)}%
        </div>
        <BoardIconBtn
          title="Zoom in"
          onClick={() => {
            const z = Math.min(2.5, canvasZoom * 1.25);
            setCanvasZoom(z);
            persistCanvas();
          }}
        >
          +
        </BoardIconBtn>
        <div className="w-px h-4 bg-white/10 mx-1" />
        <BoardIconBtn
          title="Fit to screen"
          onClick={() => {
            didFitRef.current = false;
            setCanvasZoom(1);
            setCanvasPan({ x: 0, y: 0 });
          }}
        >
          ⤢
        </BoardIconBtn>
      </div>

      {/* Discoverability hint — dismissable, only shown once per user */}
      {hintVisible && hasScenes && (
        <div className="absolute bottom-5 left-6 z-20 flex items-center gap-3 px-3 py-2 rounded-lg border border-white/[0.08] bg-black/70 backdrop-blur-xl text-[11px] text-stage-300 shadow-[0_4px_20px_rgba(0,0,0,0.5)]">
          <span className="flex items-center gap-1.5">
            <Kbd>click</Kbd>
            <span className="text-stage-500">open scene</span>
          </span>
          <span className="w-px h-3 bg-white/[0.08]" />
          <span className="flex items-center gap-1.5">
            <Kbd>drag</Kbd>
            <span className="text-stage-500">move · reorder flow</span>
          </span>
          <span className="w-px h-3 bg-white/[0.08]" />
          <span className="flex items-center gap-1.5">
            <Kbd>scroll</Kbd>
            <span className="text-stage-500">zoom</span>
          </span>
          <span className="w-px h-3 bg-white/[0.08]" />
          <span className="flex items-center gap-1.5">
            <Kbd>right-click</Kbd>
            <span className="text-stage-500">delete / status</span>
          </span>
          <button
            type="button"
            onClick={dismissHint}
            className="ml-1 text-stage-500 hover:text-stage-200 transition"
            title="Dismiss"
            aria-label="Dismiss hint"
          >
            <XIcon size={12} />
          </button>
        </div>
      )}

      {/* Empty state */}
      {!hasScenes && (
        <div className="absolute inset-0 flex items-center justify-center z-20">
          <div className="text-center max-w-md">
            <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-stage-500 mb-3">
              No scenes yet
            </div>
            <h2 className="font-display italic text-[32px] leading-tight text-stage-50 mb-3 tracking-tightest">
              Your production board is empty.
            </h2>
            <p className="text-sm text-stage-400 mb-6">
              Upload a script and the Script Agent will populate this board
              with every scene it finds.
            </p>
            <button
              type="button"
              onClick={openOnboarding}
              className="px-4 py-2 rounded-lg bg-white text-black text-sm font-semibold hover:bg-stage-200 transition"
            >
              Upload a script
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <span className="px-1.5 py-0.5 rounded border border-white/[0.08] bg-white/[0.04] text-[10px] font-mono text-stage-200 uppercase tracking-wider">
      {children}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="text-stage-300 font-medium">{label}</span>
      <span className="text-white font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function BoardIconBtn({
  children, onClick, title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="w-7 h-7 flex items-center justify-center rounded text-stage-300 hover:bg-white/10 hover:text-stage-50 transition text-sm"
    >
      {children}
    </button>
  );
}
