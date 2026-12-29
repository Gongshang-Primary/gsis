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
