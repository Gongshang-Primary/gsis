import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('Roster links open the date and always acknowledge the signed in user’s current publication', async (t) => {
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
        const date='2027-01-04',periods=[{period:3,className:'3P',subject:'Art',venue:'A1'}];
        window.received=[];
        const ctx={user:{role:'user',email:'sample@gsps.edu.sg'},data:{published:{[date]:periods},requests:[]},
          waDuties:{[date]:{publication:'current',periods,acknowledged:false,periodTimes:{3:'08:35 to 09:10'}}},
          whatsapp:async(action,payload)=>{window.received.push([action,payload]);return {
            acknowledged:true,publication:window.received.length>1 ? 'current' : 'outdated'}},
          status(){}};
        mount(document.querySelector('main'),ctx);
      </script>`,
      });
    return route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/?date=2027-01-04&publication=outdated');
  assert.equal(await page.getByLabel('Roster date').inputValue(), '2027-01-04');
  await page.getByRole('button', { name: 'Acknowledge my duties' }).click();
  const dialog = page.locator('dialog[open]');
  assert.match(await dialog.innerText(), /earlier roster/);
  assert.match(await dialog.innerText(), /P3 · 3P · Art · A1/);
  assert.match(await dialog.innerText(), /Publication current · Time unverified/);
  assert.match(await dialog.innerText(), /08:35 to 09:10/);
  await dialog.getByRole('button', { name: 'Acknowledge' }).click();
  await dialog.getByText(/not saved/).waitFor();
  await dialog.getByRole('button', { name: 'Acknowledge' }).click();
  await page.getByRole('button', { name: 'My duties · Acknowledged' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.received[1]), [
    'ack',
    { date: '2027-01-04', publication: 'current' },
  ]);
  await page.goto('https://roster.test/?date=2027-02-31');
  assert.notEqual(await page.getByLabel('Roster date').inputValue(), '2027-02-31');
  assert.equal(await page.getByRole('button', { name: 'Acknowledge my duties' }).count(), 0);
  assert.deepEqual(errors, []);
});
