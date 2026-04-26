import { useMemo } from 'react';
import { Sparkles, Target, Sun, Focus, Heart, Lightbulb, ChevronRight } from 'lucide-react';
import { useAppStore, type AgentTabId } from '../store/appStore';
import AnalysisTab from './tabs/AnalysisTab';
import CreativeTab from './tabs/CreativeTab';
import ContinuityTab from './tabs/ContinuityTab';
import VfxTab from './tabs/VfxTab';
import ScriptTab from './tabs/ScriptTab';
import SceneTwin3D from './tabs/SceneTwin3D';

const TABS: { id: AgentTabId; label: string }[] = [
  { id: 'analysis',   label: 'Analysis' },
  { id: 'creative',   label: 'Creative' },
  { id: 'continuity', label: 'Continuity' },
  { id: 'vfx',        label: 'VFX' },
  { id: 'script',     label: 'Script' },
  { id: 'scene3d',    label: '3D' },
];

// Score derivation — pulls last analysis message; otherwise falls back to demo numbers.
function useInsightScores() {
  const messages = useAppStore((s) => s.messages);
  return useMemo(() => {
    const last = [...messages].reverse().find((m) => m.agent === 'analysis' && m.data);
    const d = (last?.data ?? {}) as Record<string, number | undefined>;
    const get = (k: string, demo: number) => Math.max(0, Math.min(100, Math.round(d[k] ?? demo)));
    return {
      composition: get('composition', 92),
      lighting:    get('lighting', 78),
      focus:       get('focus', 95),
      mood:        get('mood', 90),
    };
  }, [messages]);
}

export default function AgentPanel() {
  const { activeTab, setActiveTab } = useAppStore();
  return (
    <div className="panel flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-white flex items-center justify-center shadow-glow-sm">
            <Sparkles size={14} className="text-black" />
          </div>
          <div>
            <div className="text-sm font-semibold text-stage-100 leading-tight">AI Director Agent</div>
            <div className="text-[10px] text-stage-400 leading-tight flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-accent-mint" /> Active
            </div>
          </div>
        </div>
      </div>

      {/* Tab strip */}
      <div className="flex items-center px-2 border-b border-white/[0.06] bg-stage-900/30">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={`tab ${t.id === activeTab ? 'tab-active' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {activeTab === 'analysis' && <LiveInsights />}
        {activeTab === 'analysis' && <AnalysisTab />}
        {activeTab === 'creative' && <CreativeTab />}
        {activeTab === 'continuity' && <ContinuityTab />}
        {activeTab === 'vfx' && <VfxTab />}
        {activeTab === 'script' && <ScriptTab />}
        {activeTab === 'scene3d' && <SceneTwin3D />}
      </div>
    </div>
  );
}

function LiveInsights() {
  const s = useInsightScores();
  const items = [
    { key: 'composition', label: 'Composition', value: s.composition, icon: Target, tint: 'text-accent-mint',  note: 'Strong rule-of-thirds. Subject placement is solid.' },
    { key: 'lighting',    label: 'Lighting',    value: s.lighting,    icon: Sun,    tint: 'text-accent-amber', note: 'Backlight is strong. Consider filling shadows on the face.' },
    { key: 'focus',       label: 'Focus',       value: s.focus,       icon: Focus,  tint: 'text-accent-sky',   note: "Sharp focus on subject's eyes." },
    { key: 'mood',        label: 'Mood',        value: s.mood,        icon: Heart,  tint: 'text-accent-rose',  note: 'Lighting + grading create tension.' },
  ];

  const overall = Math.round((s.composition + s.lighting + s.focus + s.mood) / 4);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="section-label">Live Insights</div>
        <div className="text-[10px] text-stage-500 font-mono">{new Date().toLocaleTimeString()}</div>
      </div>

      <div className="space-y-2">
        {items.map((it) => {
          const Icon = it.icon;
          return (
            <div key={it.key} className="card p-3">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.04] flex items-center justify-center">
                    <Icon size={14} className={it.tint} />
                  </div>
                  <div className="text-sm font-medium text-stage-100">{it.label}</div>
                </div>
                <div className="text-sm font-bold text-stage-100">{it.value}<span className="text-stage-400 text-xs">%</span></div>
              </div>
              <div className="score-track"><div className="score-fill" style={{ width: `${it.value}%` }} /></div>
              <div className="text-[11px] text-stage-300 mt-2 leading-snug">{it.note}</div>
            </div>
          );
        })}
      </div>

      {/* Overall score */}
      <div className="card p-3 bg-gradient-to-br from-white/[0.04] to-transparent border-white/[0.10]">
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-xs text-stage-300">Overall Score</div>
          <div className="text-lg font-bold text-stage-100">{overall}%</div>
        </div>
        <div className="score-track"><div className="score-fill" style={{ width: `${overall}%` }} /></div>
      </div>

      {/* Suggested action */}
      <div className="card p-3 border-accent-sky/30 bg-accent-sky/[0.06]">
        <div className="flex items-start gap-2">
          <Lightbulb size={14} className="text-accent-sky mt-0.5 shrink-0" />
          <div className="flex-1">
            <div className="text-xs font-semibold text-accent-sky mb-1">Suggested Action</div>
            <div className="text-[12px] text-stage-200 leading-snug">
              Try a slightly tighter close-up for emotional impact.
            </div>
            <button className="mt-2 text-[11px] font-semibold text-accent-sky hover:text-white flex items-center gap-1">
              Show example <ChevronRight size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
