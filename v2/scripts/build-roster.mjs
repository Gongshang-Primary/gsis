// Serve the same audited aSc readers as classic Roster. Keep one source copy.
import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

for (const file of ['jszip.min.js', 'converter.js', 'roster-model.js']) {
  await copyFile(
    new URL('../../roster-update/public/' + file, import.meta.url),
    new URL('../public/roster-asc-' + file, import.meta.url),
  );
}

// The Worker checks each private asset request. Ship the Roster module
// graph in one response. Keep the original editor, Excel and the aSc
// readers as on demand assets. Calendar runs its own unbundled entry.
await build({
  absWorkingDir: fileURLToPath(new URL('../public/',import.meta.url)),
  entryPoints: ['suite.js'],
  outfile: 'roster-start.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  external: ['./calendar-live.js','./calendar-helper-setup.js','./roster-asc-jszip.min.js','./roster-asc-converter.js'],
});
