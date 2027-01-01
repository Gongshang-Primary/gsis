import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const date = '2027-01-04';
async function setup(t, hash = '', role = 'user', history = false) {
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
       const other='2098-01-06';
       const more=${history};
       const extra=more ? {
         [other]:{requests:[{...request,id:'different',from:'Future peer'},
           {...request,id:'sent',to:'Recipient',mine:true,incoming:false,status:'declined',reason:'Private reply <i>text</i>'},
           {...request,id:'team',from:'Other staff request',incoming:false,mine:false}]}
       } : {};
       if(more) request.status='expired';
       mount(document.querySelector('main'),{data:{},exchange:{[date]:record,...extra},periodStarts:{0:"06:55",1:"07:25"},user:{role:'${role}',email:'test@gsps.edu.sg'},
       teacherPattern:more ? async (day,teacher,type)=>{
         if(day!==today || teacher || type!=='mine') throw Error('unexpected timetable request');
         return {publication:'today',day:{date:today,absent:[2],baseline:[{subject:'Original',periods:'3'}],
           lessons:[{subject:'Modified',periods:'3'},{subject:'Unavailable',periods:'2'}]}};
       } : undefined,
       rosterSummary:{[today]:{published:true},[date]:{missingDuty:${role === 'power'}}},
       waDuties:more ? {
         [other]:{publication:'future',periods:[{period:3,subject:'Art',assignedBy:'Peer arrangement'},
            {period:0,className:'TG Blue',subject:'English',instruction:'SMC · Meet at gate',assignedBy:'Officer',combined:true}]},
         [today]:{publication:'today',periods:[{period:4,subject:'Current'}],acknowledged:true},
         '2019-01-07':{publication:'old',periods:[{period:6,subject:'Older'}]},
         '2020-01-06':{publication:'past',periods:[{period:5,subject:'Past subject'}]}
       } : {[date]:{publication:'abc',periods:[{period:3,subject:'EL',instruction:'Read <b>Chapter 2</b>.'}]}},
       whatsapp:async (op,payload)=>{if(op==='ack'&&more){window.saved.push(payload);return {acknowledged:true}}if(op!=='rosterWarnings')throw Error('Unexpected operation');return {date:today,pending:[{name:'Test Staff',period:2,minutes:3}]};},status(){},save:async({lessonAction:a})=>{
         window.saved.push(a);
         if (a.action==='instruct')lesson.instruction=a.text;
         if (a.action==='ask')record.requests.push({...request,id:'outgoing',incoming:false,mine:true,from:'Me',to:'Teacher',status:'pending'});
         if (['withdraw','accept','decline'].includes(a.action))Object.assign((extra[a.date]||record).requests.find(r=>r.id===a.id),{status:'done',reason:a.reason});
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

test('Duties groups current publications, keeps acknowledgements scoped and replies for the exact request date',async t=>{
  const {page,click,dialog,calls}=await setup(t,'#Duties','user',true);
  const section=name=>page.locator('section').filter({has:page.getByRole('heading',{name})});
  await section(/Today ·/).getByText('Current',{exact:true}).waitFor();
  const timetable=section(/Your timetable ·/);
  await timetable.getByText('Modified').waitFor();
  assert.match(await timetable.innerText(),/P0[\s\S]*P16[\s\S]*Original[\s\S]*Absent[\s\S]*Modified[\s\S]*Current/);
  assert.doesNotMatch(await timetable.innerText(),/Unavailable/);
  const next=section('Upcoming');
  assert.match(await next.innerText(),/P0[\s\S]*06:55 to 07:25[\s\S]*TG Blue · English[\s\S]*Officer · Combined[\s\S]*SMC · Meet at gate[\s\S]*P3[\s\S]*Peer arrangement/);
  assert.match(await section('Past duties').innerText(),/Past subject[\s\S]*Older/);
  assert.match(await section('Requests you sent').innerText(),/Private reply <i>text<\/i>/);
  assert.doesNotMatch(await page.locator('main').innerText(),/Other staff request/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
  await click('Acknowledge my duties',next);
  await dialog.getByText('SMC · Meet at gate').waitFor();
  await click('Acknowledge',dialog);
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await calls(),[{date:'2098-01-06',publication:'future'}]);
  await click('Decline');
  await dialog.getByLabel('Reason for declining').fill('   ');
  await click('Decline',dialog);
  await dialog.getByText('Enter a reason for declining.').waitFor();
  await click('Cancel',dialog);
  assert.equal((await calls()).length,1);
  await click('Decline');
  assert.equal(await dialog.locator('textarea').getAttribute('maxlength'),'2000');
  await dialog.locator('textarea').fill('  Busy  ');
  await click('Decline',dialog);
  await dialog.waitFor({state:'detached'});
  assert.deepEqual((await calls())[1],{date:'2098-01-06',action:'decline',id:'different',reason:'Busy'});
  await section('Colleagues’ relief requests').getByText('Busy').waitFor();
});

test('Lesson cover requires a reason before declining and renders it as text',async t=>{
  const {page,click,dialog,calls}=await setup(t,'#Requests');
  await click('Decline');
  await click('Decline',dialog);
  assert.deepEqual(await calls(),[]);
  await dialog.locator('textarea').fill('Busy <b>today</b>');
  await click('Decline',dialog);
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await calls(),[{date,action:'decline',id:'incoming',reason:'Busy <b>today</b>'}]);
  await page.getByText('Busy <b>today</b>').waitFor();
});
