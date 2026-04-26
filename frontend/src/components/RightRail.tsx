/**
 * RightRail — Director's live AI co-pilot.
 *
 * Layout (top → bottom):
 *   1. Orb + status (hold to record)
 *   2. QUICK ASK        — scene-tapped prompts (above the bench)
 *   3. AGENTS & TOOLS   — specialist roster
 *   4. AGENT THINKING   — one card per specialist invoked on the last question
 *   5. CONVERSATION     — persisted per project + scene
 *
 * Agents run ONLY when the director asks a question (via voice tool call
 * or the quick-ask buttons below the orb). Nothing fires automatically
 * when a scene is opened.
 */
import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, Radio, Eye, Clapperboard, FileText, Sparkles,
  ShieldCheck, Loader2, ArrowUpCircle, MoreHorizontal, Trash2,
  X as XIcon, Download, ExternalLink,
} from 'lucide-react';
import { useAppStore, type AgentActivityEntry, type ConversationTurn } from '../store/appStore';
import SiriOrb, { type OrbState } from './SiriOrb';

/* ─────────────────────────── Agent catalog ──────────────────────────
 * This is the static "what's on the bench" list. Each entry maps to a
 * backend agent + the tool the Orchestrator uses to reach it.
 */
const AGENTS = [
  { id: 'creative',    label: 'Creative Director',  tool: 'Advises on angles, composition & shot selection', icon: Clapperboard },
  { id: 'continuity',  label: 'Continuity Guard',   tool: 'Flags wardrobe, prop & lighting mismatches',      icon: ShieldCheck  },
  { id: 'vfx',         label: 'VFX & Post',         tool: 'Visualises effects & reimagines the scene live',  icon: Sparkles     },
  { id: 'script',      label: 'Script & Story',     tool: 'Answers questions about dialogue & intent',       icon: FileText     },
  { id: 'analysis',    label: 'Vision',             tool: 'Reads the frame for lighting, depth & action',    icon: Eye          },
] as const;

/* ═══════════════════════════════ Main ═══════════════════════════════ */

export default function RightRail() {
  const { isLive, requestVoiceToggle } = useAppStore();
  const voiceStatus     = useAppStore((s) => s.voiceStatus);
  const voiceRecording  = useAppStore((s) => s.voiceRecording);
  const activeAgent     = useAppStore((s) => s.activeAgent);
  const conversation    = useAppStore((s) => s.conversation);
  const agentActivity   = useAppStore((s) => s.agentActivity);
  const project         = useAppStore((s) => s.project);
  const submitVoiceText = useAppStore((s) => s.submitVoiceText);
  const clearTranscript = useAppStore((s) => s.clearTranscript);
  const startVoiceRecord = useAppStore((s) => s.startVoiceRecord);
  const stopVoiceRecord  = useAppStore((s) => s.stopVoiceRecord);
  const [menuOpen, setMenuOpen] = useState(false);

  const activeSceneNumber = project?.session.active_scene_number ?? null;
  const activeScene = activeSceneNumber
    ? project?.scenes.find((s) => s.number === activeSceneNumber)
    : null;
  const rawBeat =
    activeScene?.title?.trim() || activeScene?.slug || (activeSceneNumber ? `Scene ${activeSceneNumber}` : '');
  const sceneBeat = (rawBeat || 'This scene').slice(0, 48);

  /** Natural-language prompts routed by the orchestrator for this beat. */
  const sceneQuickAsks = activeSceneNumber && activeScene
    ? [
        {
          label: 'Best angle for this beat?',
          text: `We are shooting "${sceneBeat}". Which camera angle (wide master, medium OTS, or close-up) serves this moment best and why?`,
        },
        {
          label: 'Continuity vs last scene?',
          text: `For "${sceneBeat}", compare this frame to the previous scene for costume, props, and lighting continuity. Flag anything suspicious.`,
        },
        {
          label: 'VFX / post read?',
          text: `For "${sceneBeat}", what VFX or post opportunities or risks do you see in this frame?`,
        },
        {
          label: 'Imagine in this frame…',
          text: `Imagine in "${sceneBeat}": from the current live frame, add one bold photoreal element that fits the lighting (your pick — creature, prop, weather, or set extension) and show me the previs.`,
        },
        {
          label: 'Story & intent?',
          text: `For "${sceneBeat}", what is the narrative intent and emotional beat the director should protect in coverage?`,
        },
      ]
    : [];

  // Map voice status → Siri orb animation
  const orbState: OrbState =
    voiceRecording              ? 'listening' :
    voiceStatus === 'speaking'  ? 'speaking' :
    voiceStatus === 'thinking'  ? 'listening' :
    voiceStatus === 'listening' ? 'listening' :
                                  (isLive ? 'listening' : 'idle');

  // Status label
  const statusLabel =
    voiceRecording               ? 'RECORDING'   :
    voiceStatus === 'connecting' ? 'CONNECTING'  :
    voiceStatus === 'thinking'   ? 'THINKING'    :
    voiceStatus === 'speaking'   ? 'SPEAKING'    :
    voiceStatus === 'listening'  ? 'HOLD TO ASK' :
    isLive                       ? 'ACTIVE'      :
                                   'TAP TO SPEAK';

  const statusColor =
    voiceRecording               ? 'text-[#f43f5e]' :
    voiceStatus === 'speaking'   ? 'text-[#38bdf8]' :
    voiceStatus === 'thinking'   ? 'text-[#f59e0b]' :
    voiceStatus === 'listening'  ? 'text-[#10b981]' :
    voiceStatus === 'connecting' ? 'text-white/50' :
    isLive                       ? 'text-[#10b981]' :
                                   'text-white/40';

  // ── Previs popup: auto-open on newest successful Grok Imagine entry ─
  const [previsOpen, setPrevisOpen] = useState(false);
  const [previsUrl, setPrevisUrl] = useState<string | null>(null);
  const [previsCaption, setPrevisCaption] = useState<string>('');
  const lastPrevisIdRef = useRef<string | null>(null);

  useEffect(() => {
    for (let i = agentActivity.length - 1; i >= 0; i--) {
      const e = agentActivity[i];
      const url = (e.data as { preview_data_url?: unknown } | undefined)?.preview_data_url;
      if (typeof url === 'string' && url.startsWith('data:image/')) {
        if (lastPrevisIdRef.current !== e.id) {
          lastPrevisIdRef.current = e.id;
          setPrevisUrl(url);
          setPrevisCaption(e.detail || e.title || 'Scene reimagined');
          setPrevisOpen(true);
        }
        break;
      }
    }
  }, [agentActivity]);

  const openPrevis = (url: string, caption?: string) => {
    setPrevisUrl(url);
    setPrevisCaption(caption || 'Scene reimagined');
    setPrevisOpen(true);
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* ── 1. Voice orb (centered) + overflow menu top-right ─────────── */}
      <div className="relative border-b border-white/[0.06] pt-4 pb-4 px-2">
        <div className="flex justify-center">
          <div className="flex flex-col items-center select-none text-center">
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                if (!isLive) {
                  requestVoiceToggle();
                } else {
                  startVoiceRecord();
                }
              }}
              onPointerUp={() => {
                if (isLive && voiceRecording) stopVoiceRecord();
              }}
              onPointerLeave={() => {
                if (isLive && voiceRecording) stopVoiceRecord();
              }}
              onPointerCancel={() => {
                if (isLive && voiceRecording) stopVoiceRecord();
              }}
              className={`transition-transform ${
                voiceRecording ? 'scale-110' : 'hover:scale-105 active:scale-95'
              }`}
              title={!isLive ? 'Tap to connect' : voiceRecording ? 'Release to send' : 'Hold to ask'}
            >
              <SiriOrb state={orbState} size={56} />
            </button>
            <div className={`mt-2 text-[9.5px] font-semibold tracking-[0.24em] ${statusColor} max-w-[min(100%,11rem)]`}>
              {statusLabel}
            </div>
          </div>
        </div>

        <div className="absolute right-2 top-3">
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition border ${
                menuOpen
                  ? 'bg-white/[0.08] border-white/[0.15] text-white'
                  : 'bg-white/[0.03] border-white/[0.08] text-white/60 hover:bg-white/[0.06] hover:text-white/90'
              }`}
              title="More"
            >
              <MoreHorizontal size={14} />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-10 z-20 w-44 rounded-lg border border-white/[0.1] bg-[#0a0a0f] shadow-xl py-1">
                  <button
                    type="button"
                    onClick={() => { clearTranscript(); setMenuOpen(false); }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-[11.5px] text-white/80 hover:bg-white/[0.05] transition text-left"
                  >
                    <Trash2 size={12} className="text-white/50" />
                    Clear transcript
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto scroll-thin">

        {/* ── 2. QUICK ASK (collapsible, same pattern as other sections) ─ */}
        {activeSceneNumber && sceneQuickAsks.length > 0 && (
          <Section title={`Quick ask · ${sceneBeat}`} defaultOpen>
            <div className="space-y-1.5">
              {sceneQuickAsks.map((q) => (
                <QuickAsk
                  key={q.label}
                  label={q.label}
                  onClick={() => submitVoiceText(q.text)}
                />
              ))}
            </div>
          </Section>
        )}

        {/* ── 3. AGENTS & TOOLS ─────────────────────────────────────── */}
        <Section title="Agents & Tools" defaultOpen>
          <div className="space-y-1">
            {AGENTS.map((a) => {
              const Icon = a.icon;
              const active = activeAgent === a.id;
              return (
                <div
                  key={a.id}
                  className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg transition ${
                    active
                      ? 'bg-white/[0.04] border border-white/[0.1]'
                      : 'border border-transparent hover:bg-white/[0.02]'
                  }`}
                >
                  <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#38bdf8]/15 border border-[#38bdf8]/30'
                      : 'bg-white/[0.04] border border-white/[0.06]'
                  }`}>
                    <Icon size={11} className={active ? 'text-[#38bdf8]' : 'text-white/50'} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className={`text-[11.5px] font-semibold truncate ${
                      active ? 'text-white' : 'text-white/80'
                    }`}>
                      {a.label}
                    </div>
                    <div className="text-[9px] text-white/30 truncate font-mono">
                      {a.tool}
                    </div>
                  </div>
                  <StatusDot active={active} />
                </div>
              );
            })}
          </div>
        </Section>

        {/* ── 4. AGENT ACTIVITY ─────────────────────────────────────── */}
        <Section title="Agent thinking" defaultOpen>
          <ActivityList
            entries={agentActivity}
            isLive={isLive}
            onOpenPrevis={openPrevis}
          />
        </Section>

        {/* ── 5. CONVERSATION ───────────────────────────────────────── */}
        <Section title="Conversation" defaultOpen>
          <ConversationList turns={conversation} isLive={isLive} />
        </Section>

        <div className="h-4" />
      </div>

      {previsOpen && previsUrl && (
        <PrevisModal
          src={previsUrl}
          caption={previsCaption}
          onClose={() => setPrevisOpen(false)}
        />
      )}
    </div>
  );
}

/* ═════════════════════════ Previs modal ═══════════════════════════ */

function PrevisModal({
  src, caption, onClose,
}: { src: string; caption: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openInTab = () => {
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(
        `<title>Scene previs</title>` +
        `<body style="margin:0;background:#000;display:flex;align-items:center;justify-content:center;min-height:100vh;">` +
        `<img src="${src}" style="max-width:100%;max-height:100vh;object-fit:contain" />` +
        `</body>`,
      );
      w.document.close();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative max-w-5xl w-full rounded-2xl border border-white/[0.08] bg-[#0a0a0f] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={14} className="text-[#38bdf8] shrink-0" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70 truncate">
              Your scene is reimagined, director.
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={openInTab}
              className="h-8 px-2.5 rounded-md text-[11px] flex items-center gap-1.5 text-white/70 hover:bg-white/[0.06]"
              title="Open in new tab"
            >
              <ExternalLink size={12} /> Open
            </button>
            <a
              href={src}
              download={`previs-${Date.now()}.png`}
              className="h-8 px-2.5 rounded-md text-[11px] flex items-center gap-1.5 text-white/70 hover:bg-white/[0.06]"
              title="Download"
            >
              <Download size={12} /> Save
            </a>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-md flex items-center justify-center text-white/70 hover:bg-white/[0.06]"
              title="Close (Esc)"
            >
              <XIcon size={14} />
            </button>
          </div>
        </div>
        <div className="bg-black flex items-center justify-center max-h-[78vh] overflow-hidden">
          <img
            src={src}
            alt="Scene previs"
            className="max-w-full max-h-[78vh] object-contain"
          />
        </div>
        {caption && (
          <div className="px-4 py-2.5 border-t border-white/[0.06] text-[11px] text-white/55 leading-snug">
            {caption}
          </div>
        )}
      </div>
    </div>
  );
}

/* ═════════════════════════ Collapsible Section ═══════════════════════ */

function Section({
  title, defaultOpen = true, children,
}: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-white/[0.05]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-white/[0.02] transition min-w-0"
      >
        <span className="text-[10px] font-semibold uppercase tracking-[0.24em] text-white/40 text-left truncate min-w-0">
          {title}
        </span>
        <ChevronDown
          size={12}
          className={`text-white/30 transition-transform ${open ? '' : '-rotate-90'}`}
        />
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}

/* ═══════════════════════════ Status Dot ════════════════════════════ */

function StatusDot({ active }: { active: boolean }) {
  return (
    <div className="relative w-2 h-2 shrink-0">
      <div className={`absolute inset-0 rounded-full ${
        active ? 'bg-[#38bdf8]' : 'bg-white/25'
      }`} />
      {active && (
        <div className="absolute inset-0 rounded-full bg-[#38bdf8] animate-ping opacity-75" />
      )}
    </div>
  );
}

/* ═══════════════════════════ Quick Ask ═════════════════════════════ */

function QuickAsk({ label, onClick }: { label: string; onClick: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      onClick={async () => {
        setBusy(true);
        try { await onClick(); } finally { setBusy(false); }
      }}
      disabled={busy}
      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-white/[0.08] hover:border-white/[0.18] hover:bg-white/[0.03] transition text-left disabled:opacity-60"
    >
      <span className="text-[11px] text-white/80 truncate">{label}</span>
      {busy ? (
        <Loader2 size={12} className="text-white/50 animate-spin shrink-0" />
      ) : (
        <ArrowUpCircle size={12} className="text-white/40 shrink-0" />
      )}
    </button>
  );
}

/* ═══════════════════════════ Activity List ═════════════════════════ */

function ActivityList({
  entries, isLive, onOpenPrevis,
}: {
  entries: AgentActivityEntry[];
  isLive: boolean;
  onOpenPrevis?: (src: string, caption?: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Only specialist output + real failures — no connection / dispatch noise. */
  const visible = entries.filter((e) => e.kind === 'thought' || e.kind === 'warn');

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [visible.length]);

  if (visible.length === 0) {
    return (
      <div className="py-4 text-center">
        <p className="text-[10.5px] text-white/30 leading-snug">
          {isLive
            ? 'Ask a question — each specialist who runs will show their read here.'
            : 'Connect voice, then ask — you will see Vision, Creative, Continuity, etc. as they answer.'}
        </p>
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="max-h-[280px] overflow-y-auto scroll-thin space-y-1.5 pr-1">
      {visible.map((e) => (
        <ActivityRow key={e.id} entry={e} onOpenPrevis={onOpenPrevis} />
      ))}
    </div>
  );
}

function ActivityRow({
  entry, onOpenPrevis,
}: {
  entry: AgentActivityEntry;
  onOpenPrevis?: (src: string, caption?: string) => void;
}) {
  const rawPreview = entry.data
    ? (entry.data as { preview_data_url?: unknown }).preview_data_url
    : undefined;
  const imaginePreview = typeof rawPreview === 'string' ? rawPreview : '';

  const kindStyle: Record<string, string> = {
    connection:  'text-white/60',
    tool_call:   'text-[#38bdf8]',
    tool_result: 'text-[#10b981]',
    thought:     'text-[#38bdf8]',
    info:        'text-white/60',
    warn:        'text-[#f43f5e]',
  };
  const prefix: Record<string, string> = {
    connection:  '•',
    tool_call:   '↗',
    tool_result: '✓',
    thought:     '◇',
    info:        '•',
    warn:        '!',
  };
  const color = kindStyle[entry.kind] ?? 'text-white/60';
  const icon  = prefix[entry.kind]    ?? '•';

  return (
    <div className="flex items-start gap-2 px-2 py-1.5 rounded-md border border-white/[0.05] bg-white/[0.015]">
      <span className={`text-[11px] leading-[14px] mt-[1px] font-mono ${color} shrink-0 w-3 text-center`}>
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className={`text-[11.5px] font-medium leading-snug ${
          entry.kind === 'warn' ? 'text-[#f43f5e]' : 'text-white/85'
        }`}>
          {entry.title}
        </div>
        {entry.detail && (
          <div className="text-[10.5px] text-white/45 leading-snug mt-0.5 line-clamp-3">
            {entry.detail}
          </div>
        )}
        {imaginePreview.startsWith('data:image/') && (
          <button
            type="button"
            onClick={() => onOpenPrevis?.(imaginePreview, entry.detail || entry.title)}
            className="mt-2 relative w-full group rounded-md overflow-hidden border border-white/[0.08] bg-black/40 hover:border-white/[0.2] transition"
            title="Click to view full size"
          >
            <img
              src={imaginePreview}
              alt="Scene previs"
              className="w-full max-h-40 object-contain"
            />
            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-semibold uppercase tracking-wider text-white/70 opacity-0 group-hover:opacity-100 transition">
              View
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════ Conversation ══════════════════════════ */

function ConversationList({ turns, isLive }: { turns: ConversationTurn[]; isLive: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns.length, turns[turns.length - 1]?.text.length]);

  if (turns.length === 0) {
    return (
      <div className="py-4 text-center flex flex-col items-center gap-2">
        <Radio size={16} className="text-white/20" />
        <p className="text-[10.5px] text-white/30 leading-snug">
          {isLive
            ? 'Ask me anything — "which angle is best?"'
            : 'Tap the orb to start a conversation.'}
        </p>
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="max-h-[320px] overflow-y-auto scroll-thin space-y-2 pr-1">
      {turns.map((t) => <TurnBubble key={t.id} turn={t} />)}
    </div>
  );
}

function TurnBubble({ turn }: { turn: ConversationTurn }) {
  const isDirector = turn.role === 'director';
  return (
    <div className={`rounded-lg overflow-hidden border ${
      isDirector
        ? 'bg-white/[0.04] border-white/[0.08]'
        : 'bg-[#38bdf8]/[0.06] border-[#38bdf8]/[0.22]'
    } ${turn.interim ? 'opacity-80' : ''}`}>
      <div className={`px-2.5 pt-2 pb-0.5 text-[8.5px] font-semibold tracking-[0.22em] ${
        isDirector ? 'text-white/45' : 'text-[#38bdf8]'
      }`}>
        {isDirector ? 'DIRECTOR' : 'ORCHESTRATOR'}
      </div>
      <div className={`px-2.5 pb-2 text-[12px] leading-relaxed ${
        isDirector ? 'text-white/85' : 'text-white/90'
      } ${turn.interim ? 'italic' : ''}`}>
        {turn.text}
        {turn.interim && <span className="inline-block w-1 h-3 align-middle ml-1 bg-current animate-pulse" />}
      </div>
    </div>
  );
}
