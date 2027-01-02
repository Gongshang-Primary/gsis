import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function setup(t, options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', route => {
    const { pathname, hostname } = new URL(route.request().url());
    if (hostname !== 'school.test') return route.abort();
    if (pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main>
        <select aria-label="Teacher">
          <option value="">Unassigned</option>
          <option value="one">Renée Tan</option>
          <option value="two">Sam Lee</option>
          <option value="three">Sam Lee</option>
          <option disabled value="four">Unavailable</option>
          <optgroup disabled label="Past"><option value="five">Former</option></optgroup>
        </select><button>Outside</button></main>`,
    });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + pathname, import.meta.url)) });
  });
  await page.goto('https://school.test/');
  await page.evaluate(async () => {
    const { enhanceStaffSelect } = await import('./staff-picker.js');
    const select = document.querySelector('select');
    enhanceStaffSelect(select);
    enhanceStaffSelect(select);
    window.changes = [];
    for (const type of ['input', 'change'])
      select.addEventListener(type, () => window.changes.push([type, select.value]));
  });
  const select = page.getByLabel('Teacher');
  const box = page.locator('[data-staff-search]');
  return { page, select, box, search: box.getByRole('combobox'), rows: box.getByRole('option') };
}

test('Typing opens search. Accent and word order matching commit one ID only once', async t => {
  const { page, select, search, box } = await setup(t);
  await select.press('r');
  await expect(search).toHaveValue('r');
  await search.fill('TAN nee');
  await search.press('Enter');
  await expect(select).toHaveValue('one');
  await expect(select).toBeFocused();
  await expect(box).toHaveCount(0);
  await select.press('Space');
  await search.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.changes), [['input', 'one'], ['change', 'one']]);
});

test('Duplicate labels require a choice and keyboard navigation retains the selected ID', async t => {
  const { select, search, rows } = await setup(t);
  await select.press('Enter');
  await search.fill('sam');
  await expect(rows).toHaveCount(2);
  const labels = await rows.allTextContents();
  assert.notEqual(labels[0], labels[1]);
  await search.press('Enter');
  await expect(select).toHaveValue('');
  await expect(search).toBeFocused();
  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(select).toHaveValue('three');
});

test('No match, Escape, Tab and outside clicks keep the original selection', async t => {
  const { page, select, box, search, rows } = await setup(t);
  await select.evaluate(s => { s.value = 'one'; });
  await select.click();
  await expect(rows).toHaveCount(4);
  await search.fill('Unavailable');
  await expect(rows).toHaveCount(0);
  await expect(box.getByRole('status')).toHaveText('No matching staff');
  await search.press('Enter');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(select).toBeFocused();
  await select.click();
  await search.press('Tab');
  await expect(page.getByText('Outside')).toBeFocused();
  await select.click();
  await page.getByText('Outside').click();
  await expect(box).toHaveCount(0);
  await expect(select).toHaveValue('one');
  assert.deepEqual(await page.evaluate(() => window.changes), []);
});

test('Refused focus, disabled controls and removed rows cannot apply stale choices', async t => {
  const { page, select, box, search } = await setup(t);
  await select.evaluate(s => { s.onfocus = () => s.blur(); });
  await select.click();
  await expect(box).toHaveCount(0);
  await select.evaluate(s => { s.onfocus = null; });
  await select.click();
  await search.fill('ren');
  await select.evaluate(s => { s.disabled = true; });
  await expect(box).toHaveCount(0);
  await expect(select).toHaveAttribute('aria-expanded', 'false');
  await select.evaluate(s => { s.disabled = false; });
  await select.click();
  await expect(search).toBeVisible();
  await select.evaluate(s => s.remove());
  await expect(box).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.changes), []);
});

test('Phone taps open a single in-bounds picker and select the intended duplicate', async t => {
  const { select, search, box, rows } = await setup(t, {
    viewport: { width: 320, height: 480 }, isMobile: true, hasTouch: true,
  });
  await select.tap();
  await expect(box).toHaveCount(1);
  await search.fill('lee');
  const r = await box.boundingBox();
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 320 && r.y + r.height <= 480);
  await rows.last().tap();
  await expect(select).toHaveValue('three');
  await expect(box).toHaveCount(0);
});

test('WhatsApp routing only assigns after selection and retains the last message reference', async t => {
  const { page, search } = await setup(t);
  await page.evaluate(async () => {
    const { whatsappInbox } = await import('./suite-whatsapp-inbox.js');
    const host = document.querySelector('main');
    const thread = { phone: 'demo', name: 'Example', assignedTo: '', actionCount: 3 };
    const ctx = {
      user: { role: 'power', email: 'router@example.test' },
      async whatsapp(action, payload) {
        if (action === 'inboxList') return { threads: [thread], people: ['alpha@example.test', 'beta@example.test'] };
        if (action === 'inboxThread') return { thread, messages: [{ id: 'last', text: 'Fixture' }] };
        window.changes.push([action, payload]);
        thread.assignedTo = payload.assignedTo;
        return {};
      },
    };
    await whatsappInbox({ ctx, host, content: host, notice: document.createElement('p') });
  });
  await page.getByRole('button', { name: /Example/ }).click();
  const owner = page.getByRole('combobox', { name: 'Assigned to' });
  await owner.click();
  await search.fill('eta');
  assert.deepEqual(await page.evaluate(() => window.changes), []);
  await search.press('Enter');
  await expect(owner).toHaveValue('beta@example.test');
  assert.deepEqual(await page.evaluate(() => window.changes), [
    ['inboxAssign', { phone: 'demo', through: 'last', actionCount: 3, assignedTo: 'beta@example.test' }],
  ]);
});
