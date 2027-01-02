import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('Assign Relief groups staff, filters periods and counts shared cover once', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 720 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
      <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">
      <link rel="stylesheet" href="/roster-classic.css"><link rel="stylesheet" href="/roster-operations.css">
      <link rel="stylesheet" href="/roster-planner.css"><main class="roster-online"></main>
    `,
      });
    await route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async () => {
    const { emptyDay, schedule, display } = await import('./suite-roster-policy.js');
    const { panel } = await import('./suite-calendar-ui.js');
    const { planner } = await import('./roster-planner.js');
    const { button } = await import('./ui.js');
    const day = emptyDay('2027-01-05');
    day.staff = ['Alpha', 'Beta', 'Gamma'].map((id) => ({
      name: id,
      id,
      group: 'EO',
      quota: '5',
      available: '0-15',
    }));
    day.lessons = [
      {
        id: 'shared',
        teachers: ['Alpha', 'Beta'],
        periods: '0',
        subject: 'FORM',
        className: '1A',
        venue: 'A',
      },
      { id: 'alpha', teachers: ['Alpha'], periods: '1', subject: 'Art', className: '2A' },
      { id: 'beta', teachers: ['Beta'], periods: '2', subject: 'Music', className: '3A' },
      { id: 'late', teachers: ['Beta'], periods: '12', subject: 'Science', className: '3B' },
      { id: 'skip', teachers: ['Beta'], periods: '3', subject: 'PD', className: '4A' },
    ];
    day.absences = [
      { id: 'a', staff: 'Alpha', periods: '0', note: 'private' },
      { id: 'b', staff: 'Alpha', periods: '1' },
      { id: 'c', staff: 'Beta', periods: '0-12' },
    ];
    day.assignments = [{ demandId: schedule(day).demands[0].id, staffId: 'Gamma', origin: 'manual' }];
    const ui = panel(document.querySelector('main'), 'test');
    const reportColumns = [
      ['period', 'Period'],
      ['subject', 'Subject'],
      ['origin', 'Source'],
      ['actions', 'Assignment', (r) => button('Assign', () => (document.title = r.subject))],
    ];
    const s = schedule(day);
    planner({
      ui,
      day,
      schedule: s,
      rows: display(day, s),
      reportColumns,
      assign: async (row, staffId) => {
        document.title = row.subject + ' ' + (staffId || 'clear');
      },
    });
  });
  const click = (name) => page.getByRole('button', { name }).click();
  const assign = page.getByRole('button', { name: 'Assign', exact: true });
  const body = page.locator('body');
  assert.equal(await assign.count(), 2);
  assert.equal((await body.innerText()).includes('private'), false);
  assert.match(await page.locator('.ops-absence-bank h3').innerText(), /3 unfilled/);
  assert.equal(await page.locator('[data-select-absence=Alpha] .ops-absence-fraction').textContent(),'1');
  assert.equal(await page.locator('[data-select-absence=Beta] .ops-absence-fraction').textContent(),'2');
  const jump = page.getByLabel('Find absent teacher');
  await jump.click();
  await page.getByRole('combobox', { name: 'Search staff' }).fill('et');
  await page.locator('[data-staff-search]').getByRole('option', { name: 'Beta' }).click();
  assert.equal(await page.locator('[data-select-absence=Beta]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-select-absence=Alpha]').click();
  assert.equal(await jump.inputValue(), 'Alpha');
  await page.locator('[data-select-absence=Beta]').click();
  assert.match(await page.locator('tbody').innerText(), /Music/);
  assert.match(await page.locator('.ops-full-day-scroll').innerText(), /No cover needed/);
  await click(/P2.*Music/);
  assert.equal(await assign.count(), 1);
  await assign.click();
  assert.equal(await page.title(), 'Music');
  const search = page.getByRole('searchbox', { name: 'Find a teacher' });
  await search.fill('Gam');
  assert.equal(await page.locator('.ops-work-card:visible').count(), 1);
  assert.equal(await page.locator('.ops-top-candidates button').innerText(), 'Gamma · Tier 3');
  await click('Assign Gamma for P2');
  await page.getByRole('dialog').getByRole('button', { name: 'Assign' }).click();
  assert.equal(await page.title(), 'Music Gamma');
  await click(/P0.*FORM/);
  await click('Clear assignment');
  await page.getByRole('dialog').getByRole('button', { name: 'Clear' }).click();
  assert.equal(await page.title(), 'FORM clear');
  await click(/P12.*Science/);
  assert.equal(
    await page
      .locator('.ops-work-card')
      .first()
      .evaluate((card) => {
        const action = card.querySelector('button').getBoundingClientRect();
        const bounds = card.getBoundingClientRect();
        return action.left >= bounds.left && action.right <= bounds.right;
      }),
    true,
  );
  await click('All periods');
  assert.equal(await assign.count(), 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  await click('All teachers');
  assert.equal(await jump.inputValue(), '');
  assert.equal(await assign.count(), 4);
  assert.equal((await page.locator('tbody').innerText()).match(/manual/g).length, 1);
  assert.deepEqual(errors, []);
});
