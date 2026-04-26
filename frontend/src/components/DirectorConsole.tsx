import { useState } from 'react';
import { Mic, Send, Loader2 } from 'lucide-react';
import { useAppStore } from '../store/appStore';

export default function DirectorConsole() {
  const { backend, addMessage, isLive } = useAppStore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const q = text.trim();
    if (!q || !backend) return;
    setBusy(true);
    addMessage({ agent: 'director', level: 'info', title: 'You', body: q });
    try {
      const r = await backend.askDirector(q);
      addMessage({ agent: 'orchestrator', level: 'suggest', title: 'Orchestrator', body: r.answer });
    } catch (err) {
      addMessage({ agent: 'orchestrator', level: 'warn', title: 'Query failed', body: String(err) });
    }
    setBusy(false);
    setText('');
  };

  return (
    <div className="border-t border-stage-800 p-3 bg-stage-900/60 shrink-0">
      <div className="flex items-center gap-2 mb-2">
        <div className={`pulse-dot ${isLive ? 'bg-accent-rose' : 'bg-stage-500'}`} />
        <div className="text-xs text-stage-300">
          {isLive ? 'Live orchestrator listening' : 'Type to query the AI director'}
        </div>
      </div>
      <div className="flex gap-2">
        <div className="flex-1 flex items-center gap-2 bg-stage-800 border border-stage-700 rounded-lg px-2 py-1.5">
          <Mic size={14} className={isLive ? 'text-accent-rose' : 'text-stage-500'} />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder="How does this look? What should I shoot next?"
            className="flex-1 bg-transparent outline-none text-sm placeholder-stage-500"
          />
        </div>
        <button className="btn-primary" onClick={send} disabled={busy || !text.trim()}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
        </button>
      </div>
    </div>
  );
}
