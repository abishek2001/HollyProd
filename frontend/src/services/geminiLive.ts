import { GoogleGenAI, Modality, type Session, type LiveServerMessage } from '@google/genai';

const MODEL = 'gemini-live-2.5-flash-preview';

export interface GeminiLiveCallbacks {
  onAudio?: (chunk: ArrayBuffer) => void;
  onText?: (text: string, isFinal: boolean) => void;
  /** Live transcript of what the DIRECTOR is saying into the mic. */
  onInputTranscript?: (text: string, isFinal: boolean) => void;
  /** Live transcript of what the AI is speaking back. */
  onOutputTranscript?: (text: string, isFinal: boolean) => void;
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  onTurnComplete?: () => void;
  onError?: (err: unknown) => void;
  onClose?: () => void;
}

const SYSTEM_INSTRUCTION = `
You are HollyProd's Orchestrator — the director's on-set AI co-pilot,
watching the shoot and listening to the director.

Rules of engagement:
- Stay silent until the director speaks. Do NOT narrate or volunteer observations.
- When the director asks a question, route it to the right specialist tool
  and then give a crisp one- or two-sentence answer in your own voice.
- If the director asks "which is the best angle?" or anything similar,
  call pick_best_angle — do NOT improvise. That agent sees the 3 pre-composed
  angles and picks one for you.
- For continuity questions (costume, props, lighting changes) call check_continuity.
- For "how should I shoot this?" / framing / lens questions call creative_suggest.
- For script/story/dialogue/intent questions call script_lookup.
- For "is this a VFX shot?" / post-production questions call vfx_analyze.
- analyze_frame is a general-purpose vision fallback when nothing else fits.

Style: terse, vivid, cinematic. Speak like a seasoned DP, not a chatbot.
Never hallucinate script content — if no script is loaded, say so.
`.trim();

const TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'analyze_frame',
        description: 'Deep vision analysis of the current frame (composition, lighting, subjects).',
        parameters: {
          type: 'OBJECT',
          properties: { context: { type: 'STRING' } },
        },
      },
      {
        name: 'check_continuity',
        description: 'Compare current frame with previous takes and flag inconsistencies.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'creative_suggest',
        description: 'Ask the Creative Director agent for cinematography suggestions.',
        parameters: {
          type: 'OBJECT',
          properties: { intent: { type: 'STRING', description: 'Emotional intent of the scene' } },
        },
      },
      {
        name: 'script_lookup',
        description: 'Answer a narrative/script question using the loaded script.',
        parameters: {
          type: 'OBJECT',
          properties: { question: { type: 'STRING' } },
          required: ['question'],
        },
      },
      {
        name: 'vfx_analyze',
        description: 'Flag this shot for post-production (VFX, color, stabilization).',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'pick_best_angle',
        description:
          'Ask the Creative Director agent to compare the 3 already-composed camera angles for THIS scene and pick the best one. Use for any "which angle / which shot / which camera is best" question.',
        parameters: {
          type: 'OBJECT',
          properties: {
            intent: {
              type: 'STRING',
              description: 'Optional — extra context / dramatic intent to weigh the choice.',
            },
          },
        },
      },
    ],
  },
];

export type FrameSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export class GeminiLiveClient {
  private session: Session | null = null;
  private ai: GoogleGenAI;
  private frameInterval: number | null = null;
  private videoEl: FrameSource | null = null;
  private canvas: HTMLCanvasElement;
  private audioContext: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private cb: GeminiLiveCallbacks = {};
  public isConnected = false;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({ apiKey, apiVersion: 'v1alpha' });
    this.canvas = document.createElement('canvas');
  }

  async connect(callbacks: GeminiLiveCallbacks = {}) {
    this.cb = callbacks;
    this.session = await this.ai.live.connect({
      model: MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        tools: TOOLS as any,
        // Surface text transcripts for both sides so the UI can
        // show a legible conversation even though the modality is voice.
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      } as any,
      callbacks: {
        onopen: () => { this.isConnected = true; },
        onmessage: (msg: LiveServerMessage) => this.handleMessage(msg),
        onerror: (e) => this.cb.onError?.(e),
        onclose: () => {
          this.isConnected = false;
          this.cb.onClose?.();
        },
      },
    });
  }

  private async handleMessage(msg: LiveServerMessage) {
    const sc = msg.serverContent as any;
    if (sc?.modelTurn?.parts) {
      for (const p of sc.modelTurn.parts) {
        if ((p as any).inlineData?.mimeType?.startsWith('audio/')) {
          const b64 = (p as any).inlineData.data as string;
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          this.cb.onAudio?.(bytes.buffer);
        }
        if ((p as any).text) this.cb.onText?.((p as any).text, false);
      }
    }
    // New in v1alpha: separate transcription fields for input (mic) and
    // output (model speech). Each arrives as partial text chunks followed
    // by a `finished: true` marker.
    if (sc?.inputTranscription?.text) {
      this.cb.onInputTranscript?.(
        sc.inputTranscription.text as string,
        !!sc.inputTranscription.finished,
      );
    }
    if (sc?.outputTranscription?.text) {
      this.cb.onOutputTranscript?.(
        sc.outputTranscription.text as string,
        !!sc.outputTranscription.finished,
      );
    }
    if (sc?.turnComplete) this.cb.onTurnComplete?.();

    const toolCalls = (msg as any).toolCall?.functionCalls as
      | { id: string; name: string; args: Record<string, unknown> }[]
      | undefined;
    if (toolCalls?.length && this.session) {
      const responses: { id: string; name: string; response: { output: unknown } }[] = [];
      for (const call of toolCalls) {
        try {
          const output = (await this.cb.onToolCall?.(call.name, call.args)) ?? { ok: true };
          responses.push({ id: call.id, name: call.name, response: { output } });
        } catch (err) {
          responses.push({ id: call.id, name: call.name, response: { output: { error: String(err) } } });
        }
      }
      await this.session.sendToolResponse({ functionResponses: responses as any });
    }
  }

  attachVideo(source: FrameSource, fps = 1) {
    this.videoEl = source;
    this._lastBlobUrl = null;
    this.canvas.width = 640;
    this.canvas.height = 360;
    if (this.frameInterval) clearInterval(this.frameInterval);
    this.frameInterval = window.setInterval(() => this.sendFrame(), Math.max(200, 1000 / fps));
  }

  private sourceReady(src: FrameSource): boolean {
    if (src instanceof HTMLVideoElement) return src.videoWidth > 0 && src.readyState >= 2;
    if (src instanceof HTMLImageElement) return src.complete && src.naturalWidth > 0;
    return src.width > 0 && src.height > 0;
  }

  private sendFrame() {
    if (!this.videoEl || !this.session) return;
    if (!this.sourceReady(this.videoEl)) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(this.videoEl, 0, 0, this.canvas.width, this.canvas.height);
      const dataUrl = this.canvas.toDataURL('image/jpeg', 0.55);
      const base64 = dataUrl.split(',')[1];
      this.session.sendRealtimeInput({
        media: { data: base64, mimeType: 'image/jpeg' },
      } as any);
    } catch (err) {
      // A cross-origin scene <img> without CORS taints the canvas, so
      // toDataURL throws a SecurityError. Fall back to fetching the image
      // URL as a blob and sending those bytes directly — this gives Gemini
      // the source frame unmodified, and is same-origin from the fetch API's
      // perspective so no canvas is involved.
      if (this.videoEl instanceof HTMLImageElement && this.videoEl.src) {
        this.sendImageViaFetch(this.videoEl.src).catch((e) => this.cb.onError?.(e));
        return;
      }
      this.cb.onError?.(err);
    }
  }

  private _lastBlobUrl: string | null = null;
  private async sendImageViaFetch(url: string) {
    if (!this.session) return;
    if (this._lastBlobUrl === url) return; // send each URL only once
    this._lastBlobUrl = url;
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const blob = await res.blob();
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
      const base64 = btoa(bin);
      this.session.sendRealtimeInput({
        media: { data: base64, mimeType: blob.type || 'image/png' },
      } as any);
    } catch (err) {
      this.cb.onError?.(err);
    }
  }

  async attachMic() {
    this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.audioContext = new AudioContext({ sampleRate: 16000 });
    const source = this.audioContext.createMediaStreamSource(this.micStream);
    this.scriptNode = this.audioContext.createScriptProcessor(4096, 1, 1);
    source.connect(this.scriptNode);
    this.scriptNode.connect(this.audioContext.destination);
    this.scriptNode.onaudioprocess = (ev) => {
      if (!this.session) return;
      const input = ev.inputBuffer.getChannelData(0);
      const pcm16 = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const b64 = this.arrayBufferToBase64(pcm16.buffer);
      try {
        this.session.sendRealtimeInput({
          media: { data: b64, mimeType: 'audio/pcm;rate=16000' },
        } as any);
      } catch (err) {
        this.cb.onError?.(err);
      }
    };
  }

  sendText(text: string) {
    this.session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true });
  }

  private arrayBufferToBase64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  async disconnect() {
    if (this.frameInterval) clearInterval(this.frameInterval);
    this.frameInterval = null;
    this.scriptNode?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    await this.audioContext?.close();
    this.audioContext = null;
    this.session?.close();
    this.session = null;
    this.isConnected = false;
  }
}
