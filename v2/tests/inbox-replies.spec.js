import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const input = (page) => page.getByLabel('Reply', { exact: true });
const field = (page) => page.getByLabel('person', { exact: true });
const selector = (page) => page.getByRole('combobox', { name: 'Template', exact: true });
const click = (page, name) => button(page, name).click();
const calls = (page, operation) =>
  page.evaluate((op) => window.fixture.calls.filter((c) => c.op === op).map((c) => c.values), operation);
const choose = (page, name = 'First') =>
  page.locator('.inbox-conversation').filter({ hasText: name }).click();
async function send(page) {
  await click(page, 'Review reply');
  await click(page, 'Send reply');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://inbox.test' || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css">' +
          '<link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css">' +
          '<link rel="stylesheet" href="/roster-operations.css"><main id="content"></main>',
      });
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return readFile(new URL('../public' + url.pathname, import.meta.url)).then((body) =>
      route.fulfill({ contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body }),
    );
  });
  await page.goto('https://inbox.test/');
  await page.evaluate(async () => {
    const { whatsappView } = await import('/suite-whatsapp.js');
    const tools = document.querySelector('main');
    const number = '6581110000',
      other = '6582220000';
    const fixture = (window.fixture = { calls: [], mode: 'normal', version: 1, firstId: 1 });
    const person = (phone) => ({
      phone,
      name: phone === number ? 'First' : 'Second',
      lastText: 'Hello',
      lastAt: 1234,
      lastId: phone === number ? fixture.reply?.id || fixture.latest || 3 : 10,
      actionCount: fixture.actionCount || 0,
      replyUntil: fixture.closed ? 1 : Date.now() + 86400000,
    });
    const ctx = (fixture.ctx = {
      user: { email: 'officer@example.org', role: 'admin' },
      async whatsapp(op, values) {
        fixture.calls.push({ op, values: structuredClone(values) });
        const { phone } = values;
        if (fixture.forbidden) throw Object.assign(Error('No access'), { status: 403 });
        if (op === 'inboxList')
          return { threads: [person(number), person(other)], ready: true, configured: true, people: [] };
        if (op === 'inboxThread') {
          if (fixture.threadUnavailable) throw Object.assign(Error('Not found'), { status: 404 });
          const messages = [
            {
              id: phone === other ? 10 : values.before ? 1 : 3,
              direction: 'in',
              type: 'text',
              at: 1234,
              text: values.before ? 'Earlier note' : 'Hello',
            },
          ];
          if (phone === number && !values.before && fixture.latest)
            messages.push({id:fixture.latest,direction:'in',type:'text',at:1235,text:'Cancel pickup'});
          if (phone === number && !values.before && fixture.reply)
            messages.push({
              ...fixture.reply,
              direction: 'out',
              type: 'text',
              at: 1235,
              text: 'Recorded message',
            });
          return {
            thread: person(phone),
            firstId: phone === number ? fixture.firstId : 10,
            messages,
            more: !values.before,
          };
        }
        if (op === 'inboxTemplates' && fixture.deferTemplates) {
          await new Promise((resolve) => {
            fixture.releaseTemplates = resolve;
          });
          throw Object.assign(Error('Access changed'), { status: 403 });
        }
        if (op === 'inboxTemplates')
          return {
            updatedAt: fixture.version,
            templates: [
              { name: 'simple', status: 'APPROVED', language: 'en', parameters: [], body: 'Hello' },
              {
                name: 'notice',
                status: 'APPROVED',
                language: 'en',
                parameters: ['person'],
                body: 'School ' + fixture.version + ' {{1}}',
              },
            ],
          };
        if (op === 'inboxReceipts') return { messages: fixture.reply ? [fixture.reply] : [] };
        if (op === 'inboxReplyStatus') {
          if (fixture.failLookup) throw Object.assign(Error('Lookup interrupted'), { status: 404 });
          return fixture.reply || { status: 'missing' };
        }
        if (op === 'inboxReply') {
          const mode = fixture.mode;
          fixture.mode = 'normal';
          if (mode === 'missing') throw Error('Request never arrived');
          if (mode === 'refused') throw Object.assign(Error('Reply window closed'), { status: 409 });
          if (mode === 'changed') {
            fixture.latest = 4;
            fixture.actionCount = 1;
            throw Object.assign(Error('A new message arrived.'), { status: 409 });
          }
          fixture.reply = {
            id: fixture.latest ? 5 : 4,
            status: mode === 'uncertain' ? 'uncertain' : 'accepted',
            detail: '',
          };
          if (mode === 'lost') throw Error('Lost response');
          if (mode === 'invalid') return { status: 'accepted' };
          return fixture.reply;
        }
        throw Error('Unexpected Inbox action');
      },
    });
    fixture.mount = () => {
      tools.replaceChildren();
      return whatsappView({ ctx, ui: { tools }, tab: 'WhatsApp Inbox' });
    };
    await fixture.mount();
  });
  await choose(page);
  await expect(input(page)).toBeVisible();
});

test('A changed conversation reloads once, preserves the draft and requires a new review', async ({
  page,
}) => {
  await input(page).fill('On the way');
  await page.evaluate(() => (window.fixture.mode = 'changed'));
  await send(page);
  await expect(page.getByText('Cancel pickup', { exact: true })).toBeVisible();
  await expect(input(page)).toHaveValue('On the way');
  await expect(button(page, 'Send reply')).toHaveCount(0);
  const original = await calls(page, 'inboxReply');
  expect(original).toHaveLength(1);
  expect(original[0]).toMatchObject({ through: 3, actionCount: 0 });
  await input(page).fill('Understood');
  await send(page);
  const sent = await calls(page, 'inboxReply');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({ through: 4, actionCount: 1, text: 'Understood' });
  expect(sent[1].requestId).not.toBe(original[0].requestId);
});

test('A template refusal preserves the fields and the separate text draft with the latest review', async ({
  page,
}) => {
  await input(page).fill('Unsent note');
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Example');
  await page.evaluate(() => (window.fixture.mode = 'changed'));
  await send(page);
  await expect(page.getByText('Cancel pickup', { exact: true })).toBeVisible();
  await expect(field(page)).toHaveValue('Example');
  await click(page, 'Back to text reply');
  await expect(input(page)).toHaveValue('Unsent note');
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
  await input(page).fill('Thank you');
  await send(page);
  const sent = await calls(page, 'inboxReply');
  expect(sent[0]).toMatchObject({ through: 3, actionCount: 0, fields: { person: 'Example' } });
  expect(sent[1]).toMatchObject({ through: 4, actionCount: 1, text: 'Thank you' });
});

test('An accepted reply with a lost response needs an explicit read, even across refresh, another number and remount', async ({
  page,
}) => {
  await page.evaluate(() => (window.fixture.mode = 'lost'));
  await input(page).fill('Private reply');
  await send(page);
  await expect(button(page, 'Check original reply')).toBeVisible();
  await expect(button(page, 'Review reply')).toHaveCount(0);
  await expect(button(page, 'Review retry')).toHaveCount(0);
  await click(page, 'Refresh conversation');
  await expect(page.getByText('Recorded message', { exact: true })).toBeVisible();
  await click(page, 'Back to conversations');
  await choose(page, 'Second');
  await expect(input(page)).toHaveValue('');
  await input(page).fill('Different draft');
  await page.evaluate(() => window.fixture.mount());
  await choose(page);
  await expect(button(page, 'Check original reply')).toBeVisible();
  expect(await calls(page, 'inboxReplyStatus')).toHaveLength(0);
  await page.evaluate(() => (window.fixture.failLookup = true));
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Could not verify');
  await expect(button(page, 'Review reply')).toHaveCount(0);
  await page.evaluate(() => {
    window.fixture.failLookup = false;
    window.fixture.reply.status = 'delivered';
  });
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Reply delivered');
  await expect(input(page)).toHaveValue('');
  const sends = await calls(page, 'inboxReply');
  expect(sends).toHaveLength(1);
  const { phone, requestId, through } = sends[0];
  expect(await calls(page, 'inboxReplyStatus')).toEqual([
    { phone, requestId, through },
    { phone, requestId, through },
  ]);
  await click(page, 'Back to conversations');
  await choose(page, 'Second');
  await expect(input(page)).toHaveValue('Different draft');
});

test('Template and text drafts stay separate by conversation, across paging, refresh and a successful template reply', async ({
  page,
}) => {
  await input(page).fill('Keep my typed text');
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Private  name');
  await click(page, 'Load older messages');
  await expect(page.getByText('Earlier note', { exact: true })).toBeVisible();
  await expect(field(page)).toHaveValue('Private  name');
  await click(page, 'Refresh conversation');
  await expect(page.getByText('Earlier note', { exact: true })).toHaveCount(0);
  await expect(selector(page)).toHaveValue('notice:en');
  await expect(field(page)).toHaveValue('Private  name');
  await click(page, 'Back to conversations');
  await choose(page, 'Second');
  await expect(input(page)).toHaveValue('');
  await click(page, 'Use approved template');
  await expect(selector(page)).toHaveValue('simple:en');
  await click(page, 'Back to conversations');
  await choose(page);
  await expect(field(page)).toHaveValue('Private  name');
  await send(page);
  await expect(input(page)).toHaveValue('Keep my typed text');
  expect((await calls(page, 'inboxReply'))[0].fields).toEqual({ person: 'Private name' });
  await click(page, 'Use approved template');
  await expect(selector(page)).toHaveValue('simple:en');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});

test('A missing claim allows only the reviewed original template request after another confirmation', async ({
  page,
}) => {
  await page.evaluate(() => (window.fixture.mode = 'missing'));
  await input(page).fill('Unsent text');
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Example');
  await send(page);
  await click(page, 'Check original reply');
  await click(page, 'Review retry');
  await expect(page.locator('dialog')).toContainText('School 1 Example');
  await click(page, 'Cancel');
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
  await click(page, 'Review retry');
  await click(page, 'Retry same reply');
  await expect(input(page)).toHaveValue('Unsent text');
  const requests = await calls(page, 'inboxReply');
  expect(requests).toHaveLength(2);
  expect(requests[0].requestId).toBeTruthy();
  expect(requests[1]).toEqual(requests[0]);
  expect(await calls(page, 'inboxReplyStatus')).toHaveLength(1);
});

test('An uncertain provider result cannot be retried and requires review before composing a fresh message', async ({
  page,
}) => {
  await page.evaluate(() => (window.fixture.mode = 'uncertain'));
  await input(page).fill('Do not repeat');
  await send(page);
  await click(page, 'Check original reply');
  await expect(button(page, 'Review retry')).toHaveCount(0);
  await expect(input(page)).toHaveCount(0);
  await click(page, 'Finish review');
  await expect(page.locator('dialog')).toContainText('Do not repeat');
  await click(page, 'Continue without resending');
  await expect(input(page)).toHaveValue('');
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test('A refreshed template with different content cannot silently reuse its old private parameters', async ({
  page,
}) => {
  await input(page).fill('Retain unsent text');
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Previous field');
  await page.evaluate(() => window.fixture.version++);
  await click(page, 'Refresh conversation');
  await expect(page.getByText(/saved template changed/)).toBeVisible();
  await expect(button(page, 'Review reply')).toHaveCount(0);
  await click(page, 'Discard saved template');
  await selector(page).selectOption('notice:en');
  await expect(field(page)).toHaveValue('');
  await click(page, 'Back to text reply');
  await expect(input(page)).toHaveValue('Retain unsent text');
  expect(await calls(page, 'inboxReply')).toHaveLength(0);
});

test('Authorization failure clears unresolved messages, drafts and private previews', async ({ page }) => {
  await page.evaluate(() => (window.fixture.mode = 'lost'));
  await input(page).fill('Before access expired');
  await send(page);
  await page.evaluate(() => (window.fixture.forbidden = true));
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Inbox access changed');
  await expect(page.locator('.inbox-layout')).toHaveCount(0);
  await page.evaluate(() => {
    window.fixture.forbidden = false;
    return window.fixture.mount();
  });
  await choose(page);
  await expect(input(page)).toHaveValue('');
  await expect(button(page, 'Check original reply')).toHaveCount(0);
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
});

test('A changed account invalidates the open send dialog and an old conversation cannot carry a draft into a new one', async ({
  page,
}) => {
  await input(page).fill('Prior message');
  await page.evaluate(() => (window.fixture.firstId = 30));
  await click(page, 'Refresh conversation');
  await expect(input(page)).toHaveValue('');
  await input(page).fill('Private message');
  await click(page, 'Review reply');
  await page.evaluate(() => (window.fixture.ctx.user.email = 'other@example.org'));
  await click(page, 'Send reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Inbox access changed');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Private message');
  expect(await calls(page, 'inboxReply')).toHaveLength(0);
  await page.evaluate(() => window.fixture.mount());
  await choose(page);
  await expect(input(page)).toHaveValue('');
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Private parameter');
  await click(page, 'Review reply');
  await page.evaluate(() => window.dispatchEvent(new Event('gsis-session-ended')));
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(page.locator('.inbox-layout')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Private parameter');
  expect(await calls(page, 'inboxReply')).toHaveLength(0);
});

test('A reply without a valid receipt cannot unlock a fresh send, and a successful text reply retains a template draft', async ({
  page,
}) => {
  await click(page, 'Use approved template');
  await selector(page).selectOption('notice:en');
  await field(page).fill('Unsent field');
  await click(page, 'Back to text reply');
  await page.evaluate(() => (window.fixture.mode = 'invalid'));
  await input(page).fill('Sent text');
  await send(page);
  await expect(button(page, 'Review reply')).toHaveCount(0);
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Delivery pending');
  await expect(input(page)).toHaveValue('');
  await click(page, 'Use approved template');
  await expect(selector(page)).toHaveValue('notice:en');
  await expect(field(page)).toHaveValue('Unsent field');
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
});

test('Losing access on a delayed template request clears private drafts even after switching recipients', async ({
  page,
}) => {
  await input(page).fill('Old field');
  await page.evaluate(() => (window.fixture.deferTemplates = true));
  await click(page, 'Use approved template');
  await expect(button(page, 'Review reply')).toBeDisabled();
  await click(page, 'Back to conversations');
  await choose(page, 'Second');
  await input(page).fill('Another draft');
  await page.evaluate(() => window.fixture.releaseTemplates());
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Inbox access changed');
  await expect(page.locator('.inbox-layout')).toHaveCount(0);
  await page.evaluate(() => window.fixture.mount());
  await choose(page);
  await expect(input(page)).toHaveValue('');
  await click(page, 'Back to conversations');
  await choose(page, 'Second');
  await expect(input(page)).toHaveValue('');
  expect(await calls(page, 'inboxReply')).toHaveLength(0);
});

test('A refused retry cannot release a delayed original before a fresh status check', async ({ page }) => {
  await page.evaluate(() => (window.fixture.mode = 'missing'));
  await input(page).fill('Private');
  await send(page);
  await click(page, 'Check original reply');
  await click(page, 'Review retry');
  await page.evaluate(() => (window.fixture.mode = 'refused'));
  await click(page, 'Retry same reply');
  await expect(button(page, 'Review retry')).toHaveCount(0);
  await expect(input(page)).toHaveCount(0);
  await page.evaluate(() => (window.fixture.reply = { id: 7, status: 'delivered' }));
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Reply delivered');
  await expect(input(page)).toHaveValue('');
  const requests = await calls(page, 'inboxReply');
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});

test('A missing text request cannot be retried after the reply window closes', async ({ page }) => {
  await page.evaluate(() => (window.fixture.mode = 'missing'));
  await input(page).fill('Private');
  await send(page);
  await page.evaluate(() => (window.fixture.closed = true));
  await click(page, 'Check original reply');
  await expect(button(page, 'Review retry')).toHaveCount(0);
  await click(page, 'Finish review');
  await click(page, 'Continue without resending');
  await expect(input(page)).toBeHidden();
  await expect(button(page, 'Use approved template')).toBeVisible();
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
});

test('A failed history read cannot clear a pending send for the same conversation', async ({ page }) => {
  await page.evaluate(() => window.fixture.mode = 'lost');
  await input(page).fill('Check me');
  await send(page);
  await page.evaluate(() => window.fixture.threadUnavailable = true);
  await click(page, 'Refresh conversation');
  await expect(page.locator('.inbox-conversation').first()).toContainText('Review reply');
  await page.evaluate(() => window.fixture.threadUnavailable = false);
  await choose(page);
  await expect(input(page)).toHaveCount(0);
  await click(page, 'Check original reply');
  await expect(page.locator('.wa-panel > [role="status"]')).toContainText('Delivery pending');
  await expect(input(page)).toHaveValue('');
  expect(await calls(page, 'inboxReply')).toHaveLength(1);
});
