import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const boot = async (app, t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://modules.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><main></main><span id="status"></span><script type="module">
   import {mount} from './suite-${app}.js';
   const ctx={data:{},user:{email:'test@gsps.edu.sg',role:'admin'},venues:[],save:async data=>{ctx.data=data},status:text=>document.querySelector('#status').textContent=text};
   mount(document.querySelector('main'),ctx);
   </script>`,
      });
    const body = await readFile(new URL('../public' + path, import.meta.url));
    await route.fulfill({ contentType: path.endsWith('js') ? 'text/javascript' : 'text/css', body });
  });
  await page.goto('https://modules.test/');
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const field = (label) => page.getByLabel(label, { exact: true });
  const fill = (label, value) => field(label).fill(value);
  return { page, click, field, fill, errors };
};
test('Calendar can create, save, publish and switch views', async (t) => {
  const { page, click, fill, errors } = await boot('calendar', t);
  await click('Add event');
  await fill('Event', 'Staff meeting');
  await click('Save changes');
  await click('Publish year');
  await click('Publish');
  await click('Published');
  assert.match(await page.locator('tbody').innerText(), /Staff meeting/);
  await click('Weekly view');
  assert.match(await page.locator('tbody').innerText(), /Staff meeting/);
  await click('Stats');
  await click('Parent view');
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Staff meeting/);
  assert.deepEqual(errors, []);
});
test('Venues adds room and books, amends and cancels a weekly series', async (t) => {
  const { page, click, field, fill, errors } = await boot('venues', t);
  await click('Room settings');
  await click('Add venue');
  await fill('Unit number', 'A1');
  await fill('Venue name', 'Gym');
  await field('Open for bookings').selectOption('Yes');
  await click('Save changes');
  await click('Room dashboard');
  await click('Book');
  await fill('Purpose', 'Testing');
  await fill('Number of weekly occurrences', '3');
  await click('Save');
  await click('My bookings');
  assert.equal(await page.locator('tbody tr').count(), 3);
  await click('Amend');
  await fill('Purpose', 'School');
  await click('Save');
  assert.match(await page.locator('tbody').innerText(), /School/);
  await click('Cancel remaining');
  await page.locator('dialog button').last().click();
  assert.equal(await page.getByText('Cancelled', { exact: true }).count(), 3);
  assert.deepEqual(errors, []);
});
