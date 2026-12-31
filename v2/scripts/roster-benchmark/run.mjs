import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const workerd = require('workerd');
const folder = await mkdtemp(join(tmpdir(), 'gsis-roster-benchmark-'));
try {
  await mkdir(join(folder, 'sqlite'));
  await mkdir(join(folder, 'offline'));
  await copyFile(new URL('./workerd.capnp', import.meta.url), join(folder, 'workerd.capnp'));
  await build({
    entryPoints: [fileURLToPath(new URL('./fixture.mjs', import.meta.url))],
    outfile: join(folder, 'worker.js'),
    platform: 'browser',
    format: 'esm',
    bundle: true,
    external: ['cloudflare:workers'],
  });
  console.log('Local Roster benchmark · workerd ' + workerd.version);
  const result = spawnSync(workerd.default, ['test', 'workerd.capnp'], {
    cwd: folder,
    stdio: 'inherit',
    env: { TZ: 'Asia/Singapore' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
} finally {
  await rm(folder, { recursive: true, force: true });
}
