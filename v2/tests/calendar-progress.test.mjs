import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

test('Google review waits for a receipt before reporting progress', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({
      contentType: 'text/javascript',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  for (const target of ['school', 'parent']) {
    await page.goto('https://calendar.test/');
    await page.evaluate(async target => {
      const { calendarControls } = await import('/suite-calendar-controls.js');
      const rows = ['First', 'Second'].map(summary => ({
        action: 'Create', event: { summary, start: { date: '2027-01-04' }, end: { date: '2027-01-05' } },
      }));
      const ctx = {
        user: { role: 'admin' },
        data: { calendars: { school: {}, parent: {} }, years: { 2027: { published: { events: [] } } } },
        status() {},
        helperSync: ({ operation }) => operation === 'preview'
          ? new Promise(resolve => { window.preview = () => resolve({reviewId:'review', rows}); })
          : new Promise((resolve, reject) => {
              window.finish = () => target === 'school'
                ? resolve({ count: 2, completed: 1 }) : reject(Error('Offline'));
            }),
      };
      const board = { tools: document.querySelector('main'), render() {} };
      calendarControls({ board, ctx, year: '2027', draw() {}, reviewTarget: target });
    }, target);
    const reading = page.getByRole('progressbar',{name:'Reading '+(target==='school'?'School':'Parent')+' calendar'});
    await reading.waitFor();
    assert.equal(await reading.getAttribute('value'),null);
    assert.equal(await page.getByRole('button',{name:'Sync selected changes'}).isEnabled(),false);
    await page.evaluate(()=>window.preview());
    await reading.waitFor({state:'hidden'});
    await page.getByLabel(/I verified/).check();
    await page.getByRole('button', { name: 'Sync selected changes' }).click();
    const bar = page.locator('progress');
    await bar.waitFor();
    assert.equal(await bar.getAttribute('value'), null);
    await page.getByText(/[1-9]\d*s elapsed/).waitFor();
    await page.evaluate(() => window.finish());
    await page.getByText(/Waiting for Google Calendar confirmation/).waitFor({ state: 'hidden' });
    if (target === 'school') {
      await page.getByText(/1 of 2 changes confirmed/).waitFor();
      assert.equal(await bar.evaluate(el => el.position), 0.5);
    } else {
      await page.getByText(/Sync outcome unconfirmed/).waitFor();
      assert.equal(await bar.isVisible(), false);
    }
  }
});
