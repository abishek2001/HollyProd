/**
 * BoardConnectors — SVG layer that draws bezier connectors between scene
 * nodes on the production board. Renders BEHIND the nodes (z-index).
 *
 * Default thread: consecutive narrative order (Scene N → Scene N+1).
 * Hover thread: when `highlightedCharacterId` is set, draws a second
 * colored path through all scenes where that character appears.
 */
import { useMemo } from 'react';
import type { SceneBeat } from '../../types/project';

export type NodePlacement = {
  sceneNumber: number;
  x: number; // top-left of the card
  y: number;
  w: number;
  h: number;
};

interface Props {
  placements: NodePlacement[];
  scenes: SceneBeat[];
  highlightedCharacterId?: string | null;
  highlightedPropId?: string | null;
}

/** Bezier from right-center of A to left-center of B with a horizontal handle
 *  proportional to the gap — the Figma/FigJam look. */
function bezierBetween(a: NodePlacement, b: NodePlacement): string {
  const ax = a.x + a.w;
  const ay = a.y + a.h / 2;
  const bx = b.x;
  const by = b.y + b.h / 2;
  const dx = bx - ax;
  // Horizontal control handles — 40% of gap, clamped so curves stay legible
  const handle = Math.max(40, Math.min(Math.abs(dx) * 0.5, 220));
  const c1x = ax + handle;
  const c1y = ay;
  const c2x = bx - handle;
  const c2y = by;
  return `M ${ax} ${ay} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${bx} ${by}`;
}

export default function BoardConnectors({
  placements,
  scenes,
  highlightedCharacterId,
  highlightedPropId,
}: Props) {
  const byNumber = useMemo(() => {
    const m = new Map<number, NodePlacement>();
    placements.forEach((p) => m.set(p.sceneNumber, p));
    return m;
  }, [placements]);

  // Primary thread — connect scenes in CANVAS ORDER (left→right, then
  // top→bottom for nodes at similar x). This is what lets the director
  // "play with the flow" — drag a node further right and the arrows
  // re-route through it. Scene.number stays the stable ID but no longer
  // dictates narrative flow on the board.
  const narrativePaths = useMemo(() => {
    const sorted = [...placements].sort((a, b) => {
      if (Math.abs(a.x - b.x) > 8) return a.x - b.x;
      if (Math.abs(a.y - b.y) > 8) return a.y - b.y;
      return a.sceneNumber - b.sceneNumber;
    });
    const out: string[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      out.push(bezierBetween(sorted[i], sorted[i + 1]));
    }
    return out;
  }, [placements]);

  // Highlight thread — character or prop presence
  const highlightPaths = useMemo(() => {
    const out: string[] = [];
    if (!highlightedCharacterId && !highlightedPropId) return out;
    const hits = scenes.filter((s) => {
      if (highlightedCharacterId && s.characters.includes(highlightedCharacterId)) return true;
      if (highlightedPropId && s.props.includes(highlightedPropId)) return true;
      return false;
    });
    for (let i = 0; i < hits.length - 1; i++) {
      const a = byNumber.get(hits[i].number);
      const b = byNumber.get(hits[i + 1].number);
      if (a && b) out.push(bezierBetween(a, b));
    }
    return out;
  }, [scenes, byNumber, highlightedCharacterId, highlightedPropId]);

  // SVG bounds — stretch to fit whole content area with generous padding
  const bounds = useMemo(() => {
    if (!placements.length) return { x: 0, y: 0, w: 1, h: 1 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    placements.forEach((p) => {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + p.w);
      maxY = Math.max(maxY, p.y + p.h);
    });
    const pad = 400;
    return {
      x: minX - pad,
      y: minY - pad,
      w: maxX - minX + 2 * pad,
      h: maxY - minY + 2 * pad,
    };
  }, [placements]);

  // Hex values match the tailwind accent palette (see tailwind.config.js)
  const highlightColor = highlightedPropId ? '#f59e0b' : '#60a5fa';

  return (
    <svg
      className="absolute pointer-events-none"
      style={{
        left: bounds.x,
        top: bounds.y,
        width: bounds.w,
        height: bounds.h,
      }}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
    >
      <defs>
        <marker
          id="arrowhead-narrative"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(255,255,255,0.65)" />
        </marker>
        <marker
          id="arrowhead-highlight"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={highlightColor} />
        </marker>
      </defs>
      {/* Narrative thread — always visible, clearly legible white lines */}
      {narrativePaths.map((d, i) => (
        <path
          key={`n-${i}`}
          d={d}
          stroke="rgba(255,255,255,0.45)"
          strokeWidth={1.75}
          fill="none"
          markerEnd="url(#arrowhead-narrative)"
        />
      ))}
      {/* Highlight thread — drawn over the top, accented */}
      {highlightPaths.map((d, i) => (
        <path
          key={`h-${i}`}
          d={d}
          stroke={highlightColor}
          strokeWidth={2}
          fill="none"
          strokeDasharray="6 4"
          markerEnd="url(#arrowhead-highlight)"
        />
      ))}
    </svg>
  );
}
