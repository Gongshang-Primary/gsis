import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dutyCaption } from '../public/roster-duty-periods.js';
import { dutyDates, dutyRange } from '../public/roster-tools.js';
import { apply,view } from '../server/suite-roster.mjs';

const a='one@gsps.edu.sg',b='two@gsps.edu.sg',admin={role:'admin',email:a};
const from='2030-01-04',to='2030-01-09',skip='2030-01-08',current='2030-01-01';
const dates={weekdays:true,exclude:skip};
test('Duty dates spell out the month regardless of browser date order',()=>{
  assert.equal(dutyCaption('2027-01-04','2027-01-17'),'4 Jan 2027 to 17 Jan 2027');
  assert.equal(dutyCaption(from,from),'4 Jan 2030');
  assert.equal(dutyCaption(from,''),'');
  assert.equal(dutyCaption(to,from),'');
});
test('School duty includes only the reviewed weekdays and never replaces an excluded officer',()=>{
  assert.deepEqual(dutyDates(from,to,dates,current),[from,'2030-01-07',to]);
  const before={ [skip]:[b], '2030-01-06':[b] };
  const expected={...before,[from]:[a],'2030-01-07':[a],[to]:[a]};
  const result=dutyRange(before,from,to,[a],current,dates);
  assert.deepEqual(result,expected);
  assert.deepEqual(dutyRange(result,from,to,[],current,dates),before);
  assert.deepEqual(dutyRange(result,from,to,[a],current,dates),expected);
  assert.equal(dutyDates(from,to,{},current).length,6);
  assert.equal(dutyDates(from,to,{exclude:skip+', 2030-01-07\n'+skip},current).length,4);
  assert.throws(()=>dutyRange({...before,[to]:[b]},from,to,[a],current,dates),/different team/);
  assert.deepEqual(Object.keys(before),[skip,'2030-01-06']);
  const next=apply({onDuty:result},{},admin);
  assert.deepEqual(view(next,{role:'user',email:b}).onDuty,{[skip]:[b],'2030-01-06':[b]});
  assert.throws(()=>apply({onDuty:result},{},{role:'user',email:b}),/Scheduling/);
});
test('Dates must be real, in range and include at least one selected day',()=>{
  for(const exclude of ['2030-02-30','2030-01-03','2030-01-10','8/1/2030','2030-01-07,xxx'])
    assert.throws(()=>dutyDates(from,to,{exclude},current),/date/i);
  assert.throws(()=>dutyDates('2030-01-05','2030-01-06',{weekdays:true},current),/No dates/);
  assert.throws(()=>dutyDates(from,to,dates,to),/later/);
  assert.throws(()=>dutyDates(from,'2031-01-05',dates,current),/366/);
  assert.throws(()=>dutyDates(from,'',dates,current),/Choose/);
});

test('Officer reviews exact dates, reuses a saved team and reconfirms changes before granting duty',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:780}});
  page.setDefaultTimeout(5000);
  let saved;
  await page.exposeFunction('save',v=>{saved=v});
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!=='https://roster.test')return route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:
      '<link rel="stylesheet" href="base.css"><script type="module">import {dutyEditor} from "./roster-tools.js";dutyEditor({data:{onDuty:{"2029-12-01":["'+a+'"]}},save:window.save},"2029-12-31",()=>{});</script>'});
    return route.fulfill({contentType:u.pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+u.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  const start = page.getByLabel('Start date',{exact:true});
  const end = page.getByLabel('End date',{exact:true});
  await start.fill(from);
  assert.equal(await end.inputValue(),from);
  await end.fill(to);
  const caption=page.locator('.duty-caption');
  assert.equal(await caption.innerText(),'4 Jan 2030 to 9 Jan 2030');
  await page.getByLabel('Reuse a duty team').selectOption({index:1});
  await page.getByLabel('Weekdays only').check();
  const confirm=page.getByRole('checkbox',{name:/Confirm/});
  await confirm.check();
  await page.getByLabel('Skip dates').fill(skip);
  assert.equal(await confirm.isChecked(),false);
  assert.match(await page.locator('dialog').innerText(),/3 dates/);
  await page.getByText('Review dates').click();
  assert.match(await page.locator('details').innerText(),/2030-01-07/);
  assert.doesNotMatch(await page.locator('details').innerText(),/2030-01-08/);
  assert.equal(saved,undefined);
  await confirm.check();
  await start.fill('2030-01-07');
  assert.equal(await confirm.isChecked(),false);
  assert.match(await page.locator('dialog').innerText(),/2 dates/);
  assert.equal(await caption.innerText(),'7 Jan 2030 to 9 Jan 2030');
  await start.fill(from);
  await confirm.check();
  await page.getByRole('button',{name:'Save changes'}).click();
  await page.locator('dialog').waitFor({state:'detached'});
  assert.deepEqual(saved.onDuty,{'2029-12-01':[a],[from]:[a],'2030-01-07':[a],[to]:[a]});
});

test('Short SMC duty periods give each officer authority only within the assigned dates',()=>{
  const first=dutyRange({},from,'2030-01-07',[a],current,{weekdays:true});
  const both=dutyRange(first,skip,to,[b],current);
  const data=apply({onDuty:both},{},admin);
  assert.deepEqual(Object.keys(view(data,{role:'user',email:a}).onDuty),[from,'2030-01-07']);
  assert.deepEqual(Object.keys(view(data,{role:'user',email:b}).onDuty),[skip,to]);
  assert.throws(()=>dutyRange(both,from,to,[a],current),/different team/);
  const corrected=dutyRange(both,skip,to,[],current);
  assert.deepEqual(corrected,first);
});
