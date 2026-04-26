import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, 'src/**/*.{ts,tsx}'),
  ],
  theme: {
    extend: {
      colors: {
        // Near-black stage — pure xAI / Linear / Vercel darkroom.
        // Monochrome is the PRIMARY palette; semantic accents below
        // are used sparingly for differentiation.
        stage: {
          950: '#000000',
          900: '#060607',
          850: '#0a0b0d',
          800: '#0f1012',
          700: '#16171a',
          600: '#1d1e22',
          500: '#26282d',
          400: '#4a4d54',
          300: '#7e8089',
          200: '#babcc3',
          100: '#eaecf0',
        },
        // Semantic accents (used sparingly — never violet/purple):
        // red   → tally / recording / critical alert
        // mint  → success / captured / ready / live-stream ok
        // amber → warning / intermediate score / attention
        // sky   → info / AI insight / analysis
        // Legacy violet/purple tokens are aliased to WHITE so any
        // existing classNames render as neutral white — no color bleed.
        accent: {
          rose:            '#ef4444',  // tally red
          mint:            '#10b981',  // emerald
          amber:           '#f59e0b',  // premium amber
          gold:            '#f59e0b',
          sky:             '#60a5fa',  // steel blue
          // Retired color family — remapped to white:
          violet:          '#ffffff',
          'violet-bright': '#ffffff',
          purple:          '#ffffff',
        },
      },
      fontFamily: {
        // Geist is Vercel's font — used by Linear, Vercel, Arc, Raycast.
        // Falls back cleanly to Inter if Geist fails to load.
        sans: ['"Geist"', '"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', '"JetBrains Mono"', 'Consolas', 'monospace'],
        // Elegant display serif for big numbers / hero labels.
        display: ['"Instrument Serif"', '"Geist"', 'serif'],
      },
      boxShadow: {
        glow:       '0 0 32px 0 rgba(255,255,255,0.10)',
        'glow-sm':  '0 0 16px 0 rgba(255,255,255,0.07)',
        'glow-red': '0 0 20px 0 rgba(239,68,68,0.35)',
        card:       '0 8px 32px 0 rgba(0,0,0,0.6)',
        // Refined inner-ring for premium depth on cards / pills
        inset:      'inset 0 1px 0 0 rgba(255,255,255,0.06)',
      },
      backgroundImage: {
        'app-gradient':
          'linear-gradient(180deg, #000 0%, #060607 100%)',
        'panel-gradient':
          'linear-gradient(180deg, rgba(20,21,24,0.55) 0%, rgba(8,8,9,0.55) 100%)',
        'btn-primary':
          'linear-gradient(180deg, #ffffff 0%, #d4d6dc 100%)',
      },
      letterSpacing: {
        tightest: '-0.03em',
      },
    },
  },
  plugins: [],
};
