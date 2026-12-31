import { chromium } from '@playwright/test';
import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { stapler43 } from '../scripts/build-stapler.mjs';

test('Classic STAPLER creates a standalone plan and discards comparisons before JSON and Excel export', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('dialog', async (d) => {
    errors.push(d.message());
    await d.dismiss();
  });
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  t.after(() => assert.deepEqual(errors, []));
  const html = await stapler43();
  await page.setContent(html);
  await page.fill('#eventName', 'Mock exercise');
  await page.fill('#blankDate', '2027-01-04');
  await page.fill('#blankPeriods', '5');
  await page.click('#startBlank');
  await page.fill('#newTeacherName', 'Teacher 1');
  await page.click('#addTeacherBtn');
  await page.click('#addLesson');
  await page.selectOption('#lessonPeriod', '1');
  await page.fill('#lessonSubject', 'Math');
  await page.fill('#lessonClass', '4A');
  await page.fill('#lessonVenue', 'A1');
  await page.click('#lessonEditor button[type=submit]');
  const download = async (selector) => {
    const pending = page.waitForEvent('download');
    await page.click(selector);
    return readFile(await (await pending).path());
  };
  const snapshot = async () => {
    const s = JSON.parse(await download('#saveBtn'));
    delete s.savedAt;
    return s;
  };
  const original = await snapshot();
  assert.equal(original.selectedDay, 'Monday');
  assert.equal(original.tiles[0].subject, 'Math');
  // Exercise the generated loader itself, including a failure after ingestion.
  const failed = await page.evaluate(async plan => {
    const messages = [];
    const old = {alert:window.alert,confirm:window.confirm};
    const load = patch => loadState(new File([JSON.stringify({...plan,...patch})], 'backup.json'));
    try {
      window.alert = message => messages.push(message);
      window.confirm = () => true;
      const malformed = await load({reliefAbsences:[{id:'away',periods:'2'}]});
      const late = await load({teachers:['Replacement'],tiles:[],teacherSuspensions:[null]});
      window.confirm = () => false;
      const cancelled = await load({eventName:'Cancelled replacement'});
      return {malformed,late,cancelled,messages};
    } finally { Object.assign(window,old); }
  }, original);
  assert.equal(failed.malformed,false);
  assert.equal(failed.late,false);
  assert.equal(failed.cancelled,false);
  assert.equal(failed.messages.length,2);
  assert.match(failed.messages[0], /saved absence periods/);
  assert.match(failed.messages[1], /Could not load state/);
  await page.locator('#teacherGrid').getByText('Math', {exact:true}).waitFor();
  assert.deepEqual(await snapshot(), original);
  const wb = new ExcelJS.Workbook();
  for (const name of ['Odd Week', 'Even Week']) {
    const sheet = wb.addWorksheet(name);
    for (const [i, day] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].entries()) {
      sheet.getCell(3, 2 + i * 5).value = day;
      for (let p = 0; p < 5; p++) sheet.getCell(4, 2 + i * 5 + p).value = p;
    }
    sheet.getCell('A5').value = 'Teacher 1';
    sheet.getCell('C5').value = name === 'Even Week' ? 'Math' : 'Baseline only';
    sheet.getCell('C6').value = '4A';
    sheet.getCell('C7').value = 'A1';
    sheet.getCell('C8').value = '';
  }
  const buffer = await wb.xlsx.writeBuffer();
  await page.click('#comparePlan');
  const dialog = page.getByRole('dialog', { name: 'Compare baseline' });
  await dialog
    .locator('input')
    .setInputFiles({ name: 'Private.xlsx', mimeType: 'application/octet-stream', buffer });
  await dialog.locator('select').selectOption('Odd Week');
  await dialog.getByText(/Baseline only/).waitFor();
  assert.equal(await dialog.locator('tbody tr').count(), 1);
  await dialog.locator('select').selectOption('Even Week');
  await dialog.getByText(/No differences/).waitFor();
  await dialog.getByRole('button', { name: 'Close' }).click();
  assert.deepEqual(await snapshot(), original);
  const excel = await download('#exportBtn');
  const plan = new ExcelJS.Workbook();
  await plan.xlsx.load(excel);
  assert.equal(plan.worksheets.length, 1);
  assert.equal(plan.getWorksheet('2027-01-04').getCell('C5').text, 'Math');
  assert.equal(plan.getWorksheet('2027-01-04').getCell('A5').text, 'Teacher 1');
  assert.ok(plan.worksheets[0].getCell('A1').text.includes('2027-01-04'));
  assert.doesNotMatch(JSON.stringify(plan.worksheets[0].getSheetValues()), /Baseline only|Odd Week|Even Week|Private\.xlsx/);
  const json = await download('#saveBtn');
  await page.reload();
  await page.setContent(html);
  await page
    .locator('#setupLoadInput')
    .setInputFiles({ name: 'resume.json', mimeType: 'application/json', buffer: json });
  await page.locator('#teacherGrid').getByText('Math', { exact: true }).waitFor();
  assert.deepEqual(await snapshot(), original);
  await page.click('#navRelief');
  await page.locator('#absentTeacher').waitFor();
  await page.click('#reliefSettingsBtn');
  await page.locator('#noCountSubjectSettings input[value="Math"]').waitFor({ state: 'attached' });
});
