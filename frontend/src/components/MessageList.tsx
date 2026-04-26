import { useAppStore, type AgentMessage } from '../store/appStore';
import { AlertTriangle, Info, Lightbulb, AlertOctagon } from 'lucide-react';

const levelStyle: Record<AgentMessage['level'], { icon: any; cls: string }> = {
  info: { icon: Info, cls: 'text-stage-300 border-stage-700' },
  suggest: { icon: Lightbulb, cls: 'text-accent-violet border-accent-violet/30' },
  warn: { icon: AlertTriangle, cls: 'text-accent-amber border-accent-amber/30' },
  critical: { icon: AlertOctagon, cls: 'text-accent-rose border-accent-rose/40' },
};

export default function MessageList({ agent }: { agent?: string }) {
  const messages = useAppStore((s) => s.messages);
  const filtered = agent ? messages.filter((m) => m.agent === agent) : messages;
  if (!filtered.length) {
    return <div className="text-xs text-stage-500 italic">No insights yet. Engage the AI Director to start streaming analysis.</div>;
  }
  return (
    <div className="flex flex-col gap-2">
      {filtered.slice().reverse().map((m) => {
        const { icon: Icon, cls } = levelStyle[m.level];
        return (
          <div key={m.id} className={`border rounded-lg p-2.5 bg-stage-900/50 ${cls}`}>
            <div className="flex items-start gap-2">
              <Icon size={14} className="mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-medium text-stage-100 truncate">{m.title}</div>
                  <div className="text-[10px] text-stage-500 shrink-0">{new Date(m.ts).toLocaleTimeString()}</div>
                </div>
                {m.body && <div className="text-xs text-stage-300 mt-1 whitespace-pre-wrap">{m.body}</div>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
