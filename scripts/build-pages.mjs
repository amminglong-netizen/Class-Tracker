// Builds the app as a static site in docs/ for GitHub Pages
// (Settings → Pages → Branch: main, folder: /docs).
// One self-contained index.html + icons; data is saved in each visitor's browser.
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

execSync('npx vite build --mode demo', { stdio: 'inherit' });
rmSync('docs', { recursive: true, force: true });
mkdirSync('docs');
const links =
  '<link rel="icon" href="icon.svg" type="image/svg+xml" /><link rel="apple-touch-icon" href="apple-touch-icon.png" /><link rel="manifest" href="manifest.webmanifest" />';
const html = readFileSync('dist-demo/index.html', 'utf8').replace('<title>', `${links}<title>`);
writeFileSync('docs/index.html', html);
for (const f of ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) copyFileSync(`public/${f}`, `docs/${f}`);
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
manifest.start_url = './';
manifest.scope = './';
manifest.icons = manifest.icons.map((i) => ({ ...i, src: i.src.replace(/^\//, '') }));
writeFileSync('docs/manifest.webmanifest', JSON.stringify(manifest, null, 2));
writeFileSync('docs/.nojekyll', ''); // serve files as-is
console.log('docs/ ready for GitHub Pages');
