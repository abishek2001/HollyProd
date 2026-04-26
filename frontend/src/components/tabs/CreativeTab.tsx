import { useState } from 'react';
import MessageList from '../MessageList';
import { useAppStore } from '../../store/appStore';
import { Palette, ImageIcon, Loader2 } from 'lucide-react';

export default function CreativeTab() {
  const { backend, addMessage } = useAppStore();
  const [moodPrompt, setMoodPrompt] = useState('Neo-noir interrogation room, cold blue key light, moody shadows');
  const [moodBusy, setMoodBusy] = useState(false);
  const [moodImages, setMoodImages] = useState<string[]>([]);
  const [sbDesc, setSbDesc] = useState('Two detectives confront a suspect. Tension builds as truth unravels.');
  const [sbBusy, setSbBusy] = useState(false);
  const [sbPanels, setSbPanels] = useState<{ caption: string; image: string }[]>([]);

  const makeMood = async () => {
    if (!backend) return;
    setMoodBusy(true);
    try {
      const r = await backend.generateMoodBoard(moodPrompt);
      setMoodImages(r.images ?? []);
      addMessage({ agent: 'creative', level: 'info', title: 'Mood board generated', body: moodPrompt });
    } catch (e) {
      addMessage({ agent: 'creative', level: 'warn', title: 'Mood board failed', body: String(e) });
    }
    setMoodBusy(false);
  };

  const makeStoryboard = async () => {
    if (!backend) return;
    setSbBusy(true);
    try {
      const r = await backend.generateStoryboard(sbDesc, 4);
      setSbPanels(r.panels ?? []);
      addMessage({ agent: 'creative', level: 'info', title: 'Storyboard generated', body: sbDesc });
    } catch (e) {
      addMessage({ agent: 'creative', level: 'warn', title: 'Storyboard failed', body: String(e) });
    }
    setSbBusy(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-xs text-stage-400 uppercase tracking-wider mb-2">Creative Director</div>
        <MessageList agent="creative" />
      </div>

      <div className="border-t border-stage-800 pt-3">
        <div className="flex items-center gap-2 text-sm font-medium mb-2">
          <Palette size={14} className="text-accent-violet" /> Mood Board
        </div>
        <textarea
          value={moodPrompt}
          onChange={(e) => setMoodPrompt(e.target.value)}
          rows={2}
          className="w-full bg-stage-800 border border-stage-700 rounded-lg p-2 text-xs text-stage-100"
        />
        <button className="btn-primary mt-2" onClick={makeMood} disabled={moodBusy}>
          {moodBusy ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
          Generate
        </button>
        {moodImages.length > 0 && (
          <div className="grid grid-cols-2 gap-2 mt-3">
            {moodImages.map((src, i) => (
              <img key={i} src={src} alt="" className="rounded-lg border border-stage-700" />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-stage-800 pt-3">
        <div className="flex items-center gap-2 text-sm font-medium mb-2">
          <ImageIcon size={14} className="text-accent-mint" /> Storyboard
        </div>
        <textarea
          value={sbDesc}
          onChange={(e) => setSbDesc(e.target.value)}
          rows={2}
          className="w-full bg-stage-800 border border-stage-700 rounded-lg p-2 text-xs text-stage-100"
        />
        <button className="btn-primary mt-2" onClick={makeStoryboard} disabled={sbBusy}>
          {sbBusy ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
          Generate 4 panels
        </button>
        {sbPanels.length > 0 && (
          <div className="grid grid-cols-2 gap-2 mt-3">
            {sbPanels.map((p, i) => (
              <div key={i} className="border border-stage-700 rounded-lg overflow-hidden">
                <img src={p.image} alt="" />
                <div className="text-[11px] text-stage-300 p-1.5">{p.caption}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
