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

// Emit JavaScript as pure ASCII (non-ASCII → \uXXXX). Vietnamese text and
// regexes then work even if a host serves/embeds the page with the wrong
// character encoding (otherwise one mis-decoded regex blanks the whole app).
const toJs = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const toCss = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(6, '0'));
const toHtml = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => '&#x' + c.charCodeAt(0).toString(16) + ';');
/** Escape every non-ASCII character in a finished HTML page, per context. */
export function asciiHtml(html: string): string {
  return html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)|(<style\b[^>]*>)([\s\S]*?)(<\/style>)|([^<]+|<)/g, (_m, so, sc, se, to, tc, te, other) =>
    so ? so + toJs(sc) + se : to ? to + toCss(tc) + te : toHtml(other),
  );
}
const asciiOnly: Plugin = {
  name: 'ascii-only',
  enforce: 'post',
  // runs after minification (which would turn \u escapes back into raw characters)
  generateBundle(_opts, bundle) {
    for (const f of Object.values(bundle)) {
      if (f.type === 'chunk') f.code = toJs(f.code);
      else if (f.fileName.endsWith('.html') && typeof f.source === 'string') f.source = asciiHtml(f.source);
      else if (f.fileName.endsWith('.css') && typeof f.source === 'string') f.source = toCss(f.source);
    }
  },
};

// `npm run build:demo` produces one self-contained HTML file (local-storage
// demo mode, hash routing) that can be opened anywhere without a server.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'demo' ? [viteSingleFile(), stripPublicLinks] : []), asciiOnly],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: mode === 'demo' ? { outDir: 'dist-demo' } : undefined,
  test: { include: ['tests/**/*.test.ts'] },
}));
