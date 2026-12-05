import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const assetDir = path.resolve('dist/assets');
const limitBytes = 1100 * 1024;
const files = await readdir(assetDir);
const jsFiles = files.filter((file) => file.endsWith('.js'));

if (jsFiles.length === 0) {
  console.error('Bundle check failed: no JavaScript assets found in dist/assets.');
  process.exit(1);
}

const oversized = [];
for (const file of jsFiles) {
  const size = (await stat(path.join(assetDir, file))).size;
  if (size > limitBytes) oversized.push({ file, size });
}

if (oversized.length) {
  for (const { file, size } of oversized) {
    console.error(`${file}: ${(size / 1024).toFixed(1)} KiB exceeds ${limitBytes / 1024} KiB`);
  }
  process.exit(1);
}

console.log(`Bundle check passed: ${jsFiles.length} JavaScript chunks are at most ${limitBytes / 1024} KiB each.`);
