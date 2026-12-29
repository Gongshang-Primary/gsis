import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function setup(t, role = 'admin', inbox = true, windowMs = 300000) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://wa.test' || url.pathname.includes('/api/')) {
      errors.push('Unexpected network request');
      return route.abort();
    }
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `
      <link href="/base.css" rel="stylesheet"><link href="/table.css" rel="stylesheet">
      <link href="/roster-classic.css" rel="stylesheet"><link href="/roster-operations.css" rel="stylesheet">
      <main id="content"></main><p id="status"></p>
      <script type="module">
        import {mount} from './suite-roster.js';
        window.calls=[];
        const person={name:'Person A',phone:'6599999999',unread:1,resolved:false,replyUntil:Date.now()+${windowMs},lastText:'Hello',lastAt:Date.now()};
        const template={name:'notice',language:'en',key:'notice',status:'APPROVED',parameters:['name'],body:'Hello {{1}}'};
        const state={enabled:false,revision:42,timing:{reminderMinutes:20,escalationMinutes:10,periodStarts:{0:'07:00',1:'07:30'},calendarMode:'today'},ready:true,webhookReady:true,templates:[template],updatedAt:12,
          categories:[{key:'notice',label:'Updates',description:'Confirm changes',enabled:true,templateKey:'notice'}],
          menu:{enabled:false,links:[{key:'absence',label:'Report Absence',url:'https://gsis.gsps.edu.sg/v2/roster/'},{key:'office',label:'Call office',url:''}]},
          history:[{id:'retry-1',status:'rejected',actor:'Sample',name:'notice',retryable:true,recipient:'***9999'}]};
        async function whatsapp(op,p={}){
          window.calls.push([op,p]);
          if(op==='inboxList')return {threads:person.removed?[]:[person],people:['staff@gsps.edu.sg'],more:false,ready:true,configured:true};
          if(op==='inboxThread')return {thread:person,messages:[{id:1,at:Date.now(),direction:'in',text:'<b>Hello</b>',type:'image',media:true}],more:false};
          if(op==='inboxRead')person.unread=0;
          if(op==='inboxArchive')person.archived=true;
          if(op==='inboxUnarchive')person.archived=false;
          if(op==='inboxRemove')person.removed=true;
          if(op==='inboxAssign')person.assignedTo=p.assignedTo;
          if(op==='inboxResolve')person.resolved=p.resolved;
          if(op==='inboxTemplates')return state;
          if(op==='preview')return {messages:[{templateKey:'notice',recipient:'***9999',preview:'Preview text',status:'pending'}]};
          if(op==='categories')state.categories[0].enabled=p.enabled.includes('notice');
          if(op==='inboxReply'||op==='test')return {status:'accepted'};
          if(op==='inboxMedia')return new Blob(['test'],{type:'image/png'});
          return state;
        }
        mount(document.querySelector('main'),{whatsapp,data:{},user:{role:'${role}',email:'admin@gsps.edu.sg'},rosterInbox:${inbox},status(){}});
      </script>`,
      });
    const name = url.pathname;
    return route.fulfill({
      contentType: name.endsWith('.js')
        ? 'text/javascript'
        : name.endsWith('.css')
          ? 'text/css'
          : 'image/svg+xml',
      body: await readFile(new URL('../public' + name, import.meta.url)),
    });
  });
  await page.goto('https://wa.test/');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const click = async (name) => {
    await btn(name).click();
  };
  const calls = (op) =>
    page.evaluate((key) => window.calls.filter((row) => row[0] === key).map((row) => row[1]), op);
  const noOverflow = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  return { page, calls, btn, click, errors, noOverflow };
}

test('Duty inbox confirms messages, keeps replies on the selected number and renders plain text', async (t) => {
  const { page, calls, btn, click, errors, noOverflow } = await setup(t, 'user');
  await click('WhatsApp Inbox');
  assert.equal(await btn('WhatsApp dispatch').count(), 0);
  await page.locator('.inbox-conversation').click();
  await page.locator('.inbox-message-text').waitFor();
  assert.equal(await page.locator('.inbox-message-text').textContent(), '<b>Hello</b>');
  assert.equal((await calls('inboxMedia')).length, 0);
  assert.equal(await btn('Archive').count(), 0);
  assert.equal(await btn('Remove').count(), 0);
  await noOverflow();
  await click('Mark read');
  await btn('Mark read').waitFor({ state: 'detached' });
  await page.getByLabel('Assigned to', { exact: true }).selectOption('staff@gsps.edu.sg');
  await click('Resolve');
  await btn('Reopen').waitFor();
  await page.getByLabel('Reply', { exact: true }).fill('Please check');
  await click('Review reply');
  assert.equal((await calls('inboxReply')).length, 0);
  await click('Send reply');
  await page.getByText(/accepted your reply/).waitFor();
  const [reply] = await calls('inboxReply');
  assert.equal(reply.phone, '6599999999');
  assert.equal(reply.text, 'Please check');
  assert.ok(reply.requestId);
  await click('Use approved template');
  await page.getByLabel('name', { exact: true }).fill('Sample');
  await click('Review reply');
  await click('Send reply');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  const replies = await calls('inboxReply');
  assert.equal(replies.length, 2);
  assert.equal(replies[1].phone, reply.phone);
  assert.equal(replies[1].fields.name, 'Sample');
  assert.deepEqual((await calls('inboxAssign'))[0], {
    phone: '6599999999',
    through: 1,
    assignedTo: 'staff@gsps.edu.sg',
  });
  await click('Back to conversations');
  await page.locator('.inbox-conversation').waitFor();
  assert.deepEqual(errors, []);
});

test('Manual testing, preview, retry and per category settings use separate actions', async (t) => {
  const { page, calls, click, btn, errors, noOverflow } = await setup(t);
  await click('WhatsApp testing');
  await page.getByLabel('Recipient mobile').fill('9999 9999');
  await page.getByLabel('name', { exact: true }).fill('Example');
  assert.equal(await page.locator('.wa-preview').textContent(), 'Hello Example');
  await noOverflow();
  await click('Review test');
  assert.equal((await calls('test')).length, 0);
  await click('Send test');
  await page.getByText(/Test accepted/).waitFor();
  assert.equal((await calls('test'))[0].mobile, '+6599999999');
  await click('WhatsApp dispatch');
  await click('Preview notices');
  await page.locator('.wa-notice-list summary').click();
  await page.getByText('Preview text').waitFor();
  assert.equal((await calls('retry')).length, 0);
  await click('Retry');
  await click('Retry message');
  assert.equal((await calls('retry'))[0].id, 'retry-1');
  await click('WhatsApp settings');
  await page.getByRole('switch', { name: 'Updates' }).uncheck();
  await click('Fit');
  assert.equal(await page.getByRole('switch', { name: 'Updates' }).isChecked(), false);
  await page.getByLabel('SMC escalation (minutes before)').fill('20');
  await click('Save settings');
  await page.getByText(/Set fewer minutes/).waitFor();
  await page.getByLabel('SMC escalation (minutes before)').fill('8');
  await page.getByText('Period start times · SGT').click();
  await page.getByLabel('P1', { exact: true }).fill('06:30');
  await click('Save settings');
  await page.getByText(/Each period must/).waitFor();
  await page.getByLabel('P1', { exact: true }).fill('07:45');
  await page.getByRole('switch', { name: 'Automatic menu' }).check();
  await click('Save settings');
  await page.getByText(/office phone/).waitFor();
  await page.getByLabel('Call office').fill('+6599999999');
  await click('Save settings');
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: 'Save settings' }).click();
  await dialog.waitFor({ state: 'detached' });
  const [body] = await calls('categories');
  assert.deepEqual(body.enabled, []);
  assert.equal(body.menu.enabled, true);
  assert.equal(body.revision, 42);
  assert.equal(body.timing.escalationMinutes, 8);
  assert.equal(body.timing.periodStarts[1], '07:45');
  assert.equal((await calls('configure')).length, 0);
  assert.equal(await btn('WhatsApp Inbox').count(), 1);
  await noOverflow();
  assert.deepEqual(errors, []);
});

test('Power can view notice settings and use approved templates after the reply window', async (t) => {
  const { page, calls, click, btn, errors } = await setup(t, 'power', true, -1000);
  await click('WhatsApp settings');
  await page.getByText('An administrator can change these settings.').waitFor();
  assert.equal(await page.getByRole('switch', { name: 'Updates' }).isDisabled(), true);
  assert.equal(await page.getByLabel('SMC escalation (minutes before)').isDisabled(), true);
  assert.equal(await btn('Save settings').count(), 0);
  await click('WhatsApp Inbox');
  await page.locator('.inbox-conversation').click();
  await page.getByText(/Reply window closed/).waitFor();
  assert.equal(await btn('Archive').count(), 0);
  assert.equal(await btn('Remove').count(), 0);
  assert.equal(await btn('Review reply').isVisible(), false);
  assert.equal(await btn('Use approved template').isEnabled(), true);
  assert.equal((await calls('inboxReply')).length, 0);
  assert.deepEqual(errors, []);
});

test('Ordinary users have no WhatsApp actions outside duty', async (t) => {
  const { page, errors } = await setup(t, 'user', false);
  await page.locator('main button').first().waitFor();
  assert.equal(await page.getByRole('button', { name: /WhatsApp/i }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  assert.deepEqual(errors, []);
});

test('Admin confirms archive, unarchive and removal for the selected unverified profile', async (t) => {
  const { page, click, calls, errors, noOverflow } = await setup(t);
  await click('WhatsApp Inbox');
  await page.locator('.inbox-conversation').click();
  await page.getByText(/Unverified WhatsApp profile/).waitFor();
  await noOverflow();
  for (const width of [360, 375]) {
    await page.setViewportSize({ width, height: 760 });
    await noOverflow();
    assert.ok(
      await page
        .locator('.inbox-routing button')
        .evaluateAll(
          (buttons) =>
            buttons.length >= 3 &&
            buttons.every(
              (button) =>
                button.scrollWidth <= button.clientWidth &&
                button.clientHeight >= 42 &&
                getComputedStyle(button).whiteSpace === 'nowrap',
            ),
        ),
    );
  }
  for (const [action, label, archived] of [
    ['Archive', 'Archive conversation', false],
    ['Unarchive', 'Unarchive conversation', true],
    ['Remove', 'Remove permanently', false],
  ]) {
    await click(action);
    const dialog = page.locator('dialog[open]');
    await dialog.getByText('+6599999999').waitFor();
    await click('Cancel');
    assert.equal((await calls('inbox' + action)).length, 0);
    await click(action);
    await click(label);
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual((await calls('inbox' + action))[0], {
      phone: '6599999999',
      through: 1,
      confirmed: true,
      archived,
    });
  }
  await page.getByText('No conversations.').waitFor();
  assert.equal(await page.locator('.inbox-message').count(), 0);
  await noOverflow();
  assert.deepEqual(errors, []);
});
