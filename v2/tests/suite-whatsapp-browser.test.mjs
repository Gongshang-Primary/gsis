import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const example = {
  key: 'cover',
  name: 'gsis_test_template_long_name_for_mobile_preview',
  language: 'en',
  status: 'APPROVED',
  body: 'Hello {{1}}. Cover {{2}}.',
  parameters: ['header_day', 'name', 'class', 'linkToken'],
  components: [
    { type: 'HEADER', text: 'Date {{day}}' },
    { type: 'FOOTER', text: 'Test only' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://never.test/#{{1}}' }] },
  ],
  bindings: [
    { type: 'header', fields: [{ field: 'header_day', parameter_name: 'day' }] },
    { type: 'body', fields: [{ field: 'name' }, { field: 'class' }] },
    { type: 'button', index: '0', fields: [{ field: 'linkToken' }] },
  ],
};
const state = {
  ready: true,
  enabled: false,
  updatedAt: 0,
  history: [],
  templates: [
    example,
    { ...example, name: 'pending', status: 'PENDING' },
    { ...example, name: 'unsupported', unsupported: 'Unknown header' },
  ],
};
async function fixture(t, api) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 750 } });
  const calls = [],
    errors = [];
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('mock', async (action, payload) => {
    calls.push({ action, payload });
    return api(action, payload);
  });
  await page.route('**/*', async (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== 'roster.test') {
      errors.push('Unexpected request ' + hostname);
      return route.abort();
    }
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/suite.css"><main id="content"></main><script type="module">import {whatsappView} from "./suite-whatsapp.js";import {panel} from "./suite-calendar-ui.js";const ui=panel(document.querySelector("main"),"test@gsps.edu.sg");window.openTab=({role,tab})=>{ui.tools.replaceChildren();window.pending=whatsappView({ctx:{user:{role},whatsapp:window.mock},ui,tab:"WhatsApp "+tab});};</script>',
      });
    await route.fulfill({
      contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + pathname, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/');
  const open = (role = 'power', tab = 'testing') =>
    page.evaluate((input) => window.openTab(input), { role, tab });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const fill = async () => {
    for (const [name, value] of Object.entries({
      'Recipient mobile': '8123 4567',
      header_day: 'Monday',
      name: 'A <img src=x>',
      class: 'P3    EL',
      linkToken: 'demo_token',
    }))
      await page.getByLabel(name, { exact: true }).fill(value);
  };
  return { page, calls, open, btn, fill };
}

test('WhatsApp preview works offline, fits mobile, never loads links and cannot dispatch', async (t) => {
  const { page, calls, open, btn, fill } = await fixture(t, () => ({ ...state, ready: false }));
  await open('user');
  assert.equal(calls.length, 0);
  await open();
  await fill();
  assert.equal(
    await page.locator('.wa-preview').innerText(),
    'Date Monday\n\nHello A <img src=x>. Cover P3 EL.\n\nTest only\n\nOpen · https://never.test/#demo_token',
  );
  assert.equal(await page.getByRole('link').getAttribute('href'), '/contacts/');
  assert.equal(await btn('Review test').isDisabled(), true);
  assert.equal(await btn('Refresh from Meta').isDisabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(
    calls.map((c) => c.action),
    ['state'],
  );
});

test('Tests require a supported approved template and exact recipient confirmation. No retry after ambiguous response', async (t) => {
  const { page, calls, open, btn, fill } = await fixture(t, (action) => {
    if (action === 'test') throw Error('network interrupted');
    return state;
  });
  await open();
  const template = page.getByRole('combobox', { name: 'Template', exact: true });
  for (const name of ['pending', 'unsupported']) {
    await template.selectOption(name + ':en');
    await fill();
    assert.equal(await btn('Review test').isDisabled(), true);
  }
  await template.selectOption(example.name + ':en');
  await fill();
  await page.getByLabel('linkToken').fill('https://bad.test');
  assert.equal(await btn('Review test').isDisabled(), true);
  await page.getByLabel('linkToken').fill('demo_token');
  await btn('Review test').click();
  assert.match(await page.getByRole('dialog').innerText(), /\+6581234567\?/);
  await btn('Cancel').click();
  assert.equal(calls.length, 1);
  await btn('Review test').click();
  await btn('Send test').click();
  await page.getByText(/Test outcome uncertain/).waitFor();
  assert.deepEqual(
    calls.map((c) => c.action),
    ['state', 'test', 'state'],
  );
  const { requestId, ...payload } = calls[1].payload;
  assert.match(requestId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(payload, {
    updatedAt: 0,
    name: example.name,
    language: 'en',
    mobile: '+6581234567',
    fields: { header_day: 'Monday', name: 'A <img src=x>', class: 'P3 EL', linkToken: 'demo_token' },
  });
  assert.equal(await page.getByLabel('linkToken').inputValue(), '');
});

test('Only admin can confirm dispatch changes. Power views masked history and refreshes. Detached tab cannot update the visible sheet.', async (t) => {
  let finish;
  const delayed = new Promise((resolve) => {
    finish = resolve;
  });
  let first = true;
  const { page, calls, open, btn } = await fixture(t, (action, payload) => {
    if (first) {
      first = false;
      return delayed;
    }
    return {
      ...state,
      enabled: payload?.enabled ?? false,
      history: [
        { actor: 'Roster', status: 'accepted', recipient: '***4567', name: 'gsis_relief_evening_v2',
          at: Date.parse('2027-01-01T16:30+08:00'), dutyDate:'2027-01-04' },
      ],
    };
  });
  await open();
  await page.waitForTimeout(50);
  await open('power', 'dispatch');
  await page.getByText('***4567').waitFor();
  await btn('Filter Duty date').waitFor();
  await page.getByText('2027-01-04',{exact:true}).waitFor();
  finish(state);
  await btn('Refresh from Meta').click();
  await page.getByText('***4567').waitFor();
  assert.equal(await btn('Enable dispatch').count(), 0);
  assert.equal(await page.locator('.wa-editor').count(), 0);
  await open('admin', 'dispatch');
  await btn('Enable dispatch').click();
  await btn('Cancel').click();
  assert.equal(
    calls.some((c) => c.action === 'configure'),
    false,
  );
  await btn('Enable dispatch').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enable dispatch' }).click();
  await btn('Disable dispatch').waitFor();
  assert.deepEqual(
    calls.filter((c) => c.action === 'configure'),
    [{ action: 'configure', payload: { enabled: true } }],
  );
});

test('Missing credentials prevent enabling dispatch and a partial response clears old controls', async (t) => {
  let n = 0;
  const { page, btn, open } = await fixture(t, () =>
    n++ === 0 ? { ...state, ready: false } : { ready: true },
  );
  await open('admin', 'dispatch');
  assert.equal(await btn('Enable dispatch').isDisabled(), true);
  await btn('Reload').click();
  await page.getByText('Incomplete WhatsApp response.').waitFor();
  assert.equal(await btn('Enable dispatch').count(), 0);
  assert.equal(await btn('Reload WhatsApp').isEnabled(), true);
});
test('Venues email stays separate from WhatsApp and shows a missing check and uncertain delivery',async t=>{
  const {page,open,calls}=await fixture(t,()=>({...state,
    connection:{displayNumber:'school'},
    categories:[{key:'venue_booking',name:'Venue bookings',enabled:false}],
    venueMail:{enabled:true,receipts:true,counts:{accepted:12,uncertain:3}},
  }));
  await open('power','settings');
  await page.getByText('Venues email',{exact:true}).waitFor();
  assert.ok(await page.getByText('No verified check',{exact:true}).isVisible());
  assert.ok(await page.getByText('Approvals, confirmations and cancellations on').isVisible());
  assert.ok(await page.getByText('Automatic dispatch off · Venue bookings off').isVisible());
  assert.ok(await page.getByText('Check uncertain messages',{exact:false}).isVisible());
  assert.equal(await page.locator('dt').getByText('Uncertain',{exact:true}).evaluate(n=>n.nextElementSibling.textContent),'3');
  assert.deepEqual(calls.map(c=>c.action),['state']);
});
