import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('Ad hoc selection retains the Contacts identifier and only appears for a duty officer', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
      <main></main>
      <script type="module">
        import {mount} from './suite-roster.js';
        const date='2099-01-05';
        window.ctx={user:{role:'user',email:'sample@gsps.edu.sg'},data:{days:{},onDuty:{[date]:['sample@gsps.edu.sg']}},
          adHocContacts:[{id:'test-person',name:'Demo Person'}],
          save(data){this.data=data}, status(){}};
        mount(document.querySelector('main'),ctx);
      </script>`,
      });
    return route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });

  await page.goto('https://roster.test/?date=2099-01-05#Manage%20ad%20hoc%20relief');
  await page.getByRole('button', { name: 'Add from Contacts' }).click();
  await page.locator('dialog select').click();
  await page.getByRole('combobox', { name: 'Search staff' }).fill('mo pe');
  await page.locator('[data-staff-search]').getByRole('option', { name: 'Demo Person' }).click();
  await page.getByRole('button', { name: 'Add to this date' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await page.getByRole('cell', { name: 'Demo Person', exact: true }).waitFor();
  const rows = await page.evaluate(() => window.ctx.data.days['2099-01-05'].staff);
  assert.deepEqual(rows, [
    {
      id: 'test-person',
      name: 'Demo Person',
      available: '0-16',
      group: 'Daily ad hoc',
      baseline: false,
      quota: '',
      annual: '',
    },
  ]);
  await page.goto('https://roster.test/?date=2099-01-06#Manage%20ad%20hoc%20relief');
  assert.equal(await page.getByRole('button', { name: 'Add from Contacts' }).count(), 0);
  assert.deepEqual(errors, []);
});
