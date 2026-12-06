// Menulis stempel versi build: dist/version.json + <meta name="x-build"> di dist/index.html.
// Jalankan otomatis lewat script "build" (vite build && node scripts/stamp-version.mjs).
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

let git = '';
try {
  git = execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .trim();
} catch {
  git = '';
}

const stamp = git ? `${git}-${Date.now()}` : `${Date.now()}`;
const builtAt = new Date().toISOString();

writeFileSync(
  path.join(root, 'dist', 'version.json'),
  JSON.stringify({ v: stamp, builtAt }, null, 2) + '\n'
);

const indexPath = path.join(root, 'dist', 'index.html');
let html = readFileSync(indexPath, 'utf8');
const meta = `<meta name="x-build" content="${stamp}">`;
if (/<meta\s+name="x-build"[^>]*>/.test(html)) {
  html = html.replace(/<meta\s+name="x-build"[^>]*>/, meta);
} else if (/<head>/i.test(html)) {
  html = html.replace(/<head>/i, `<head>\n  ${meta}`);
} else {
  html = `${meta}\n${html}`;
}
writeFileSync(indexPath, html);

console.log(`Build stamp: ${stamp} (${builtAt})`);
