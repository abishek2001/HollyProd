export interface DemoShot {
  id: string;
  label: string;
  description: string;
  /** Backend proxy path — composed with the running backend URL at load time. */
  proxyPath: string;
  /** Direct upstream URL; used as a last-resort fallback if the backend is offline. */
  directUrl: string;
  startAt: number;
  endAt: number;
}

export interface SceneAngle {
  id: string;
  label: string;
  description: string;
  framing?: string;
  imageUrl: string;
}

/**
 * Three "shots" from the SAME source video — seeking to different timestamps
 * lets us fake a multi-take shoot from stock footage (fallback mode).
 */
const PROXY_PATH = '/api/demo/video/big-buck-bunny';
const DIRECT =
  'https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_640x360.m4v';

export const DEMO_SHOTS: DemoShot[] = [
  {
    id: 'shot-1',
    label: 'Stock — Wide',
    description: 'Fallback stock footage, wide establishing',
    proxyPath: PROXY_PATH,
    directUrl: DIRECT,
    startAt: 2,
    endAt: 18,
  },
  {
    id: 'shot-2',
    label: 'Stock — Medium',
    description: 'Fallback stock footage, medium',
    proxyPath: PROXY_PATH,
    directUrl: DIRECT,
    startAt: 40,
    endAt: 58,
  },
  {
    id: 'shot-3',
    label: 'Stock — Close',
    description: 'Fallback stock footage, closer framing',
    proxyPath: PROXY_PATH,
    directUrl: DIRECT,
    startAt: 120,
    endAt: 138,
  },
];

/**
 * The PRIMARY demo mode: 3 coherent camera angles of the SAME scripted scene,
 * generated on-demand by DALL-E on the backend. This is how real multi-camera
 * coverage works — one take, three perspectives.
 */
export type VideoSource =
  | { kind: 'webcam' }
  | { kind: 'demo'; shot: DemoShot }
  | { kind: 'scene'; angle: SceneAngle };

export function resolveVideoUrl(shot: DemoShot, backendUrl?: string): string {
  if (backendUrl) return `${backendUrl.replace(/\/$/, '')}${shot.proxyPath}`;
  return shot.directUrl;
}

export function resolveImageUrl(angle: SceneAngle, backendUrl?: string): string {
  if (/^https?:\/\//i.test(angle.imageUrl)) return angle.imageUrl;
  const base = (backendUrl || '').replace(/\/$/, '');
  return `${base}${angle.imageUrl}`;
}
