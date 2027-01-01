import { ascGuideHTML } from '../public/roster-asc-guide.js';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const file = (path) => new URL('../' + path, import.meta.url);
const read = (path) => readFile(file(path), 'utf8');

const inline = js =>
  js.replace(/\/\/# sourceMappingURL=.*$/gm, '').replace(/<\/script/gi, '<\\/script');
const script = js => '<script>' + inline(js) + '</script>';
async function readers(classic=false) {
  const files = ['roster-model.js','converter.js'];
  // Classic already embeds JSZip for its Class POV export and legacy states.
  if (!classic) files.unshift('jszip.min.js');
  const sources=await Promise.all(files.map(name=>read('../roster-update/public/'+name)));
  return [...sources,await read('offline/asc.js')].map(script).join('\n');
}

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
          api.onLoad({ filter: /\/roster-import\.js$/ }, async () => {
            const source = await read('public/roster-import.js');
            const cut = source.indexOf('let readers;');
            if (cut < 0 || !source.slice(0,cut).includes('export function baselineRows('))
              throw Error('Review offline aSc integration.');
            return { contents: source.slice(0,cut) + 'export const importRoster=()=>false;' };
          });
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
                'pickOpeningCsv',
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
  const localReaders = await readers();
  const excel = inline(await read('node_modules/exceljs/dist/exceljs.min.js'));
  return isolated(
    (await read('offline/stapler.html'))
      .replace('{{GUIDE}}', () => ascGuideHTML)
      .replace('{{READERS}}', () => localReaders)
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
  function replaceBlock(start,end,value) {
    const index = html.indexOf(start);
    const through = html.indexOf(end,index);
    if (index<0 || through<0) throw Error('Review STAPLER source from ' + start);
    replaceOnce(html.slice(index,through),value+'\n');
  }
  // Leave the supplied file untouched. A selected date becomes the entire
  // document. The original workbook and previous dates are never exported.
  replaceBlock('The workbook stays on this computer.', '</div>',
    'Choose the timetable week and the date in Plan. Save each date separately. You can compare a timetable without changing your plan.');
  replaceOnce('contains the complete workbook and full Plan + Relief state',
    'contains this date’s plan, staff and relief choices');
  replaceOnce('id="fileInput" type="file" accept=".xlsx"', 'id="fileInput" type="file" accept=".xls,.xlsx,.html,.htm"');
  replaceOnce('<div class="setupResume">', ascGuideHTML+'<div class="setupResume">');
  replaceBlock('async function handleFile(file){','function tileChanged(t){',
    'function handleFile(file){return window.classicDay.importFile(file);}');
  replaceBlock("async function exportWorkbook(mode='plan'){",'function statePayload(stateType)',
    'function exportWorkbook(mode){return window.classicDay.exportDay(mode);}');
  replaceOnce('fileName:state.fileName,workbookBase64:state.workbookBase64,',
    'dayFormat:1,teachers:state.teachers,periodsPerDay:state.periodsPerDay,');
  replaceBlock("const p=JSON.parse(await file.text());if(!['Staple','Stapler'].includes(p.app)",
    'const eventName=Object.prototype.hasOwnProperty.call(p,', 
    'return await window.classicDay.restore(file,(p,meta)=>{validateAndIngest(meta);');
  replaceOnce("}catch(e){alert('Could not load state:", "});}catch(e){alert('Could not load state:");
  replaceOnce('migrateLegacyLateNoRelief(p);ensureReliefSettings();',
    'window.classicDay.detach(true);migrateLegacyLateNoRelief(p);ensureReliefSettings();');
  replaceBlock('if(state.selectedSheet===sheet&&state.selectedDay===day&&state.selectedDate===date)',
    "$('#navInit').addEventListener", 
    "if(state.selectedDate)return; state.selectedSheet=sheet;state.selectedDay=day;state.selectedDate=date;window.classicDay.detach();renderAll();showStatus('Planning '+day+' · '+date,'ok');\n});");
  replaceOnce("$('#affectedDate').value=state.selectedDate||'';",
    "$('#affectedDate').value=state.selectedDate||'';for(const field of [week,day,$('#affectedDate'),$('#applyAffectedDay')])field.disabled=!!state.selectedDate;");
  // The source planner has its own whole-workspace bar. Bundle just the
  // shared table controls for each independent pane in the offline download.
  const marker = '/* Sheet scroll bars */';
  const css = await read('public/table.css');
  if (!css.includes(marker)) throw Error('Review shared table styles for STAPLER.');
  replaceOnce('</style>', css.slice(css.indexOf(marker)) + await read('offline/classic-tables.css') + '</style>');
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(file('.')),
    entryPoints: ['offline/classic.js'],
    write: false,
    bundle: true,
    format: 'iife',
    target: 'es2022',
  });
  const extensions = [await read('offline/classic-day.js'), outputFiles[0].text];
  replaceOnce('</body>', await readers(true) + script(await read('node_modules/exceljs/dist/exceljs.min.js')) +
    extensions.map(script).join('') + '</body>');
  return isolated(html);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(file('public/stapler-4.3.json'), JSON.stringify({ html: await stapler43() }));
  const html = await staplerTemplate();
  await writeFile(file('public/stapler-offline.json'), JSON.stringify({ html }));
}
