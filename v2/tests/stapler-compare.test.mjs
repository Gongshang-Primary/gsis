import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { compareLessons } from '../offline/compare.js';
import { staplerTemplate } from '../scripts/build-stapler.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

test('Comparison expands periods and keeps co-teaching, parallel classes and suspensions distinct', () => {
  const lesson = { className: '2P', subject: 'EL', teachers: ['A', 'B'], periods: '1-2', venue: 'Hall' };
  const split = [1, 2].map((periods) => ({ ...lesson, periods, teachers: ['B', 'A'] }));
  assert.deepEqual(compareLessons(split, [lesson]), { matches: 2, changes: [] });
  const diff = compareLessons(
    [...split, { ...lesson, periods: '1', teachers: ['C'] }],
    [split[0], { ...split[1], suspended: true }],
  );
  assert.equal(diff.changes.length, 2);
  assert.match(diff.changes[0][3], /Hall · C/);
  assert.match(diff.changes[1][2], /Suspended/);
  const changed=compareLessons([{...lesson,groupOnly:true}],[lesson]);
  assert.equal(changed.matches,0);
  assert.equal(changed.changes.length,2);
  assert.match(changed.changes[0][3],/TG only/);
  assert.throws(() => compareLessons([], [{ ...lesson, teachers: [undefined] }]), /teachers/);
});

const date = '2027-01-04';
function backup(dayDate, who) {
  const day = emptyDay(dayDate);
  day.staff.push({ name: who, id: 's1', group: 'EO', quota: '2', baseline: true });
  day.lessons.push({
    id: 'l1',
    className: '2P',
    subject: 'EL',
    teachers: ['s1'],
    periods: '1-2',
    venue: 'Hall',
  });
  return { format: 'gsis-stapler/2', date: dayDate, data: { days: { [dayDate]: day }, runs: [] } };
}

test('Offline V2 compares Excel or JSON locally, discards views and never saves comparison links', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(12000);
  const requests = [],
    errors = [];
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  const plan = backup(date, 'Current');
  plan.data.days[date].lessons[0].groupOnly=true;
  const input = structuredClone(plan);
  input.data.days[date].baselineId = 'external-link';
  input.data.days[date].lessons[0].sourceLesson = 'old-link';
  const template = await staplerTemplate();
  await page.setContent(template.replace('__STAPLER_DATA__', () => JSON.stringify(input)));
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  async function save(name) {
    const download = page.waitForEvent('download');
    await click(name);
    return await (await download).path();
  }
  await click('Timetable');
  await click('Export Excel');
  const excel = await save('Export All');
  await click('Compare baseline');
  const file = page.getByLabel('Baseline timetable');
  await file.setInputFiles({
    name: 'reference.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await readFile(excel),
  });
  await page.getByText(/2 unchanged · 0 different/).waitFor();
  // The previous six column export did not identify group only lessons.
  const {default:ExcelJS}=await import('exceljs');
  const previous=new ExcelJS.Workbook();
  const sheet=previous.addWorksheet('Timetable');
  sheet.addRow(['Periods','Class / TG','Subject','Venue','TTb Names','Suspended']);
  sheet.addRow(['1-2','2P','EL','Hall','Current','No']);
  await file.setInputFiles({name:'previous.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await previous.xlsx.writeBuffer())});
  await page.getByText(/0 unchanged · 2 different/).waitFor();
  assert.match(await page.locator('dialog').innerText(),/TG only/);
  const different = '2027-01-05';
  const reference = backup(different, 'Unrelated Teacher');
  await file.setInputFiles({
    name: 'temporary-reference.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(reference)),
  });
  await page.getByLabel('Baseline date').selectOption(different);
  await page.getByText(/0 unchanged · 2 different/).waitFor();
  const view = await page.locator('dialog').innerText();
  assert.match(view, /Unrelated Teacher/);
  assert.match(view, /Current/);
  await click('Close');
  await click('Compare baseline');
  assert.equal(await file.inputValue(), '');
  assert.doesNotMatch(await page.locator('dialog').innerText(), /Unrelated Teacher/);
  await click('Close');
  assert.equal(await page.locator('#state.dirty').count(), 0);
  assert.deepEqual(JSON.parse(await readFile(await save('Export JSON'), 'utf8')), plan);
  const saved = await readFile(await save('Save HTML copy'), 'utf8');
  assert.doesNotMatch(saved, /Unrelated Teacher|temporary-reference|external-link|old-link/);
  await page.setContent(saved);
  await click('Timetable');
  assert.match(await page.locator('tbody').innerText(), /Current/);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});
