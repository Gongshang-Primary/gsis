import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const date = '2027-01-04';
async function setup(t, hash = '', role = 'user') {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 780 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'https://roster.test' || pathname.includes('/api/')) {
      errors.push('Unexpected network request');
      return route.abort();
    }
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `
     <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">
     <link rel="stylesheet" href="/roster-classic.css"><link rel="stylesheet" href="/roster-operations.css">
     <main id="content"></main><script type="module">
       import {mount} from './suite-roster.js';
       const date='${date}',label='P1 · 2A · English';
       const lesson={id:'lesson',label,instruction:'',choices:[{id:'teacher',name:'Teacher'}]};
       const request={id:'incoming',label,from:'Peer',to:'Me',incoming:true,status:'pending'};
       const record={blocks:[lesson],requests:[request]};
       const today=new Date(Date.now()+480*60000).toISOString().slice(0,10);
       window.saved=[];
       mount(document.querySelector('main'),{data:{},exchange:{[date]:record},user:{role:'${role}',email:'test@gsps.edu.sg'},
       rosterSummary:{[today]:{published:true},[date]:{missingDuty:${role === 'power'}}},
       waDuties:{[date]:{publication:'abc',periods:[{period:3,subject:'EL',instruction:'Read <b>Chapter 2</b>.'}]}},
       whatsapp:async op=>{if(op!=='rosterWarnings')throw Error('Unexpected operation');return {date:today,pending:[{name:'Test Staff',period:2,minutes:3}]};},status(){},save:async({lessonAction:a})=>{
         window.saved.push(a);
         if (a.action==='instruct')lesson.instruction=a.text;
         if (a.action==='ask')record.requests.push({...request,id:'outgoing',incoming:false,mine:true,from:'Me',to:'Teacher',status:'pending'});
         if (['withdraw','accept','decline'].includes(a.action))record.requests.find(r=>r.id===a.id).status='done';
       }});
     </script>`,
      });
    return route.fulfill({
      contentType: pathname.endsWith('.js')
        ? 'text/javascript'
        : pathname.endsWith('.css')
          ? 'text/css'
          : 'image/svg+xml',
      body: await readFile(new URL('../public' + pathname, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/?date=' + date + hash);
  const click = async (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
  const dialog = page.locator('dialog[open]');
  const calls = () => page.evaluate(() => window.saved);
  return { page, click, dialog, calls };
}
test('Peer requests open from the message link and require confirmation before changing cover', async (t) => {
  const { page, click, dialog, calls } = await setup(t, '#Requests');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await click('Accept');
  assert.deepEqual(await calls(), []);
  await click('Accept', dialog);
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await calls(), [{ date, id: 'incoming', action: 'accept' }]);
  assert.equal(await page.getByRole('button', { name: 'Decline' }).count(), 0);
  await click('My lessons · 1');
  await click('Ask a colleague');
  await dialog.getByLabel('Colleague', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Search staff' }).fill('ACH');
  await page.locator('[data-staff-search]').getByRole('option', { name: 'Teacher' }).click();
  await click('Send request', dialog);
  await click('Withdraw');
  await click('Withdraw', dialog);
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual((await calls()).slice(1), [
    { date, id: 'lesson', action: 'ask', recipientId: 'teacher' },
    { date, id: 'outgoing', action: 'withdraw' },
  ]);
});
test('Instructions can be added and cleared. Only personal duties and their acknowledgement show the note', async (t) => {
  const { page, click, dialog, calls } = await setup(t);
  await click('Lesson cover');
  await click('My lessons · 1');
  await click('Add instructions');
  assert.equal(await dialog.locator('textarea').getAttribute('maxlength'), '500');
  await dialog.locator('textarea').fill('Check page 3');
  await click('Save instructions', dialog);
  await click('Edit instructions');
  await dialog.locator('textarea').fill('');
  await click('Save instructions', dialog);
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await calls(), [
    { date, id: 'lesson', action: 'instruct', text: 'Check page 3' },
    { date, id: 'lesson', action: 'instruct', text: '' },
  ]);
  await click('My Relief Duties');
  await page.getByText('Read <b>Chapter 2</b>.').waitFor();
  await click('Acknowledge my duties');
  await dialog.getByText('Read <b>Chapter 2</b>.').waitFor();
  await click('Cancel', dialog);
  await click('Daily Updates');
  assert.equal(await page.getByText('Read <b>Chapter 2</b>.').count(), 0);
});

test('Power users see urgent visible duties and the selected school day warning with an SMC shortcut', async (t) => {
  const { page, click } = await setup(t, '', 'power');
  await page.getByText('Test Staff · P2 in 3 min').waitFor();
  await page.getByText('No SMC scheduled for ' + date + '.').waitFor();
  await click('Assign SMC');
  await page.getByRole('button', { name: 'On duty SMC', exact: true }).waitFor();
  await page.getByText('⚠ No SMC scheduled', { exact: true }).waitFor();
});
