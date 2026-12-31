import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { shiftLabel, shiftTimes } from '../public/calendar-days.js';
import { apply, validate, view } from '../server/suite-calendar.mjs';

test('Shift defaults span the selected weekday only and leave legacy events in shift A', () => {
  const year = {
    shifts: [
      {
        lane: 'After School',
        first: 'Early',
        second: 'Late',
        schedule: { 1: { from: '13:30', to: '14:00', secondFrom: '14:15', secondTo: '15:00' } },
      },
    ],
  };
  assert.equal(shiftLabel(year, { lane: 'After School' }), 'Early');
  assert.equal(shiftLabel(year, { lane: 'Day' }), '');
  assert.deepEqual(shiftTimes(year, 'After School', '2027-01-04', 'BOTH'), { from: '13:30', to: '15:00' });
  assert.deepEqual(shiftTimes(year, 'After School', '2027-01-05', 'PM_II'), { from: '', to: '' });
});

test('Daily notes save independently and split shifts preserve one event across two columns', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  await page.exposeFunction('publish', (next, saved) => apply(next, saved, { role: 'admin' }));
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route('https://modules.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
      <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">
      <main id="content"></main>
      <script type="module">
        import {mount} from './suite-calendar.js';
        window.show=(role,data)=>{
          const ctx=window.ctx={user:{email:'editor@gsps.edu.sg',role},data,save:async next=>{ctx.data=next.publishYear ? await window.publish(next,ctx.data) : next;},status:()=>{}};
          mount(document.querySelector('main'),ctx);
        };
        show('admin',{years:{2027:{events:[],terms:[],lanes:['Day','After School']}}});
      </script>`,
      });
    return route.fulfill({
      contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://modules.test/');
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const fill = (name, text) => field(name).fill(text);
  const state = () => page.evaluate(() => window.ctx.data);
  await click('Events');
  const initial = await state();
  await fill('Find date', '04/01');
  await click('Add note · Planning note 2027-01-04');
  await fill('Planning note', 'School note');
  await click('Apply note');
  assert.equal((await state()).years[2027].events.length, 0);
  await click('Year setup');
  await click('Split shifts');
  await field('Two after-school shifts').check();
  await fill('Shift A label', 'Early');
  await fill('Shift B label', 'Late');
  await fill('Mon shift A start', '13:30');
  await fill('Mon shift A end', '14:00');
  await fill('Mon shift B start', '14:15');
  await fill('Mon shift B end', '15:00');
  await click('Apply changes');
  await click('Events');
  await click('Add · 2027-01-04 · After School · Late');
  assert.equal(await field('Shift').inputValue(), 'PM_II');
  assert.equal(await field('From').inputValue(), '14:15');
  await field('Shift').selectOption('BOTH');
  assert.equal(await field('From').inputValue(), '13:30');
  await fill('To', '15:10');
  await field('Shift').selectOption('PM_I');
  await field('Shift').selectOption('BOTH');
  assert.equal(await field('To').inputValue(), '15:10');
  await fill('Event', 'CCA trial');
  await fill('Planning notes', 'Editor only');
  await click('Apply changes');
  assert.equal(await page.getByText('CCA trial', { exact: true }).count(), 2);
  await click('Weekly view');
  assert.equal(await page.getByText('CCA trial', { exact: true }).count(), 1);
  await click('Save');
  await click('Publish');
  await click('Show to teachers');
  await page.locator('dialog').waitFor({ state: 'detached' });
  const saved = await state();
  validate(saved, initial, { role: 'admin' });
  const staff = view(saved, { role: 'user', email: 'staff@gsps.edu.sg' });
  await click('School note · Planning note 2027-01-04');
  await fill('Planning note', '');
  await click('Apply note');
  assert.equal((await state()).years[2027].dayNotes['2027-01-04'], undefined);
  await page.evaluate((data) => window.show('user', data), staff);
  assert.equal(await page.getByRole('button', { name: 'Publish', exact: true }).count(), 0);
  assert.equal(await page.locator('main').getAttribute('data-view'), 'weeks');
  await click('Events');
  await fill('Find date', '04/01');
  assert.match(await page.locator('tbody').innerText(), /School note/);
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Editor only/);
  assert.equal(await page.getByRole('button', { name: 'Planning note 2027-01-04' }).count(), 0);
  assert.deepEqual(errors, []);
});
