/**
 * BrowserVoiceClient v3
 *
 * Hold-to-record → MediaRecorder → Whisper → orchestrator → OpenAI TTS.
 *
 * Guards:
 *   - Minimum hold duration (~550 ms) before we hit Whisper (API needs ≥0.1s audio)
 *   - Minimum blob size so empty taps never reach the server
 *   - requestData() before stop() so the last chunk is not lost
 */

export interface VoiceCallbacks {
  onInputTranscript?: (text: string, isFinal: boolean) => void;
  onOutputTranscript?: (text: string, isFinal: boolean) => void;
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  onTurnComplete?: () => void;
  onError?: (err: unknown) => void;
  onClose?: () => void;
}

export type VoiceFrameSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

/** Minimum ms the director must hold the orb before release counts as a clip. */
const MIN_RECORD_MS = 550;
/** Ignore tiny blobs (accidental taps). */
const MIN_BLOB_BYTES = 2500;

export class BrowserVoiceClient {
  private cb: VoiceCallbacks = {};
  private backendUrl = 'http://127.0.0.1:8787';

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private mimeType = 'audio/webm;codecs=opus';
  private recordStartedAt = 0;

  private canvas: HTMLCanvasElement;
  private videoEl: VoiceFrameSource | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  /** Provider returns either { plateUrl } (backend fetches) or { frame } (data URL). */
  private frameProvider: (() => Promise<{ plateUrl?: string; frame?: string }>) | null = null;
  /** Provider returns the list of camera slots that have footage uploaded. */
  private camerasProvider: (() => string[]) | null = null;

  public isConnected = false;

  constructor(backendUrl?: string) {
    if (backendUrl) this.backendUrl = backendUrl.replace(/\/$/, '');
    this.canvas = document.createElement('canvas');
    this.canvas.width = 640;
    this.canvas.height = 360;
  }

  setFrameProvider(p: (() => Promise<{ plateUrl?: string; frame?: string }>) | null) {
    this.frameProvider = p;
  }

  setCamerasProvider(p: (() => string[]) | null) {
    this.camerasProvider = p;
  }

  /** Returns { frame, plateUrl } to include in the orchestrator request. */
  private async _obtainPlate(): Promise<{ frame: string; plateUrl?: string }> {
    if (this.frameProvider) {
      try {
        const result = await this.frameProvider();
        if (result.plateUrl) {
          console.log('[BrowserVoice] plate via URL:', result.plateUrl);
          return { frame: '', plateUrl: result.plateUrl };
        }
        if (result.frame && result.frame.length > 100) {
          console.log('[BrowserVoice] plate via dataUrl bytes=', result.frame.length);
          return { frame: result.frame };
        }
        console.warn('[BrowserVoice] frameProvider returned empty');
      } catch (err) {
        console.warn('[BrowserVoice] frameProvider threw:', err);
      }
    }
    const frame = this._captureFrame();
    return { frame };
  }

  async connect(callbacks: VoiceCallbacks = {}) {
    this.cb = callbacks;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (err) {
      this.cb.onError?.(`Microphone access denied: ${err}`);
      return;
    }

    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ];
    this.mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'audio/webm';
    this.isConnected = true;
  }

  attachVideo(source: VoiceFrameSource) {
    this.videoEl = source;
  }

  startRecording() {
    if (!this.stream || !this.isConnected) return;
    if (this.recorder?.state === 'recording') return;

    this.currentAudio?.pause();
    this.currentAudio = null;

    this.chunks = [];
    this.recordStartedAt = Date.now();
    try {
      this.recorder = new MediaRecorder(this.stream, { mimeType: this.mimeType });
    } catch {
      this.recorder = new MediaRecorder(this.stream);
    }
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    // 250 ms slices — fewer callbacks, fatter chunks for short utterances
    this.recorder.start(250);
  }

  async stopRecording() {
    const recorder = this.recorder;
    if (!recorder || recorder.state !== 'recording') return;

    const elapsed = Date.now() - this.recordStartedAt;
    if (elapsed < MIN_RECORD_MS) {
      try { recorder.stop(); } catch {}
      this.recorder = null;
      this.chunks = [];
      this.cb.onError?.('RECORDING_TOO_SHORT');
      this.cb.onTurnComplete?.();
      return;
    }

    try { recorder.requestData(); } catch {}

    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      try { recorder.stop(); } catch { resolve(); }
    });
    this.recorder = null;

    const ext = this.mimeType.includes('webm') ? 'webm'
               : this.mimeType.includes('ogg')  ? 'ogg'
               : this.mimeType.includes('mp4')  ? 'mp4'
               : 'webm';
    const blob = new Blob(this.chunks, { type: this.mimeType });
    this.chunks = [];

    if (blob.size < MIN_BLOB_BYTES) {
      this.cb.onError?.('RECORDING_TOO_SHORT');
      this.cb.onTurnComplete?.();
      return;
    }

    let transcript = '';
    try {
      const fd = new FormData();
      fd.append('audio', blob, `recording.${ext}`);
      const res = await fetch(`${this.backendUrl}/api/voice/transcribe`, {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        let detail = `${res.status}`;
        try {
          const errBody = await res.json() as { detail?: string };
          if (errBody.detail) detail = String(errBody.detail);
        } catch { /* ignore */ }
        throw new Error(detail);
      }
      const data = await res.json() as { text?: string };
      transcript = (data.text ?? '').trim();
    } catch (err) {
      this.cb.onError?.(`Transcription failed: ${err}`);
      this.cb.onTurnComplete?.();
      return;
    }

    if (!transcript) {
      this.cb.onError?.('NO_SPEECH_DETECTED');
      this.cb.onTurnComplete?.();
      return;
    }

    // Director line — always final from Whisper
    this.cb.onInputTranscript?.(transcript, true);

    const plate = await this._obtainPlate();
    let answer = '';
    try {
      const res = await fetch(`${this.backendUrl}/api/orchestrator/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: transcript, frame: plate.frame, plate_url: plate.plateUrl, available_cameras: this.camerasProvider?.() ?? [] }),
      });
      if (!res.ok) throw new Error(`Orchestrator HTTP ${res.status}`);
      const data = await res.json() as {
        answer: string;
        agents_used?: Array<{ name: string; result: unknown }>;
      };
      answer = data.answer ?? '';

      if (data.agents_used) {
        for (const { name, result } of data.agents_used) {
          await this.cb.onToolCall?.(name, result as Record<string, unknown>);
        }
      }
    } catch (err) {
      this.cb.onError?.(`Orchestrator failed: ${err}`);
      this.cb.onTurnComplete?.();
      return;
    }

    if (!answer) {
      this.cb.onTurnComplete?.();
      return;
    }

    this.cb.onOutputTranscript?.(answer, false);

    try {
      const res = await fetch(`${this.backendUrl}/api/voice/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: answer }),
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
      const audioBlob = await res.blob();
      const url = URL.createObjectURL(audioBlob);
      const audio = new Audio(url);
      this.currentAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        this.currentAudio = null;
        this.cb.onOutputTranscript?.(answer, true);
        this.cb.onTurnComplete?.();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        this.cb.onOutputTranscript?.(answer, true);
        this.cb.onTurnComplete?.();
      };
      await audio.play();
    } catch (err) {
      this.cb.onError?.(`TTS failed (text shown): ${err}`);
      this.cb.onOutputTranscript?.(answer, true);
      this.cb.onTurnComplete?.();
    }
  }

  async sendText(text: string) {
    const plate = await this._obtainPlate();
    await this._ask(text, plate.frame, plate.plateUrl);
  }

  /** Like sendText, but with an explicit pre-captured plate. */
  async sendTextWithFrame(text: string, frame: string, plateUrl?: string) {
    await this._ask(text, frame, plateUrl);
  }

  private async _ask(text: string, frame: string, plateUrl?: string) {
    if (!text.trim()) return;
    this.cb.onInputTranscript?.(text.trim(), true);

    let answer = '';
    try {
      const res = await fetch(`${this.backendUrl}/api/orchestrator/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text.trim(), frame, plate_url: plateUrl, available_cameras: this.camerasProvider?.() ?? [] }),
      });
      if (!res.ok) throw new Error(`Orchestrator HTTP ${res.status}`);
      const data = await res.json() as {
        answer: string;
        agents_used?: Array<{ name: string; result: unknown }>;
      };
      answer = data.answer ?? '';
      if (data.agents_used) {
        for (const { name, result } of data.agents_used) {
          await this.cb.onToolCall?.(name, result as Record<string, unknown>);
        }
      }
    } catch (err) {
      this.cb.onError?.(err);
      this.cb.onTurnComplete?.();
      return;
    }

    if (!answer) { this.cb.onTurnComplete?.(); return; }
    this.cb.onOutputTranscript?.(answer, false);

    try {
      const res = await fetch(`${this.backendUrl}/api/voice/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: answer }),
      });
      const audioBlob = await res.blob();
      const url = URL.createObjectURL(audioBlob);
      const audio = new Audio(url);
      this.currentAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        this.cb.onOutputTranscript?.(answer, true);
        this.cb.onTurnComplete?.();
      };
      audio.onerror = () => {
        this.cb.onOutputTranscript?.(answer, true);
        this.cb.onTurnComplete?.();
      };
      await audio.play();
    } catch {
      this.cb.onOutputTranscript?.(answer, true);
      this.cb.onTurnComplete?.();
    }
  }

  private _captureFrame(): string {
    if (!this.videoEl) {
      console.warn('[BrowserVoice] _captureFrame: no videoEl attached');
      return '';
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      console.warn('[BrowserVoice] _captureFrame: no 2d context');
      return '';
    }
    try {
      ctx.drawImage(this.videoEl as CanvasImageSource, 0, 0, this.canvas.width, this.canvas.height);
    } catch (err) {
      console.error('[BrowserVoice] _captureFrame: drawImage failed', err);
      return '';
    }
    try {
      const url = this.canvas.toDataURL('image/jpeg', 0.7);
      if (!url || url.length < 100) {
        console.warn('[BrowserVoice] _captureFrame: tiny data url, likely tainted canvas', url?.length);
        return '';
      }
      console.log('[BrowserVoice] _captureFrame: ok bytes=', url.length);
      return url;
    } catch (err) {
      console.error('[BrowserVoice] _captureFrame: toDataURL failed (canvas tainted by cross-origin image without CORS)', err);
      return '';
    }
  }

  async attachMic() { /* mic acquired in connect() */ }

  async disconnect() {
    this.isConnected = false;
    try { this.recorder?.stop(); } catch {}
    this.recorder = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.currentAudio?.pause();
    this.currentAudio = null;
    // Intentionally no onClose here — CameraPanel.stopLive owns teardown so
    // replacing the client during startLive() does not flip isLive false.
  }
}
