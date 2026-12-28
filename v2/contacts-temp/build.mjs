import { mkdir, copyFile, readdir } from 'node:fs/promises';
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
