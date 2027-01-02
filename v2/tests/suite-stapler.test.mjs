import ExcelJS from 'exceljs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { staplerTemplate, stapler43 } from '../scripts/build-stapler.mjs';
import { defaultQuotaSettings } from '../public/roster-quota.js';

const date = '2027-01-06';
function teachersSummary(fiveRows) {
  const row = cells => '<tr>' + cells.map(c => '<td>'+c+'</td>').join('') + '</tr>';
  const lesson = 'Math<br>4A<br>Lab<br>G1' + (fiveRows ? '<br>07:00 - 07:30' : '');
  const html = '<table>' + row(['','Monday','Tuesday','Wednesday','Thursday','Friday']) +
    row(['',0,0,0,0,0]) + row(['One','','Other date secret<br>3X<br>A<br>G',lesson,'','']) +
    '</table>';
  return { name:'summary.xls', mimeType:'application/vnd.ms-excel', buffer:Buffer.from(html) };
}
async function workbookFrom(dl) {
  const result = new ExcelJS.Workbook();
  await result.xlsx.readFile(await dl.path());
  assert.doesNotMatch(JSON.stringify(result.worksheets.map(sheet => sheet.getSheetValues())), /Other date secret/);
  return result;
}
function fixture() {
  const day = emptyDay(date);
  day.staff = ['Alpha', 'Beta', 'Gamma'].map((name, i) => ({
    id: 'secretPerson_' + i,
    name,
    group: 'EO',
    quota: '5',
    available: '1-6',
    private: 'secretExtra',
  }));
  day.lessons = [
    {
      id: 'secretLesson_1',
      teachers: ['secretPerson_0'],
      className: '1C',
      periods: '1-2',
      subject: 'EL',
      venue: 'B-04',
    },
    {
      id: 'secretLesson_2',
      teachers: ['secretPerson_0'],
      className: '1C',
      periods: '3',
      subject: 'PAL',
      venue: 'B-04',
    },
  ];
  day.absences = [{ id: 'secretAbsence', staff: 'secretPerson_0', periods: '1-3', note: 'secretMedical' }];
  day.assignments = [
    { demandId: 'secretLesson_1_1:secretPerson_0', staffId: 'secretPerson_1', origin: 'manual' },
    { demandId: 'secretLesson_2_3:shared', staffId: 'secretPerson_2', origin: 'peer' },
  ];
  const quotaInputs = {
    demand: 50,
    headcount: 2,
    average: 25,
    weeklyGivenByDate: { '2027-01-05': { secretPerson_0: 1, secretOther: 3 } },
    staff: [
      {
        id: 'secretPerson_0',
        name: 'Alpha',
        teaching: 18,
        form: 1,
        pd: 2,
        duties: 0,
        other: 0,
        offload: 0,
        employment: 'EO',
        specialists: [],
        employmentTags: [],
        details: 'secretDetails',
      },
      { id: 'secretOther', name: 'secretOther' },
    ],
  };
  const data = {
    days: { [date]: day, '2027-01-05': { staff: ['secretPrevious'] } },
    quotaSettings: defaultQuotaSettings(),
    runs: [{ text: 'secretRun' }],
    folderId: 'secretFolder',
    onDuty: { [date]: ['secretDuty'] },
    requests: [{ note: 'secretRequest' }],
  };
  return { data, quotaInputs };
}
test('Selected day strips contact, history, notes and original IDs, including shared cover', () => {
  const ctx = fixture();
  const snap = staplerSnapshot(ctx.data.days[date], ctx);
  assert.doesNotMatch(JSON.stringify(snap), /secret/);
  const rows = display(snap.data.days[date]);
  assert.deepEqual(
    rows.map((r) => r.cover),
    ['Beta', '', 'Gamma'],
  );
  assert.deepEqual(
    rows.map((r) => r.origin),
    ['manual', 'Unfilled', 'peer'],
  );
  assert.equal(snap.quotaInputs.staff.length, 1);
  assert.deepEqual(snap.quotaInputs.weeklyGivenByDate, { '2027-01-05': { s0001: 1 } });
});
test('Download through Roster then edit, allocate, export and reopen without a network', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gsis-stapler-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const online = await browser.newPage();
  const html = await staplerTemplate();
  const ctx = fixture();
  ctx.data.days[date].staff.push({...ctx.data.days[date].staff[1],name:'Delta',id:'secretPerson_3'});
  ctx.reliefExclusions=['secretPerson_3'];
  ctx.data.days[date].lessons[0].venue = '</script><script>window.injected=true</script>';
  await online.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<main></main><script type="module">
      import {mount} from './suite-roster.js';
      let mounted;
      window.show = (data,role,email) => {
       mounted?.destroy();
       mounted=mount(document.querySelector('main'),{...data,user:{role,email},status:()=>{}});
      };
    </script>`,
      });
    if (path.endsWith('stapler-4.3.json')) return route.fulfill({ json: { html: await stapler43() } });
    if (path.endsWith('.json')) return route.fulfill({ json: { html } });
    return route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await online.goto('https://roster.test/?date=' + date);
  const errors = [],
    connections = [];
  const press = (page, name) =>
    page.getByRole('button', { name, exact: true }).first().click({ timeout: 4000 });
  const download = async (page, name, target) => {
    const file = page.waitForEvent('download', { timeout: 5000 });
    await press(page, name);
    const dl = await file;
    if (target) await dl.saveAs(join(dir, target));
    return dl;
  };
  for (const [role, email, allowed] of [
    ['user', 'other', false],
    ['power', 'other', false],
    ['user', 'secretDuty', true],
    ['admin', 'admin', true],
  ]) {
    await online.evaluate(([...args]) => window.show(...args), [ctx, role, email]);
    await press(online, 'Download STAPLER');
    if (role === 'admin') {
      const original = await download(online, 'Download HTML', 'original.html');
      assert.equal(original.suggestedFilename(), 'Stapler_v4_3.html');
      await press(online, 'Download STAPLER');
    }
    await online.getByLabel('Offline tool').selectOption('roster');
    const include = online.getByLabel('Include the roster', { exact: false });
    assert.equal(await include.count(), allowed ? 1 : 0);
    if (allowed) await include.check();
    const dl = await download(online, 'Download HTML', allowed ? 'selected.html' : 'blank.html');
    assert.equal(dl.suggestedFilename(), 'GSiS STAPLER ' + date + '.html');
    const raw = await readFile(await dl.path(), 'utf8');
    const snapshot = JSON.parse(
      raw.match(/<script id="stapler-data" type="application\/json">(.+?)<\/script>/)[1],
    );
    assert.doesNotMatch(JSON.stringify(snapshot), /secret/);
    assert.equal(snapshot.data.days[date].staff.length, allowed ? 4 : 0);
    assert.deepEqual(snapshot.data.days[date].reliefExclusions,allowed ? ['s0004'] : undefined);
  }
  const offline = await browser.newContext({ offline: true, acceptDownloads: true });
  const page = await offline.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) connections.push(r.url());
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.setDefaultTimeout(4000);
  const open = async (name) => {
    await page.setContent(await readFile(join(dir, name), 'utf8'));
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /Publish|On duty SMC|WhatsApp|Requests|Archive|Download STAPLER/,
    );
  };
  const dialog = page.locator('dialog[open]');
  const confirm = async (title) => {
    await dialog.getByRole('button', { name: title, exact: true }).click();
    await dialog.waitFor({ state: 'detached' }).catch(async () => assert.fail(await dialog.innerText()));
    // The open attribute disappears before the close event removes its preview table.
    await page.locator('dialog:not([open])').first().waitFor({state:'detached'});
  };
  await open('blank.html');
  await press(page, 'Staff');
  assert.doesNotMatch(await page.locator('main').innerText(), /Alpha|Add from Deploy/);
  for (const five of [false,true]) {
    if (five) await open('blank.html');
    assert.match(await page.locator('.asc-guide').textContent(), /Older four row/);
    await press(page,'Import aSc');
    await dialog.getByLabel('Teachers Summary').setInputFiles(teachersSummary(five));
    await dialog.getByText('1 teacher · 1 lesson · '+date).waitFor();
    await confirm('Use this day');
    const plan = await workbookFrom(await download(page,'Export plan Excel'));
    assert.equal(plan.getWorksheet('Plan').getCell('A3').text, date);
    assert.equal(plan.getWorksheet('Plan').getCell('C3').text, '4A · G1');
    assert.equal(plan.getWorksheet('Plan').getCell('D3').text, 'Math');
  }
  const checkExcluded=async()=>{
    await press(page,'Staff');
    await page.getByText('Unavailable for new relief (1)',{exact:true}).click();
    assert.match(await page.locator('details[open]').filter({hasText:'Unavailable for new relief'}).innerText(),/Delta/);
  };
  await open('selected.html');
  await checkExcluded();
  await press(page, 'Relief calculations');
  assert.match(await page.locator('tbody').innerText(), /Alpha/);
  await press(page, 'Relief');
  await press(page, 'Auto relief');
  await confirm('Auto relief');
  assert.match(await page.locator('tbody').innerText(), /automatic/);
  assert.match(await page.locator('tbody').innerText(), /peer/);
  await press(page, 'Assign');
  await dialog.getByLabel('Cover', { exact: true }).selectOption({ label: 'Gamma' });
  await confirm('Save changes');
  assert.match(await page.locator('tbody tr').first().innerText(), /Gamma/);
  const relief = await workbookFrom(await download(page,'Export day to Excel'));
  assert.equal(relief.getWorksheet('Relief').getCell('G3').text, 'Gamma');
  for (const sheet of relief.worksheets) {
    assert.ok(sheet.getCell('A1').text.includes(date));
    sheet.eachRow((row,n) => { if (n > 2) assert.equal(row.getCell(1).text, date); });
  }
  await press(page, 'Runs');
  assert.doesNotMatch(await page.locator('main').innerText(), /Drive/);
  const report = await download(page, 'Download text');
  assert.match(await readFile(await report.path(), 'utf8'), /Beta/);
  await press(page, 'Staff');
  await press(page, 'Export Excel');
  const excel = await download(page, 'Export All', 'staff.xlsx');
  assert.equal((await readFile(await excel.path())).slice(0, 2).toString(), 'PK');
  await download(page, 'Export JSON', 'local.json');
  const savedRoster = JSON.parse(await readFile(join(dir, 'local.json'), 'utf8'));
  assert.deepEqual(savedRoster.data.days[date].reliefExclusions,['s0004']);
  for (const days of [123, [], {}]) {
    await press(page, 'Open JSON');
    await dialog.getByLabel('Choose a local backup').setInputFiles({
      name: 'invalid.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...savedRoster, data: { ...savedRoster.data, days } })),
    });
    await dialog.getByRole('button', { name: 'Open backup' }).click();
    await dialog.getByText('Choose a STAPLER JSON export.').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  }
  const retained = await download(page, 'Export JSON');
  assert.deepEqual(JSON.parse(await readFile(await retained.path(), 'utf8')), savedRoster);
  await download(page, 'Save HTML copy', 'saved.html');
  await press(page, 'I verified my saved copy');
  assert.equal(await page.locator('#state.dirty').count(), 0);
  await press(page, 'Edit');
  await dialog.getByLabel('TTb Name').fill('Synthetic edit');
  await confirm('Save changes');
  assert.equal(await page.locator('#state.dirty').count(), 1);
  await download(page, 'Export JSON');
  await press(page, 'Edit');
  await dialog.getByLabel('TTb Name').fill('Another edit');
  await confirm('Save changes');
  assert.equal(await page.getByRole('button', { name: 'I verified my saved copy' }).count(), 0);
  assert.equal(await page.locator('#state.dirty').count(), 1);

  const blocked = await browser.newPage({ offline: true, acceptDownloads: false });
  blocked.setDefaultTimeout(4000);
  await blocked.setContent(await readFile(join(dir, 'selected.html'), 'utf8'));
  await press(blocked, 'Staff');
  await press(blocked, 'Edit');
  await blocked.getByLabel('TTb Name', { exact: true }).fill('Unsaved teacher');
  await press(blocked, 'Save changes');
  assert.ok(await (await download(blocked, 'Export JSON')).failure());
  assert.equal(await blocked.locator('#state.dirty').count(), 1);
  const warning = blocked.waitForEvent('dialog');
  const leaving = blocked.goto('about:blank').catch(() => {});
  const prompt = await warning;
  assert.equal(prompt.type(), 'beforeunload');
  await prompt.dismiss();
  await leaving;
  assert.match(await blocked.locator('main').innerText(), /Unsaved teacher/);
  await blocked.close();
  await open('saved.html');
  assert.match(await page.locator('tbody tr').first().innerText(), /Gamma/);
  await press(page, 'Runs');
  assert.equal(await page.locator('tbody tr').count(), 1);
  await open('blank.html');
  await press(page, 'Staff');
  await press(page, 'Import Excel');
  await dialog.getByLabel('Workbook (.xlsx)').setInputFiles(join(dir, 'staff.xlsx'));
  await confirm('Save import');
  assert.match(await page.locator('tbody').innerText(), /Gamma/);
  await press(page, 'Open JSON');
  await dialog.getByLabel('Choose a local backup').setInputFiles(join(dir, 'local.json'));
  await confirm('Open backup');
  assert.match(await page.locator('tbody tr').first().innerText(), /Gamma/);
  await checkExcluded();
  const original = await readFile(join(dir, 'original.html'), 'utf8');
  assert.doesNotMatch(original, /secretPerson|secretDuty/);
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Week');
  for (const [d, name] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].entries()) {
    sheet.getCell(3, 2 + 4 * d).value = name;
    for (let i = 0; i < 4; i++) sheet.getCell(4, 2 + 4 * d + i).value = i;
  }
  for (const [i, name] of ['Teacher One', 'Teacher Two'].entries()) {
    const row = 5 + i * 4;
    sheet.getCell(row, 1).value = name;
    sheet.getCell(row, 6).value = 'Other date secret';
    sheet.getCell(row+1, 6).value = '3X';
    for (const [n, part] of ['Science', '5C', 'D1', 'Group 5'].entries())
      sheet.getCell(row + n, 2 + i).value = part;
  }
  await wb.xlsx.writeFile(join(dir, 'week.xlsx'));
  const loadOriginal = async () => {
    const screen = await offline.newPage();
    screen.on('pageerror', (e) => errors.push(e.message));
    screen.on('dialog', async (d) => {
      errors.push(d.message());
      await d.accept();
    });
    screen.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    screen.on('request', (r) => {
      if (/^https?:/.test(r.url())) connections.push(r.url());
    });
    screen.setDefaultTimeout(5000);
    await screen.setContent(original);
    return screen;
  };
  const editor = await loadOriginal();
  assert.match(await editor.locator('.asc-guide').textContent(), /Older four row/);
  await editor.locator('#eventName').fill('Sample exercise');
  await editor.locator('#fileInput').setInputFiles(join(dir, 'week.xlsx'));
  await editor
    .locator('#planSheetSelect')
    .selectOption('Week')
    .catch((e) => assert.fail(errors.join(' ') || e.message));
  await editor.locator('#planDaySelect').selectOption('Monday');
  await editor.locator('#affectedDate').fill('2027-01-04');
  await editor.locator('#applyAffectedDay').click();
  const json = await download(editor, 'Save Plan State', 'legacy.json');
  const parsed = JSON.parse(await readFile(await json.path(), 'utf8'));
  assert.equal(parsed.selectedDay, 'Monday');
  assert.equal(parsed.tiles.length, 2);
  assert.equal(parsed.version, '4.3');
  assert.equal(parsed.dayFormat, 1);
  assert.doesNotMatch(JSON.stringify(parsed), /Other date secret|workbookBase64/);
  const loaded = await loadOriginal();
  await loaded.locator('#setupLoadInput').setInputFiles(join(dir, 'legacy.json'));
  await loaded.locator('#exportBtn').waitFor({ state: 'visible' });
  for (const type of ['Plan','Relief']) {
    if (type === 'Relief') await loaded.locator('#navRelief').click();
    const exported = await download(loaded, 'Export '+type+' Excel');
    const result = await workbookFrom(exported);
    assert.deepEqual(result.worksheets.map(s=>s.name), ['2027-01-04']);
    const monday = result.getWorksheet('2027-01-04');
    assert.equal(monday.columnCount, 5);
    assert.equal(monday.getCell('B5').text, 'Science');
    assert.ok(monday.getCell('A1').text.includes(type+' · 2027-01-04'));
  }
  // Backups from the supplied v4.3 contained the entire workbook, even
  // for a relief decision on Monday. Opening one must discard Tuesday.
  const prior = structuredClone(parsed);
  delete prior.dayFormat;
  delete prior.periodsPerDay;
  delete prior.teachers;
  prior.workbookBase64=(await readFile(join(dir,'week.xlsx'))).toString('base64');
  prior.tiles.push({...prior.tiles[0], id:'t_other', day:'Tuesday', subject:'Other date secret'});
  prior.reliefAbsences=[{id:'absent',teacher:'Teacher One',periods:[0],reason:'Others',
    reasonOther:'Private reason',assignments:{0:'Teacher Two'}}];
  const migrated = await loadOriginal();
  await migrated.locator('#setupLoadInput').setInputFiles({
    name:'previous.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(prior)),
  });
  await migrated.locator('#exportBtn').waitFor({ state:'visible' });
  const saved = await download(migrated,'Save Plan State');
  assert.doesNotMatch(await readFile(await saved.path(),'utf8'),/Other date secret|workbookBase64/);
  await migrated.locator('#navRelief').click();
  const covered = await workbookFrom(await download(migrated,'Export Relief Excel'));
  const reliefDay=covered.getWorksheet('2027-01-04');
  assert.equal(reliefDay.getCell('B5').text,'Science (absent)');
  assert.equal(reliefDay.getCell('B9').text,'Science (for Teacher One)');
  assert.doesNotMatch(JSON.stringify(reliefDay.getSheetValues()),/Private reason/);
  const five = await loadOriginal();
  await five.locator('#eventName').fill('One day');
  await five.locator('#fileInput').setInputFiles(teachersSummary(true));
  await five.locator('#planSheetSelect').selectOption('Week');
  await five.locator('#planDaySelect').selectOption('Wednesday');
  await five.locator('#affectedDate').fill(date);
  await five.locator('#applyAffectedDay').click();
  const wednesday = await workbookFrom(await download(five, 'Export Plan Excel'));
  assert.equal(wednesday.getWorksheet(date).getCell('B5').text, 'Math');
  assert.deepEqual(connections, []);
  assert.deepEqual(errors, []);
});
