/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The single-file demo has no /public files: drop links to them.
const stripPublicLinks: Plugin = {
  name: 'strip-public-links',
  transformIndexHtml: (html) => html.replace(/\s*<link rel="(icon|apple-touch-icon|manifest)"[^>]*>/g, ''),
};

// `npm run build:demo` produces one self-contained HTML file (local-storage
// demo mode, hash routing) that can be opened anywhere without a server.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'demo' ? [viteSingleFile(), stripPublicLinks] : [])],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: mode === 'demo' ? { outDir: 'dist-demo' } : undefined,
  test: { include: ['tests/**/*.test.ts'] },
}));
