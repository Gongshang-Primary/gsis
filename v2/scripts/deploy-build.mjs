import { reviewedImages } from '../server/manual-images.mjs';
// Identify the static Deploy UI without disclosing a Git ref or any plan data.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
const dir = new URL('../public/', import.meta.url);
const hash = createHash('sha256');
for (const file of (await readdir(dir)).sort()) {
  if (!/\.(js|css|html)$/.test(file) || /^(suite-|roster-|contacts-)/.test(file)) continue;
  hash.update(file).update('\0').update(await readFile(new URL(file, dir))).update('\0');
}
await writeFile(new URL('deploy-build.json', dir), JSON.stringify({ build: hash.digest('hex').slice(0, 10) }));

// A normal source checkout contains no private school images. A school build
// can supply a reviewed image pack before running npm run assets.
const images = await readdir(new URL('manual/images/', dir), { withFileTypes: true }).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
const names = images.filter(entry => entry.isFile() && reviewedImages.has(entry.name) && /^[\w.-]+\.(webp|jpe?g)$/i.test(entry.name))
  .map(entry => entry.name).sort();
await writeFile(new URL('manual/image-set.js', dir), 'export const installed = ' + JSON.stringify(names) + ';\n');
