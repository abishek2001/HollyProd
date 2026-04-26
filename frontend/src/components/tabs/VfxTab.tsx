import MessageList from '../MessageList';

export default function VfxTab() {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-stage-400 uppercase tracking-wider">VFX & Post</div>
      <div className="text-xs text-stage-300">
        Flags shots for color grading, stabilization, green-screen separation, tracking points, masking areas.
      </div>
      <MessageList agent="vfx" />
    </div>
  );
}
