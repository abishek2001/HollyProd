export interface AppConfig {
  backendUrl: string;
  hasGemini: boolean;
  hasOpenAI: boolean;
  hasElevenLabs: boolean;
  hasGrok: boolean;
  geminiApiKey: string;
}

declare global {
  interface Window {
    hollyprod?: {
      getConfig: () => Promise<AppConfig>;
      platform: string;
      isElectron: boolean;
    };
  }
}

export async function getConfig(): Promise<AppConfig> {
  // Electron path: preload injects a real API key via IPC.
  if (window.hollyprod?.getConfig) {
    return window.hollyprod.getConfig();
  }
  // Browser-dev path: ask the backend for the same keys (localhost only).
  // This way `npm run dev` in a tab works identically to the Electron shell,
  // and updating `.env` + restarting the backend is enough — no Electron
  // relaunch needed.
  const backendUrl = 'http://127.0.0.1:8787';
  try {
    const res = await fetch(`${backendUrl}/api/config/public`);
    if (res.ok) {
      const cfg = await res.json();
      return {
        backendUrl: cfg.backendUrl ?? backendUrl,
        hasGemini:    !!cfg.hasGemini,
        hasOpenAI:    !!cfg.hasOpenAI,
        hasElevenLabs: !!cfg.hasElevenLabs,
        hasGrok:      !!cfg.hasGrok,
        geminiApiKey: cfg.geminiApiKey ?? '',
      };
    }
  } catch {
    // Backend offline — fall through to the empty-config default.
  }
  return {
    backendUrl,
    hasGemini: false,
    hasOpenAI: false,
    hasElevenLabs: false,
    hasGrok: false,
    geminiApiKey: '',
  };
}
