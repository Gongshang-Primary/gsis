import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import ExcelJS from 'exceljs';

test('Dated timetable views share lesson labels, guard proposals and export the visible fields', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
      <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/suite.css">
      <link rel="stylesheet" href="/roster-classic.css"><link rel="stylesheet" href="/roster-operations.css">
      <link rel="stylesheet" href="/roster-timetable.css"><main id="content" class="roster-online"></main>`,
      });
    return route.fulfill({
      contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async () => {
    const { timetable } = await import('./roster-timetable.js');
    const { panel } = await import('./suite-calendar-ui.js');
    const date = '2027-01-05';
    const day = {
      date,
      staff: [
        { id: 't1', name: 'Alpha' },
        { id: 't2', name: 'Beta' },
      ],
      lessons: [
        { teachers: ['t2', 't1'], className: '1C', subject: 'FORM', venue: 'Room A', periods: '0-1' },
        {
          teachers: ['t1'],
          className: 'Mixed TG',
          groupOnly: true,
          subject: 'Math',
          venue: 'Lab',
          periods: '2',
          suspended: true,
        },
        { teachers: ['t2'], className: '1C · Blue', subject: 'Art', venue: 'Hall', periods: '2' },
        { teachers: ['t1'], className: '1D · Blue', subject: 'Music', venue: 'Gym', periods: '2' },
        { teachers: ['t2'], className: '1D · Red', subject: 'Dance', venue: 'Gym', periods: '1' },
      ],
    };
    window.show = (role, onDuty, empty = false) => {
      const user = { role, email: 'test@gsps.edu.sg' };
      const ctx = { user, data: { onDuty: onDuty ? { [date]: [user.email] } : {} } };
      const ui = panel(document.querySelector('main'), user.email);
      timetable({ ui, day: empty ? { ...day, lessons: [] } : day, ctx, go: (key) => (window.task = key) });
    };
    window.show('power', false);
    window.print = () => {
      window.printed = document.querySelector('#rosterPrint').textContent;
    };
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  assert.equal(await page.locator('#nameSearch').count(), 0);
  await page.evaluate(() => window.show('admin', false, true));
  assert.match(await page.locator('main').innerText(), /No timetable/);
  await click('Edit lessons');
  assert.equal(await page.evaluate(() => window.task), 'Lessons');
  await page.evaluate(() => window.show('user', true));
  const grid = page.locator('.timetable-grid tbody');
  const teacher = page.getByLabel('Teacher', { exact: true });
  await teacher.fill('a');
  await teacher.press('Enter');
  assert.equal(await grid.count(), 0);
  await teacher.fill('LpH');
  await teacher.press('Enter');
  assert.equal(await teacher.inputValue(), 'Alpha');
  assert.equal(await grid.locator('td').count(), 3);
  assert.match(await grid.innerText(), /Suspended/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  await click('TG timetables');
  await page.getByLabel('TG', { exact: true }).fill('Unspecified level · Mixed TG');
  assert.match(await grid.innerText(), /Alpha/);
  const options = () => page.locator('#nameOptions option').evaluateAll(nodes => nodes.map(n => n.value));
  assert.deepEqual(await options(), ['1C · Blue', '1D · Blue', '1D · Red', 'Unspecified level · Mixed TG']);
  const group=page.getByLabel('TG', { exact: true });
  await group.fill('Blue');
  await group.press('Enter');
  assert.equal(await grid.count(),0);
  await group.fill('1C · Blue');
  assert.match(await grid.innerText(), /Art\s+Beta\s+1C/);
  assert.doesNotMatch(await grid.innerText(), /Music|Dance|FORM/);
  await click('Save PDF / Print');
  assert.match(await page.evaluate(() => window.printed),/1C · Blue.*Art/s);
  assert.doesNotMatch(await page.evaluate(() => window.printed),/Music|Dance|FORM/);
  await group.fill('1D · Blue');
  assert.match(await grid.innerText(), /Music\s+Alpha\s+1D/);
  assert.doesNotMatch(await grid.innerText(), /Art|Dance|FORM/);
  await click('Class timetables');
  assert.deepEqual(await options(), ['1C', '1D']);
  await page.getByLabel('Class', { exact: true }).fill('1C');
  assert.match(await grid.innerText(), /Alpha, Beta/);
  assert.match(await grid.innerText(), /Art\s+Beta\s+Blue/);
  assert.doesNotMatch(await grid.innerText(), /Music|Dance/);
  await page.getByLabel('Venue').uncheck();
  await page.getByLabel('Last period to show').selectOption('1');
  assert.equal(await grid.locator('td').count(), 2);
  assert.doesNotMatch(await grid.innerText(), /Room A/);
  await click('Save PDF / Print');
  assert.match(await page.evaluate(() => window.printed), /Alpha, Beta/);
  assert.equal(await page.locator('#rosterPrint').count(), 0);
  await click('Export Excel');
  const file = page.waitForEvent('download');
  await click('Export All');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await file).path());
  assert.equal(book.worksheets[0].getCell('C2').text, 'FORM\nAlpha, Beta');
  await click('Export');
  assert.equal(await page.getByText('All teachers', { exact: true }).count(), 1);
  assert.equal(await page.getByText('All classes', { exact: true }).count(), 1);
  assert.equal(await page.getByText('All TGs', { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});
