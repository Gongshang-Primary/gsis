import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

async function phone(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:320,height:568} });
  page.setDefaultTimeout(6000);
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body:
      '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">' +
      '<link rel="stylesheet" href="/suite-calendar.css"><main></main>' });
    return route.fulfill({
      contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  return page;
}

test('A complete phone receipt keeps the destination, year and counts visible until another review',async t=>{
  const page = await phone(t);
  for (const target of ['school','parent']) {
    await page.goto('https://calendar.test/');
    await page.evaluate(async target=>{
      const {calendarControls}=await import('/suite-calendar-controls.js');
      const event={summary:'Assembly',start:{date:'2027-02-01'},end:{date:'2027-02-02'}};
      const ctx={user:{role:'power'},data:{calendars:{},years:{2027:{published:{events:[]}}}},status(){},
        helperSync:async ({operation})=>operation==='preview'
          ? {reviewId:'sample',rows:[{action:'Create',event}]} : {count:1,completed:1}};
      const board={tools:document.querySelector('main'),render(){}};
      board.tools.className='cal-tools';
      document.body.className='calendar-app';
      function draw(reviewTarget) {
        board.tools.replaceChildren();
        calendarControls({board,ctx,year:'2027',draw,reviewTarget});
      }
      window.review=()=>draw(target);
      window.redraw=()=>draw();
      window.review();
    },target);
    await page.getByLabel(/I verified/).check();
    await page.getByRole('button',{name:'Sync selected changes'}).click();
    await page.getByRole('dialog').waitFor({state:'detached'});
    const receipt=page.locator('main [role=status]').filter({hasText:'1 of 1 changes confirmed'});
    assert.equal(await receipt.count(),1);
    assert.match(await receipt.innerText(),target==='school'?/School calendar 2027/:/Parent calendar 2027/);
    assert.ok(await receipt.evaluate(r=>r.scrollWidth<=r.clientWidth && r.getBoundingClientRect().right<=innerWidth));
    await page.evaluate(()=>window.redraw());
    assert.equal(await receipt.count(),1);
    await page.evaluate(()=>window.review());
    assert.equal(await receipt.count(),0);
    await page.keyboard.press('Escape');
  }
});

test('Google review waits for a receipt before reporting progress', async t => {
  const page = await phone(t);
  for (const target of ['school', 'parent']) {
    await page.goto('https://calendar.test/');
    await page.evaluate(async target => {
      const { calendarControls } = await import('/suite-calendar-controls.js');
      const rows = ['First', 'Second'].map(summary => ({
        action: 'Create', event: { summary, start: { date: '2027-01-04' }, end: { date: '2027-01-05' } },
      }));
      const ctx = {
        user: { role: 'admin' },
        data: { calendars: { [target]: {id:'a'.repeat(60)+'@group.calendar.google.com'} },
          years: { 2027: { published: { events: [] } } } },
        status() {},
        helperSync: ({ operation }) => operation === 'preview'
          ? new Promise(resolve => { window.preview = () => resolve({reviewId:'review', rows}); })
          : new Promise((resolve, reject) => {
              window.finish = () => target === 'school'
                ? resolve({ count: 2, completed: 1, refreshFailed: true }) : reject(Error('Offline'));
            }),
      };
      const board = { tools: document.querySelector('main'), render() {} };
      calendarControls({ board, ctx, year: '2027', draw() {}, reviewTarget: target });
    }, target);
    const reading = page.getByRole('progressbar',{name:'Reading '+(target==='school'?'School':'Parent')+' calendar'});
    await reading.waitFor();
    assert.equal(await reading.getAttribute('value'),null);
    assert.equal(await page.getByRole('button',{name:'Sync selected changes'}).isEnabled(),false);
    assert.equal(await page.getByLabel(/I verified/).isVisible(),false);
    await page.getByText(/[1-9]\d*s elapsed/).waitFor();
    await page.evaluate(()=>window.preview());
    await reading.waitFor({state:'hidden'});
    assert.equal(await page.getByText(/s elapsed/).count(),0);
    assert.equal(await page.getByLabel(/Include removal/).isVisible(), false);
    assert.ok(await page.getByRole('dialog').evaluate(d=>d.scrollWidth <= d.clientWidth));
    await page.getByLabel(/I verified/).check();
    await page.getByRole('button', { name: 'Sync selected changes' }).click();
    const bar = page.locator('progress');
    await bar.waitFor();
    assert.equal(await bar.getAttribute('value'), null);
    await page.getByText(/[1-9]\d*s elapsed/).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').isVisible(), true);
    await page.evaluate(() => window.finish());
    await page.getByText(/Waiting for Google Calendar confirmation/).waitFor({ state: 'hidden' });
    if (target === 'school') {
      await page.getByText(/1 of 2 changes confirmed/).waitFor();
      await page.getByText(/Calendar view could not refresh/).waitFor();
      assert.equal(await bar.evaluate(el => el.position), 0.5);
    } else {
      await page.getByText(/Sync outcome unconfirmed/).waitFor();
      assert.equal(await bar.isVisible(), false);
    }
    assert.equal(await page.getByRole('button',{name:'Sync selected changes'}).count(),0);
    await page.getByRole('button',{name:'Close'}).click();
    await page.getByRole('dialog').waitFor({state:'detached'});
  }
});

test('Access lost after a confirmed sync removes review details and prevents another submission', async t=>{
  const page = await phone(t);
  await page.goto('https://calendar.test/');
  await page.evaluate(async ()=>{
    const {calendarControls}=await import('/suite-calendar-controls.js');
    const event={summary:'Private assembly',start:{date:'2027-02-01'},end:{date:'2027-02-02'}};
    const ctx={user:{role:'admin'},data:{calendars:{},years:{2027:{published:{events:[]}}}},status(){},
      helperSync:async ({operation})=>operation==='preview'
        ? {reviewId:'sample',rows:[{action:'Create',event}]} : {count:1,completed:1,accessChanged:true}};
    const board={tools:document.querySelector('main'),render(){}};
    calendarControls({board,ctx,year:'2027',draw(){},reviewTarget:'school'});
  });
  await page.getByLabel(/I verified/).check();
  await page.getByRole('button',{name:'Sync selected changes'}).click();
  const notice=page.getByRole('dialog',{name:'Calendar access changed'});
  assert.match(await notice.innerText(),/1 of 1 changes confirmed/);
  assert.doesNotMatch(await page.locator('body').innerText(),/Private assembly|School calendar|Sync selected changes/);
  assert.equal(await page.getByRole('button',{name:'Reload'}).count(),1);
});

test('Closing review ignores a late preview and a changed revision requires a new review', async t => {
  const page = await phone(t);
  await page.goto('https://calendar.test/');
  await page.evaluate(async () => {
    const { calendarControls } = await import('/suite-calendar-controls.js');
    const rows = [{action:'Create', event:{summary:'Example', start:{date:'2027-02-02'}, end:{date:'2027-02-03'}}}];
    const ctx = window.ctx = {
      revision:1, user:{role:'power'}, data:{calendars:{},years:{2027:{published:{events:[]}}}},
      status() {},
      helperSync({operation}) {
        if (operation === 'preview')
          return new Promise(resolve=>{window.finish = ()=>resolve({reviewId:'example',rows});});
        window.applied = true;
        return Promise.resolve({count:1,completed:1});
      },
    };
    const board = {tools:document.querySelector('main'),render() {}};
    window.openReview = ()=>calendarControls({board,ctx,year:'2027',draw(){},reviewTarget:'parent'});
    window.openReview();
  });
  const cancel = page.getByRole('button',{name:'Cancel'});
  assert.equal(await cancel.evaluate(button=>{
    button.click();
    return document.querySelectorAll('dialog.cal-sync').length;
  }),0);
  await page.evaluate(()=>window.finish());
  assert.equal(await page.getByRole('dialog').count(),0);
  await page.evaluate(()=>{window.openReview();window.finish();});
  await page.getByLabel(/I verified/).check();
  await page.evaluate(()=>window.ctx.revision++);
  await page.getByRole('button',{name:'Sync selected changes'}).click();
  assert.equal(await page.evaluate(()=>!!window.applied),false);
  assert.match(await page.getByRole('dialog').innerText(),/review again/i);
  assert.equal(await page.getByRole('button',{name:'Sync selected changes'}).count(),0);
});

test('Single sync distinguishes identical calendar choices by the original review row on a phone', async t => {
  const page = await phone(t);
  await page.goto('https://calendar.test/');
  await page.evaluate(async () => {
    const { calendarControls } = await import('/suite-calendar-controls.js');
    const event = (id, location, end) => ({
      id, summary: 'Assembly', location, description: 'Authorised description',
      start: { dateTime: '2027-02-01T09:00:00+08:00' },
      end: { dateTime: '2027-02-01T' + end + ':00+08:00' },
    });
    const hall = event('hidden-a', 'Hall', '10:00');
    const library = event('hidden-b', 'Library', '11:30');
    const rows = [
      { action: 'Create', event: hall },
      { action: 'Remove', before: event('hidden-c', 'Gym', '12:00') },
      { action: 'Create', event: library },
      { action: 'Create', event: { ...hall, id: 'hidden-d' } },
    ];
    const ctx = {
      user: { role: 'power', email: 'test@example.org' }, revision: 12,
      data: { calendars: { school: { id: 'School' } }, years: { 2027: { published: { events: [] } } } },
      status() {},
      async helperSync(body) {
        if (body.operation === 'preview') return { reviewId: 'sample', rows };
        window.applied = body;
        return { count: 1, completed: 1 };
      },
    };
    const board = { tools: document.querySelector('main'), render() {} };
    calendarControls({ board, ctx, year: '2027', draw() {}, reviewTarget: 'school' });
  });
  const dialog = page.getByRole('dialog');
  const scope = dialog.getByRole('combobox', { name: /^Sync selection/ });
  await scope.waitFor();
  const choices = await scope.locator('option').allTextContents();
  assert.equal(choices.length, 4);
  assert.equal(new Set(choices).size, 4, JSON.stringify(choices));
  assert.match(choices[1], /^Row 1\b.*Hall.*10:00/);
  assert.match(choices[2], /^Row 3\b.*Library.*11:30/);
  assert.match(choices[3], /^Row 4\b.*Hall.*10:00/);
  assert.doesNotMatch(choices.join('\n'), /hidden-|description/);
  assert.doesNotMatch(await dialog.innerText(), /hidden-/);
  const table = dialog.locator('tbody tr');
  assert.equal(await table.count(), 4);
  assert.match(await table.nth(2).innerText(), /Row 3\b/);
  assert.match(await dialog.innerText(), /same title, start, end and location/i);
  const confirm = dialog.getByLabel(/I verified/);
  await confirm.check();
  await scope.focus();
  await scope.selectOption('3');
  assert.ok(await scope.evaluate(s => s === document.activeElement));
  assert.equal(await confirm.isChecked(), false);
  assert.equal(await table.count(), 1);
  assert.match(await table.innerText(), /Row 4\b/);
  assert.match(await dialog.innerText(), /same title, start, end and location/i);
  await dialog.getByLabel(/Include removal/).check();
  assert.equal(await scope.inputValue(), '3');
  assert.equal(await scope.locator('option').count(), 5);
  await scope.selectOption('2');
  assert.equal(await table.count(), 1);
  assert.match(await table.innerText(), /Row 3\b/);
  assert.doesNotMatch(await dialog.innerText(), /same title, start, end and location/i);
  assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
  assert.equal(await page.evaluate(() => window.applied), undefined);
  await confirm.check();
  await dialog.getByRole('button', { name: 'Sync selected changes' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.applied), {
    operation: 'apply', reviewId: 'sample', target: 'school', year: '2027', remove: true, only: 2,
  });
});

test('Sync choices keep the server order and hide protected text, even at large phone font sizes', async t => {
  const page = await phone(t);
  await page.goto('https://calendar.test/');
  await page.evaluate(async () => {
    const { calendarControls } = await import('/suite-calendar-controls.js');
    const event = {
      summary: 'A'.repeat(160), location: 'L'.repeat(160),
      start: { date: '2027-02-01' }, end: { date: '2027-02-02' },
    };
    const rows = [
      { action: 'Unchanged', event },
      { action: 'Protected', event: { ...event, description: 'Hidden text' },
        before: { ...event, description: 'Hidden remote' } },
      { action: 'Update', event: { ...event, description: 'Family notice' }, before: event },
      { action: 'Update', event: { ...event, end: { date: '2027-02-03' } }, before: event },
    ];
    const ctx = window.ctx = {
      user: { role: 'admin', email: 'admin@example.org' }, revision: 3,
      data: { calendars: { parent: { id: 'Parents' } }, years: { 2027: { published: { events: [] } } } },
      status() {},
      async helperSync(body) {
        if (body.operation === 'preview') return { reviewId: 'sample', rows };
        window.applied = body;
        return { count: 1, completed: 1 };
      },
    };
    document.documentElement.style.fontSize = '200%';
    const board = { tools: document.querySelector('main'), render() {} };
    calendarControls({ board, ctx, year: '2027', draw() {}, reviewTarget: 'parent' });
  });
  const dialog = page.getByRole('dialog');
  const scope = dialog.getByRole('combobox', { name: /^Sync selection/ });
  await scope.waitFor();
  assert.deepEqual(await scope.evaluate(s => [...s.options].map(o => o.value)), ['', '2', '3']);
  assert.doesNotMatch(await dialog.textContent(), /Hidden text|Hidden remote/);
  assert.doesNotMatch(await scope.textContent(), /Family notice/);
  await scope.selectOption('2');
  assert.match(await dialog.locator('.cal-sync-selected').innerText(), /^Row 3.*2027-02-02/);
  assert.match(await dialog.locator('tbody').innerText(), /Family notice/);
  assert.match(await dialog.locator('.cal-sync-warning').innerText(), /Rows 1, 2, 3/);
  for (const element of [dialog, dialog.locator('.cal-sync-selected'), dialog.locator('.cal-sync-warning')])
    assert.ok(await element.evaluate(el => el.scrollWidth <= el.clientWidth));
  await dialog.getByLabel(/I verified/).check();
  // A stale control cannot substitute another index without a new review.
  await scope.evaluate(s => s.value = '3');
  await dialog.getByRole('button', { name: 'Sync selected changes' }).click();
  await dialog.getByText(/Review the changes and tick/).waitFor();
  assert.equal(await page.evaluate(() => window.applied), undefined);
  await page.evaluate(() => window.ctx.user.role = 'user');
  await scope.selectOption('2');
  await dialog.waitFor({ state: 'detached' });
  assert.doesNotMatch(await page.locator('body').textContent(), /Family notice/);
  assert.equal(await page.evaluate(() => window.applied), undefined);
});

test('A Calendar access refusal clears the selected row and private comparison without replay', async t => {
  const page = await phone(t);
  await page.goto('https://calendar.test/');
  await page.evaluate(async () => {
    const { calendarControls } = await import('/suite-calendar-controls.js');
    const event = { summary: 'Private activity', start: { date: '2027-02-01' }, end: { date: '2027-02-02' } };
    window.attempts = 0;
    const ctx = {
      user: { role: 'power', email: 'test@example.org' },
      data: { calendars: {}, years: { 2027: { published: { events: [] } } } },
      status(text) { window.message = text; },
      async helperSync({ operation }) {
        if (operation === 'preview') return {
          reviewId: 'sample', rows: [{ action: 'Create', event }, { action: 'Create', event }],
        };
        window.attempts++;
        throw Object.assign(Error('Provider information'), { status: 403 });
      },
    };
    const board = { tools: document.querySelector('main'), render() {} };
    calendarControls({ board, ctx, year: '2027', draw() {}, reviewTarget: 'school' });
  });
  await page.getByRole('combobox', { name: /^Sync selection/ }).selectOption('1');
  await page.getByLabel(/I verified/).check();
  await page.getByRole('button', { name: 'Sync selected changes' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.attempts), 1);
  assert.equal(await page.locator('dialog.cal-sync').count(),0);
  assert.match(await page.evaluate(() => window.message), /access changed/);
  assert.doesNotMatch(await page.locator('body').textContent(), /Private activity|Provider information/);
});

test('Access refusal during Calendar preview clears the form and suppresses provider details',async t=>{
  const page=await phone(t);
  await page.goto('https://calendar.test/');
  const result=await page.evaluate(async()=>{
    const {calendarControls}=await import('/suite-calendar-controls.js');
    const board={tools:document.querySelector('main'),render(){}};
    let message='',attempts=0;
    const ctx={
      user:{role:'power',email:'calendar@example.org'},
      data:{calendars:{},years:{2027:{published:{events:[]}}}},
      status(value){message=value;},
      async helperSync(){
        attempts++;
        throw Object.assign(Error('Private provider information'),{status:403});
      },
    };
    calendarControls({board,ctx,year:'2027',draw(){},reviewTarget:'school'});
    await Promise.resolve();
    await Promise.resolve();
    return {attempts,message,found:!!document.querySelector('dialog.cal-sync'),text:document.body.textContent};
  });
  assert.equal(result.attempts,1);
  assert.equal(result.found,false);
  assert.match(result.message,/access changed.*No changes sent/);
  assert.doesNotMatch(result.text,/Private provider information/);
});
