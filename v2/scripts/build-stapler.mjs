import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const file = (path) => new URL('../' + path, import.meta.url);
const read = (path) => readFile(file(path), 'utf8');

// Only the shipped application scripts can execute, even with imported workbook values.
function isolated(html) {
  const allow = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/gi), ([, code]) => {
    const digest = createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('base64');
    return "'sha256-" + digest + "'";
  });
  const policy =
    "default-src 'none'; script-src " +
    allow.join(' ') +
    "; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  return html.replace(
    '<head>',
    () => '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">',
  );
}

export async function staplerTemplate() {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(file('.')),
    entryPoints: ['offline/stapler.js'],
    write: false,
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'es2022',
    define: { 'import.meta.url': 'location.href' },
    plugins: [
      {
        name: 'offline',
        setup(api) {
          // Keep network implementations out of the offline bundle.
          api.onLoad({ filter: /suite-(drive|whatsapp|stapler)\.js$/ }, () => ({
            contents:
              'export const ' +
              [
                'downloadStapler',
                'whatsappView',
                'setupRosterFolder',
                'uploadRosterReport',
                'connectDrive',
                'hasDrive',
                'prepareDrive',
                'uploadPrivate',
                'disconnectDrive',
              ]
                .map((key) => key + '=()=>false')
                .join(',') +
              ';',
          }));
          api.onLoad({ filter: /\/excel\.js$/ }, async () => {
            const contents = (await read('public/excel.js')).replace(
              /function excel\(\) {[\s\S]*?\n}/,
              'function excel(){return window.ExcelJS}',
            );
            if (contents.includes('exceljs.min.js')) throw Error('Review Excel loader for STAPLER');
            return { contents };
          });
        },
      },
    ],
  });
  const css = (
    await Promise.all(
      [
        'public/base.css',
        'public/table.css',
        'public/suite.css',
        'public/suite-roster.css',
        'offline/stapler.css',
      ].map(read),
    )
  ).join('\n');
  const inline = (js) =>
    js.replace(/\/\/# sourceMappingURL=.*$/gm, '').replace(/<\/script/gi, '<\\/script');
  const excel = inline(await read('node_modules/exceljs/dist/exceljs.min.js'));
  return isolated(
    (await read('offline/stapler.html'))
      .replace('{{CSS}}', () => css)
      .replace('{{EXCEL}}', () => excel)
      .replace('{{APP}}', () => inline(outputFiles[0].text)),
  );
}
export async function stapler43() {
  // The supplied standalone app is never served as executable HTML by the school domain.
  return isolated(await read('offline/Stapler_v4_3.html'));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(file('public/stapler-4.3.json'), JSON.stringify({ html: await stapler43() }));
  const html = await staplerTemplate();
  await writeFile(file('public/stapler-offline.json'), JSON.stringify({ html }));
}
