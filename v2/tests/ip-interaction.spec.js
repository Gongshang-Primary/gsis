import { test } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';


// Isolate the real IP editor in Chromium. No server, credentials or stored plans.
test('Narrow IP sheet exposes the focused cell and keeps multiple assignments through a save', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 470 });
  const bundle = await build({
    entryPoints: ['public/ip.js'], bundle: true, globalName: 'IP', write: false, format: 'iife', define: { 'import.meta.url': 'location.href' },
  });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://localhost/editor');
  for (const file of ['table', 'ip'])
    await page.addStyleTag({ content: await readFile('public/' + file + '.css', 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(() => {
    const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    const subjects = list(30, (i) => ({ id: 's' + i, short: ['FT', 'EL'][i] || 'Subject ' + i }));
    const plan = {
      id: 'draft',
      classes: list(40, (i) => ({ id: 'c' + i, name: 'Class ' + i, levels: ['', null, null, null, null, null] })),
      subjects,
      types: subjects.map(({ id }) => ({ id, mode: 'both' })),
      venues: list(143, (i) => ({ id: 'v' + i, name: 'Classroom', unit: 'V' + i })),
      loads: [{ level: 'P1' }],
      teachers: list(100, (i) => ({ id: 't' + i, ttbName: 'Teacher ' + i, status: i === 99 ? 'Active' : 'Deploy' })),
      exclusions: [{ teacherId: 't21', P1: true }],
      ip: { rows: list(129, (i) => ({
        id: 'g' + i, name: 'Group ' + i, subjectId: 's2', level: 'P1', classIds: ['c0'],
        teachers: { s2: ['t1'] }, venueId: 'v' + i,
      })) },
    };
    const ctx = {
      plan, user: { role: 'admin', email: 'test@example.test' }, online: true, locks: [],
      unlock() {}, lock: () => true, alert() {}, status(message) { this.message = message; }, refreshPending() {},
      async mutate(_, { rows }) { ctx.plan = structuredClone({ ...plan, ip: { rows } }); },
    };
    window.editor = IP.ip(document.querySelector('main'), ctx);
    window.testContext = ctx;
  });
  const target = page.locator('tbody tr').first().locator('td[data-field="s7"]');
  const trigger = target.getByRole('button', { name: '+ teacher' });
  await trigger.evaluate((node) => {
    const scroll = node.closest('.sheet-scroll');
    scroll.scrollLeft = node.getBoundingClientRect().left - scroll.getBoundingClientRect().left - 20;
    node.focus({ preventScroll: true });
  });
  const exposed = () => trigger.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const frozen = node.closest('table').querySelectorAll('th.sheet-pin');
    return box.left >= frozen[frozen.length - 1].getBoundingClientRect().right - 1 &&
      document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === node;
  });
  assert.equal(await exposed(), true, 'Teacher button is obscured by a frozen column');
  await trigger.press('Enter');
  const picker = page.locator('.ip-picker');
  const search = picker.getByRole('searchbox');
  assert.equal(await picker.locator('button').count(), 99);
  await search.fill('Teacher 21');
  assert.match(await picker.innerText(), /⚠ P1/);
  await search.press('Enter');
  assert.equal(await picker.isVisible(), true, 'Search must never auto assign');
  await search.press('ArrowDown');
  assert.equal(await picker.locator('button:focus').getAttribute('aria-label'), 'Teacher 21');
  await page.keyboard.press('Enter');
  assert.match(await target.innerText(), /Teacher 21/);
  await trigger.click();
  await search.fill('Teacher 2');
  await search.press('Enter');
  assert.equal(await picker.isVisible(), true, 'Ambiguous names must not auto assign');
  await picker.getByRole('button', { name: 'Teacher 22', exact: true }).click();
  await trigger.click();
  await page.evaluate(() => {
    window.testContext.locks = [{ rowId: 'P1:c0', field: 's7', planId: 'draft', clientId: 'peer', email: 'peer@example.test' }];
    window.editor.update();
  });
  await picker.getByRole('button', { name: 'Teacher 23', exact: true }).click();
  assert.match(await page.evaluate(() => window.testContext.message), /Another planner/);
  await page.evaluate(() => {
    window.testContext.locks = [];
    window.editor.update();
  });
  const venue = await page.locator('tbody select').first().elementHandle();
  await page.locator('button.primary').filter({hasText: 'Save changes'}).click();
  assert.equal(await venue.evaluate((e) => e.isConnected), true, 'Rebuilt an unchanged venue grid');
  await page.locator('button.primary').filter({hasText: 'Save changes'}).waitFor();
  assert.deepEqual(await page.evaluate(() => window.testContext.plan.ip.rows[0].teachers.s7), ['t21', 't22']);
  assert.equal(await page.evaluate(() => window.editor.dirty()), false);
  assert.equal(await page.locator('tbody tr').count(), 169);
  await trigger.click();
  await picker.getByRole('button', { name: 'Teacher 24', exact: true }).click();
  assert.match(await target.innerText(), /Teacher 24/);
});
