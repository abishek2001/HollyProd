import MessageList from '../MessageList';

export default function AnalysisTab() {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-stage-400 uppercase tracking-wider">Vision Agent</div>
      <div className="text-xs text-stage-300">
        Streams composition, lighting, focus, subject detection. Scene graph updates every second.
      </div>
      <MessageList agent="analysis" />
    </div>
  );
}
