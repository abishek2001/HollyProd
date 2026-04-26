import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import tailwindConfig from './tailwind.config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default {
  plugins: [
    tailwindcss({
      ...tailwindConfig,
      content: [
        path.join(__dirname, 'index.html'),
        path.join(__dirname, 'src/**/*.{ts,tsx}'),
      ],
    }),
    autoprefixer(),
  ],
};
