/**
 * SceneNode — one card on the production board.
 *
 * Responsibilities:
 *   - Render scene summary (title, slug, location, synopsis, characters, status)
 *   - Click → open shoot surface (enterShoot)
 *   - Drag → move node on canvas (setNodePosition)
 *   - Hover character chip → highlight that character's thread
 *   - Context menu (right-click) → change status / rename / delete
 *   - Double-click title → inline edit (persists via updateSceneTitle)
 *
 * Distinguishing accent: each scene gets a deterministic hue derived from
 * its number (golden-angle distribution) and paints a colored left stripe
 * + subtle outer glow. This lets the board read as a set of distinct
 * elements at a glance instead of a wall of identical cards.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { X as XIcon, Trash2, Pencil, Sparkles, CheckCheck, ChevronDown } from 'lucide-react';
import type { SceneBeat, CharacterRef } from '../../types/project';
import { useAppStore } from '../../store/appStore';

export const NODE_W = 300;
export const NODE_H = 170;

interface Props {
  scene: SceneBeat;
  x: number;
  y: number;
  /** Map of character slug id → full character record for chip rendering. */
  charMap: Map<string, CharacterRef>;
  /** Current viewport zoom so drag deltas can be translated to world space. */
  zoom: number;
  onHoverCharacter: (charId: string | null) => void;
  onHoverProp: (propId: string | null) => void;
}

const STATUS_STYLES: Record<SceneBeat['status'], { dot: string; ring: string; label: string }> = {
  pending:  { dot: 'bg-white/30',           ring: '',                              label: 'Pending'  },
  shooting: { dot: 'bg-accent-amber shadow-[0_0_8px_#f59e0b]',
              ring: 'ring-1 ring-accent-amber/40',
              label: 'Shooting'                                                    },
  wrapped:  { dot: 'bg-accent-mint',        ring: '',                              label: 'Wrapped'  },
  skipped:  { dot: 'bg-white/15',           ring: 'opacity-60',                    label: 'Skipped'  },
};

/** Deterministic HSL for a given scene number. Golden-angle spacing gives
 *  maximally separated hues so neighboring scenes read as visually distinct.
 *  Saturation/lightness held in a "dark UI friendly" band. */
function colorForScene(n: number): { stroke: string; glow: string; chip: string } {
  const hue = (n * 137.508) % 360;
  return {
    stroke: `hsl(${hue} 60% 62%)`,
    glow:   `hsla(${hue}, 70%, 55%, 0.18)`,
    chip:   `hsla(${hue}, 55%, 60%, 0.10)`,
  };
}

export default function SceneNode({ scene, x, y, charMap, zoom, onHoverCharacter, onHoverProp }: Props) {
  const enterShoot = useAppStore((s) => s.enterShoot);
  const setNodePosition = useAppStore((s) => s.setNodePosition);
  const setSceneStatus = useAppStore((s) => s.setSceneStatus);
  const deleteScene = useAppStore((s) => s.deleteScene);
  const updateSceneTitle = useAppStore((s) => s.updateSceneTitle);
  const project = useAppStore((s) => s.project);
  const shotCount = (project?.shot_list || []).filter((sh) => sh.scene_number === scene.number).length;

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(scene.title || '');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraftTitle(scene.title || '');
  }, [scene.title]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commitTitle = useCallback(() => {
    const next = draftTitle.trim();
    if (next !== (scene.title || '')) {
      updateSceneTitle(scene.number, next);
    }
    setEditing(false);
  }, [draftTitle, scene.title, scene.number, updateSceneTitle]);

  const cancelTitle = useCallback(() => {
    setDraftTitle(scene.title || '');
    setEditing(false);
  }, [scene.title]);

  const beginEdit = useCallback(() => {
    setDraftTitle(scene.title || '');
    setEditing(true);
  }, [scene.title]);

  const handleDelete = useCallback(() => {
    deleteScene(scene.number);
    setMenu(null);
    setConfirmDelete(false);
  }, [deleteScene, scene.number]);

  // Drag state
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startNodeX: number;
    startNodeY: number;
    moved: boolean;
  } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // Only primary button, and not when clicking a nested interactive element
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-no-drag]')) return;
    if (editing) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startNodeX: x,
      startNodeY: y,
      moved: false,
    };
  }, [x, y, editing]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dxScreen = e.clientX - d.startClientX;
    const dyScreen = e.clientY - d.startClientY;
    if (!d.moved && Math.hypot(dxScreen, dyScreen) < 5) return;
    d.moved = true;
    // Convert screen-space delta to world-space (account for zoom)
    const dx = dxScreen / zoom;
    const dy = dyScreen / zoom;
    setNodePosition(scene.number, { x: d.startNodeX + dx, y: d.startNodeY + dy });
  }, [scene.number, zoom, setNodePosition]);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (!d) return;
    // No movement = treat as click → open shoot (but not while editing)
    if (!d.moved && !editing) {
      enterShoot(scene.number);
    }
  }, [scene.number, enterShoot, editing]);

  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY });
  };

  const status = STATUS_STYLES[scene.status] || STATUS_STYLES.pending;
  const visibleChars = scene.characters.slice(0, 3);
  const moreChars = Math.max(0, scene.characters.length - 3);
  const color = colorForScene(scene.number);
  const displayTitle = (scene.title && scene.title.trim()) || scene.slug || '—';

  // props by id for continuity-critical detection
  const criticalProps = (project?.props || []).filter(
    (p) => p.continuity_critical && scene.props.includes(p.id.replace(/^prop_/, '')),
  );

  return (
    <>
      <div
        className={[
          'absolute select-none group',
          'rounded-2xl border bg-white/[0.035]',
          'backdrop-blur-xl',
          'hover:-translate-y-0.5',
          'transition-[transform,border-color,background-color,box-shadow] duration-150',
          editing ? 'cursor-text' : 'cursor-grab active:cursor-grabbing',
          status.ring,
        ].join(' ')}
        style={{
          left: x,
          top: y,
          width: NODE_W,
          minHeight: NODE_H,
          borderColor: color.stroke,
          boxShadow: `0 10px 32px rgba(0,0,0,0.45), 0 0 0 1px ${color.glow}, -3px 0 0 0 ${color.stroke} inset`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={onContextMenu}
      >
        {/* Scene-number ribbon — a small accent line + SCENE 0X label above
            the title. Colored to match the card's hue so the identifier
            reads as part of the card's identity, not as metadata. */}
        <div className="flex items-center gap-2 px-4 pt-3 pb-1.5 pr-9">
          <span
            className="h-px w-4"
            style={{ backgroundColor: color.stroke, opacity: 0.9 }}
          />
          <span
            className="text-[9px] font-mono font-semibold tabular-nums uppercase tracking-[0.22em]"
            style={{ color: color.stroke }}
          >
            Scene {String(scene.number).padStart(2, '0')}
          </span>
          <span
            className="flex-1 h-px"
            style={{ backgroundColor: color.stroke, opacity: 0.25 }}
          />
          <div
            className={`w-1.5 h-1.5 rounded-full ${status.dot} shrink-0`}
            title={status.label}
          />
        </div>

        {/* Header — (editable) title */}
        <div className="flex items-start gap-2 px-4 pb-2 pr-9">
          <div className="flex-1 min-w-0">
            {editing ? (
              <input
                ref={inputRef}
                data-no-drag
                type="text"
                value={draftTitle}
                maxLength={60}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitle}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') cancelTitle();
                }}
                placeholder="Name this scene…"
                className="w-full bg-black/30 border border-white/15 rounded-md px-2 py-1 text-[12.5px] font-semibold text-stage-50 outline-none focus:border-white/40"
              />
            ) : (
              <button
                type="button"
                data-no-drag
                onDoubleClick={beginEdit}
                onClick={(e) => e.stopPropagation()}
                className="group/title flex items-center gap-1.5 text-left max-w-full"
                title="Double-click to rename"
              >
                <span
                  className="text-[12.5px] font-semibold text-stage-50 leading-tight truncate"
                  style={{ textShadow: `0 0 10px ${color.glow}` }}
                >
                  {displayTitle}
                </span>
                <Pencil
                  size={10}
                  className="text-stage-500 opacity-0 group-hover/title:opacity-80 transition-opacity shrink-0"
                />
              </button>
            )}
            {/* Secondary line — slug only when a custom title is set, so we
                don't double-print the same string */}
            {scene.title && scene.title.trim() && !editing && (
              <div className="text-[10px] font-mono text-stage-500 uppercase tracking-[0.08em] truncate mt-0.5">
                {scene.slug}
              </div>
            )}
          </div>
        </div>

        {/* Hover-revealed delete affordance — top-right corner */}
        <button
          type="button"
          data-no-drag
          onClick={(e) => {
            e.stopPropagation();
            setConfirmDelete(true);
          }}
          className="absolute top-2 right-2 w-6 h-6 flex items-center justify-center rounded-md bg-black/40 text-stage-400 hover:bg-accent-rose/20 hover:text-accent-rose border border-transparent hover:border-accent-rose/30 opacity-0 group-hover:opacity-100 transition-all"
          title="Delete scene"
          aria-label="Delete scene"
        >
          <XIcon size={12} />
        </button>

        {/* Body */}
        <div className="px-4 pb-3">
          <div className="text-[11px] text-stage-400 mb-2 flex items-center gap-2">
            <span>{scene.int_ext || '—'}</span>
            <span className="w-0.5 h-0.5 rounded-full bg-stage-600" />
            <span>{scene.time_of_day || '—'}</span>
            {scene.location && (
              <>
                <span className="w-0.5 h-0.5 rounded-full bg-stage-600" />
                <span className="truncate">{scene.location}</span>
              </>
            )}
          </div>
          <div className="text-[12.5px] text-stage-100 leading-snug line-clamp-2 mb-3">
            {scene.synopsis || scene.intent || '—'}
          </div>

          {/* Character chips */}
          {visibleChars.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {visibleChars.map((cid) => {
                const char = charMap.get(cid) || charMap.get('char_' + cid);
                const name = char?.name || cid;
                return (
                  <span
                    key={cid}
                    data-no-drag
                    onPointerEnter={() => onHoverCharacter(cid)}
                    onPointerLeave={() => onHoverCharacter(null)}
                    className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-white/[0.04] border border-white/10 text-stage-200 hover:bg-white/10 hover:border-white/30 transition cursor-default"
                  >
                    {name}
                  </span>
                );
              })}
              {moreChars > 0 && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] text-stage-500">
                  +{moreChars}
                </span>
              )}
            </div>
          )}

          {/* Footer — status controls + shot count + AI suggestions */}
          <div className="flex items-center gap-2 text-[10px] text-stage-500 pt-1.5 border-t border-white/[0.06]">
            <span className="font-medium shrink-0">
              {shotCount > 0 ? `${shotCount} shot${shotCount === 1 ? '' : 's'}` : 'No shots'}
            </span>

            {/* Status pill — click cycles or opens mini-picker */}
            <div className="relative ml-auto" data-no-drag onClick={(e) => e.stopPropagation()}>
              {scene.status === 'wrapped' ? (
                <button
                  type="button"
                  onClick={() => setSceneStatus(scene.number, 'pending')}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-accent-mint/50 bg-accent-mint/15 text-accent-mint text-[10px] font-semibold hover:bg-accent-rose/10 hover:border-accent-rose/50 hover:text-accent-rose hover:shadow-[0_0_8px_rgba(244,63,94,0.2)] transition-all"
                  title="Click to unwrap this scene"
                >
                  <CheckCheck size={10} /> Wrapped — undo?
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setSceneStatus(scene.number, 'wrapped')}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-accent-mint/50 bg-accent-mint/10 text-accent-mint text-[10px] font-semibold hover:bg-accent-mint/20 hover:border-accent-mint/80 hover:shadow-[0_0_8px_rgba(52,211,153,0.3)] transition-all"
                  title="Mark this scene as wrapped"
                >
                  <CheckCheck size={10} /> Wrap scene
                </button>
              )}
            </div>

            {/* AI suggestions badge */}
            {scene.ai_suggestions && scene.ai_suggestions.length > 0 && (
              <button
                type="button"
                data-no-drag
                onClick={(e) => { e.stopPropagation(); setSuggestionsOpen((v) => !v); }}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#7c3aed]/15 border border-[#7c3aed]/40 text-[#a78bfa] hover:bg-[#7c3aed]/25 transition shrink-0"
                title="View AI shooting suggestions from previous scene"
              >
                <Sparkles size={9} />
                <span className="font-semibold">{scene.ai_suggestions.length} AI tips</span>
              </button>
            )}
          </div>

          {/* AI suggestions panel — expands below footer */}
          {suggestionsOpen && scene.ai_suggestions && scene.ai_suggestions.length > 0 && (
            <div
              data-no-drag
              onClick={(e) => e.stopPropagation()}
              className="mt-2 rounded-xl border border-[#7c3aed]/30 bg-[#7c3aed]/[0.06] p-3"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles size={10} className="text-[#a78bfa]" />
                  <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#a78bfa]">
                    AI shooting suggestions
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSuggestionsOpen(false)}
                  className="text-stage-500 hover:text-stage-300"
                >
                  <ChevronDown size={11} />
                </button>
              </div>
              <ul className="space-y-1.5">
                {scene.ai_suggestions.map((s, i) => (
                  <li key={i} className="flex items-start gap-2 text-[11px] text-stage-300 leading-snug">
                    <span className="text-[#a78bfa]/60 font-mono shrink-0 mt-0.5">{i + 1}.</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {menu && (
        <div
          className="fixed z-50 rounded-lg border border-white/10 bg-black/95 backdrop-blur-xl shadow-2xl py-1 min-w-[160px]"
          style={{ left: menu.x, top: menu.y }}
          onPointerLeave={() => setMenu(null)}
        >
          <button
            type="button"
            className="w-full text-left px-3 py-1.5 text-[12px] text-stage-100 hover:bg-white/[0.06] flex items-center gap-2"
            onClick={() => { setMenu(null); beginEdit(); }}
          >
            <Pencil size={11} />
            Rename scene…
          </button>
          <div className="my-1 mx-1 h-px bg-white/[0.06]" />
          {(['pending', 'shooting', 'wrapped', 'skipped'] as const).map((s) => (
            <button
              key={s}
              type="button"
              className="w-full text-left px-3 py-1.5 text-[12px] text-stage-200 hover:bg-white/[0.06] flex items-center gap-2"
              onClick={() => { setSceneStatus(scene.number, s); setMenu(null); }}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${STATUS_STYLES[s].dot}`} />
              {STATUS_STYLES[s].label}
              {scene.status === s && <span className="ml-auto text-stage-500">✓</span>}
            </button>
          ))}
          <div className="my-1 mx-1 h-px bg-white/[0.06]" />
          <button
            type="button"
            className="w-full text-left px-3 py-1.5 text-[12px] text-accent-rose hover:bg-accent-rose/10 flex items-center gap-2"
            onClick={() => { setMenu(null); setConfirmDelete(true); }}
          >
            <Trash2 size={11} />
            Delete scene
          </button>
        </div>
      )}

      {/* Delete confirmation — inline card, no browser alert */}
      {confirmDelete && (
        <div
          className="absolute z-40 rounded-xl border border-accent-rose/40 bg-black/95 backdrop-blur-xl shadow-2xl p-4 w-[240px]"
          style={{ left: x + NODE_W / 2 - 120, top: y + NODE_H / 2 - 60 }}
        >
          <div className="text-[12px] font-semibold text-stage-100 mb-1">
            Delete Scene {String(scene.number).padStart(2, '0')}?
          </div>
          <div className="text-[11px] text-stage-400 mb-3 leading-snug">
            Removes the scene and its {shotCount} shot{shotCount === 1 ? '' : 's'} from this project.
          </div>
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              className="px-2.5 py-1 rounded-md text-[11px] text-stage-300 hover:bg-white/[0.06]"
              onClick={(e) => { e.stopPropagation(); setConfirmDelete(false); }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-accent-rose text-white hover:bg-accent-rose/85"
              onClick={(e) => { e.stopPropagation(); handleDelete(); }}
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </>
  );
}
