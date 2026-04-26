import { useRef, useState } from 'react';
import { FileText, Upload, Send, Loader2 } from 'lucide-react';
import { useAppStore } from '../../store/appStore';
import MessageList from '../MessageList';

export default function ScriptTab() {
  const { backend, scriptLoaded, scriptTitle, setScriptLoaded, addMessage } = useAppStore();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !backend) return;
    setBusy(true);
    try {
      const r = await backend.uploadScript(f);
      setScriptLoaded(true, r.title);
      addMessage({ agent: 'script', level: 'info', title: 'Script loaded', body: `${r.title} — ${r.scenes} scenes indexed` });
    } catch (err) {
      addMessage({ agent: 'script', level: 'warn', title: 'Upload failed', body: String(err) });
    }
    setBusy(false);
  };

  const ask = async () => {
    if (!backend || !question.trim()) return;
    setAsking(true);
    setAnswer(null);
    try {
      const r = await backend.askScript(question.trim());
      setAnswer(r.answer);
      addMessage({ agent: 'script', level: 'info', title: question.trim(), body: r.answer });
    } catch (err) {
      addMessage({ agent: 'script', level: 'warn', title: 'Script query failed', body: String(err) });
    }
    setAsking(false);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-stage-400 uppercase tracking-wider">Script & Story</div>

      <div className="flex items-center gap-2">
        <input ref={fileRef} type="file" accept=".pdf,.fountain,.txt,.fdx" onChange={onUpload} className="hidden" />
        <button className="btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          Upload script
        </button>
        {scriptLoaded && (
          <span className="chip border-accent-mint/40 text-accent-mint">
            <FileText size={12} /> {scriptTitle ?? 'loaded'}
          </span>
        )}
      </div>

      <div className="border border-stage-700 rounded-lg p-2">
        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask()}
            placeholder="What's the emotional intent here?"
            className="flex-1 bg-stage-800 border border-stage-700 rounded-lg px-2 py-1.5 text-sm"
          />
          <button className="btn-primary" onClick={ask} disabled={asking || !question.trim()}>
            {asking ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          </button>
        </div>
        {answer && (
          <div className="mt-2 text-xs text-stage-200 whitespace-pre-wrap">{answer}</div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        {[
          'What\'s the dialogue here?',
          'What\'s the emotional intent?',
          'What\'s the next scene?',
          'Are we missing anything?',
        ].map((q) => (
          <button key={q} className="text-left px-2 py-1.5 rounded-md border border-stage-700 hover:border-accent-violet text-stage-300" onClick={() => { setQuestion(q); }}>
            {q}
          </button>
        ))}
      </div>

      <MessageList agent="script" />
    </div>
  );
}
