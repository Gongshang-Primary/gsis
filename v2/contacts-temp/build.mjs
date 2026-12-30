import { mkdir, copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
const out = new URL('../.wrangler/contacts-temp/', import.meta.url);
const source = new URL('../public/', import.meta.url);
await mkdir(out, { recursive: true });
const shared = [
  'ui.js',
  'users.js',
  'users.css',
  'table.js',
  'table.css',
  'base.css',
  'excel.js',
  'exceljs.min.js',
];
for (const name of await readdir(source)) {
  if (/^contacts[-.]/.test(name) || shared.includes(name))
    await copyFile(new URL(name, source), new URL(name, out));
}

// Use a fixed asset prefix at both / and /temp/. Leave the original site's assets and API intact.
const shell = await readFile(new URL('contacts.html', source), 'utf8');
await writeFile(
  new URL('contacts.html', out),
  shell.replace('<head>', '<head><base href="/temp/" />').replace('>V2</small>', '>v0.9</small>'),
);
// Preserve the original administration and recovery tools. The deployed Pages bundle is 0.9.9o.
const original = await readFile(new URL('../../contacts-update/public/index.html', import.meta.url), 'utf8');
await writeFile(
  new URL('classic.html', out),
  original.replaceAll('0.9.9y', '0.9.9o').replace('<head>', '<head><base href="/">'),
);
