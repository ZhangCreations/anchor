import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(resolve(__dirname, 'src/manifest.json'), 'utf-8'));

export default defineConfig({
  root: 'src',
  plugins: [react(), crx({ manifest })],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        // crxjs processes options_page and default_popup automatically,
        // but skips web_accessible_resources HTML — add it explicitly.
        blocked: resolve(__dirname, 'src/blocked/index.html'),
      },
    },
  },
});
