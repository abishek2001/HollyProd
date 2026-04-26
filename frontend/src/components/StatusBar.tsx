import { HardDrive, Cpu, Wifi, WifiOff } from 'lucide-react';
import { useAppStore } from '../store/appStore';

export default function StatusBar() {
  const { config, isLive, shots, sceneStatus } = useAppStore();
  return (
    <footer className="h-8 px-4 flex items-center justify-between border-t border-white/[0.06] bg-stage-950/60 backdrop-blur-md text-[10px] text-stage-400 font-mono uppercase tracking-wider shrink-0">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <HardDrive size={11} />
          <span>128GB / 1TB</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Cpu size={11} />
          <span>6 agents · {sceneStatus}</span>
        </div>
        <div>{shots.length} shots logged</div>
      </div>
      <div className="flex items-center gap-3">
        <span className={config?.hasGemini ? 'text-accent-mint' : 'text-stage-500'}>· Gemini</span>
        <span className={config?.hasOpenAI ? 'text-accent-mint' : 'text-stage-500'}>· OpenAI</span>
        <div className={`flex items-center gap-1.5 ${isLive ? 'text-accent-rose' : 'text-stage-500'}`}>
          {isLive ? <Wifi size={11} /> : <WifiOff size={11} />}
          <span>{isLive ? 'Live' : 'Idle'}</span>
        </div>
      </div>
    </footer>
  );
}
