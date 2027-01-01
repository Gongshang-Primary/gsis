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
  await page.getByRole('button',{name:'Cancel'}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});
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
