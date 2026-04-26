import MessageList from '../MessageList';

export default function ContinuityTab() {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-stage-400 uppercase tracking-wider">Continuity Guardian</div>
      <div className="text-xs text-stage-300">
        Compares against the last &quot;best take&quot; keyframe. Flags prop movement, lighting shifts, costume changes, actor position drift.
      </div>
      <MessageList agent="continuity" />
    </div>
  );
}
