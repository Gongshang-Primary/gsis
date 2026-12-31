// Serve the same audited aSc readers as classic Roster. Keep one source copy.
import { copyFile } from 'node:fs/promises';

for (const file of ['jszip.min.js', 'converter.js', 'roster-model.js']) {
  await copyFile(
    new URL('../../roster-update/public/' + file, import.meta.url),
    new URL('../public/roster-asc-' + file, import.meta.url),
  );
}
