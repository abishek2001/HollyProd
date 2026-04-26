import { useEffect, useRef, useState } from 'react';

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  showGuides: boolean;
  showFocus: boolean;
  showLighting: boolean;
}

export default function FrameOverlays({ videoRef, showGuides, showFocus, showLighting }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [brightness, setBrightness] = useState(0);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.videoWidth > 0) {
        canvas.width = video.clientWidth;
        canvas.height = video.clientHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) draw(ctx, canvas.width, canvas.height);
        if (showLighting) estimateBrightness(video);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [showGuides, showFocus, showLighting, videoRef]);

  const draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    ctx.clearRect(0, 0, w, h);

    if (showGuides) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo((w / 3) * i, 0);
        ctx.lineTo((w / 3) * i, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, (h / 3) * i);
        ctx.lineTo(w, (h / 3) * i);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(166, 120, 255, 0.35)';
      ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
    }

    if (showFocus) {
      const fw = w * 0.28;
      const fh = h * 0.4;
      const fx = (w - fw) / 2;
      const fy = (h - fh) / 2;
      ctx.strokeStyle = 'rgba(77, 219, 158, 0.8)';
      ctx.lineWidth = 1.5;
      const corner = 14;
      [
        [fx, fy, 1, 1],
        [fx + fw, fy, -1, 1],
        [fx, fy + fh, 1, -1],
        [fx + fw, fy + fh, -1, -1],
      ].forEach(([x, y, dx, dy]) => {
        ctx.beginPath();
        ctx.moveTo(x + corner * dx, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + corner * dy);
        ctx.stroke();
      });
    }
  };

  const estimateBrightness = (video: HTMLVideoElement) => {
    const off = document.createElement('canvas');
    off.width = 32; off.height = 18;
    const octx = off.getContext('2d');
    if (!octx) return;
    octx.drawImage(video, 0, 0, 32, 18);
    const data = octx.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    setBrightness(Math.round(sum / (data.length / 4)));
  };

  return (
    <>
      <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none" />
      {showLighting && (
        <div className="absolute top-3 right-3 px-2 py-1 rounded bg-black/50 text-xs font-mono text-stage-200 flex items-center gap-2">
          <span className={brightness < 50 ? 'text-accent-rose' : brightness > 200 ? 'text-accent-amber' : 'text-accent-mint'}>
            ●
          </span>
          Exposure {brightness}
          {brightness < 50 && <span className="text-accent-rose ml-1">LOW</span>}
          {brightness > 200 && <span className="text-accent-amber ml-1">HOT</span>}
        </div>
      )}
    </>
  );
}
