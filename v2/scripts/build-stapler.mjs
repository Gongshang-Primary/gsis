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
          api.onLoad({ filter: /\/roster-import\.js$/ }, () => ({
            contents: 'export const importRoster=()=>false;',
          }));
          api.onLoad({ filter: /\/roster-(daily-report|stapler|baselines)\.js$/ }, () => ({
            contents: 'export const dailyReportPanel=()=>{}, sharedStapler=()=>{}, reuseDialog=()=>{};',
          }));
          // Keep network implementations out of the offline bundle.
          api.onLoad({ filter: /suite-(drive|whatsapp|stapler)\.js$/ }, () => ({
            contents:
              'export const ' +
              [
                'downloadStapler',
                'whatsappView',
                'setupRosterFolder',
                'uploadRosterReport',
                'pickAllocationFolder',
                'uploadAllocationLog',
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
  // Keep the supplied file intact. In the download, let comparison use the
  // same reader and validation without assigning anything to the active plan.
  let html = await read('offline/Stapler_v4_3.html');
  function replaceOnce(anchor, replacement) {
    if (!html.includes(anchor) || html.indexOf(anchor) !== html.lastIndexOf(anchor))
      throw Error('Review the STAPLER v4.3 integration at ' + anchor);
    html = html.replace(anchor, () => replacement);
  }
  replaceOnce('parseWorkbook(arrayBuffer){', 'parseWorkbook(arrayBuffer, preview=false){');
  replaceOnce('state.zip=zip;', 'if (!preview) state.zip=zip;');
  replaceOnce('state.workbookMeta=parsed;', 'if (!preview) state.workbookMeta=parsed;');
  replaceOnce('validateAndIngest(meta){', 'validateAndIngest(meta, preview=false){');
  replaceOnce(
    'state.sheetNames=workingSheets;',
    'if (preview) return {workingSheets, tiles}; state.sheetNames=workingSheets;',
  );
  replaceOnce(
    'state.subjects.map(subject=>',
    '[...new Set([...state.subjects,...state.tiles.map(t=>normalize(t.subject)).filter(Boolean)])].sort().map(subject=>',
  );
  html = html.replaceAll(
    '${state.classes.length} classes',
    '${new Set([...state.classes,...state.customClasses]).size} classes',
  );
  replaceOnce('Teacher timetable workbook<input', 'Import editable plan from Excel (optional)<input');
  replaceOnce(
    'load a teacher timetable workbook or a saved Stapler state.',
    'start a blank plan, import Excel or load a saved state.',
  );
  replaceOnce('</body>', '<script>' + (await read('offline/classic.js')) + '</script></body>');
  return isolated(html);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(file('public/stapler-4.3.json'), JSON.stringify({ html: await stapler43() }));
  const html = await staplerTemplate();
  await writeFile(file('public/stapler-offline.json'), JSON.stringify({ html }));
}
