import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { apply, view } from '../server/suite-roster.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const shell=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace('<script type="module" src="./suite.js"></script>','');
const date='2099-01-05';
const teacher={email:'teacher@gsps.edu.sg',role:'user'};
const officer={email:'duty@gsps.edu.sg',role:'user'};
const current={...defaultPeriodStarts,3:'08:45',4:'09:20',16:'23:50'};
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
const comparison=dialog=>dialog.getByRole('table',{name:'Period times in Singapore'});

async function open(page,{user=teacher,unknown=false,legacy=false}={}) {
  const day=emptyDay(date);
  day.staff=[{id:'t',name:'Teacher',group:'EO',available:'0-16',quota:'4'}];
  day.lessons=[{id:'one',className:'1T',teachers:['t'],subject:'Math',periods:'2,3,16'}];
  day.started='2';
  const settings={days:{[date]:day},onDuty:{[date]:[officer.email]},runs:[],published:{},archive:[]};
  const input={alias:teacher.email,date,...(legacy ? {start:'08:00',end:'09:45'} : {periods:[2,3,16]})};
  let data=apply({absenceEntry:input},settings,teacher,defaultPeriodStarts);
  if (unknown) delete data.absenceCalendar[0].periodTimes;
  const writes=[];
  await page.exposeFunction('saveCalendar',change=>{
    writes.push(change);
    data=apply(change,data,user,current);
    return view(data,user);
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://report-hours.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:shell});
    if (!/^\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://report-hours.test/');
  await page.evaluate(async({date,user,teacher,data,current})=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const ctx={user,data,periodStarts:current,revision:1,
      absenceContacts:[{id:'t',email:teacher.email,name:'Teacher'}],
      status(text) {document.querySelector('#status').textContent=text;},
      async save(change) {ctx.data=await window.saveCalendar(change);}};
    window.revokeDuty=()=>{ctx.data.onDuty={};};
    const render=()=>absenceCalendar(ctx,{tools:document.querySelector('main')},date,render,
      user.email===teacher.email ? 'Mine' : 'School');
    render();
  },{date,user,teacher,data:view(data,user),current});
  return {writes,saved:()=>data.absenceCalendar[0]};
}

async function action(page,label) {
  const menu=page.locator('.ops-row-menu');
  if ((await menu.getAttribute('open'))===null) await menu.locator('summary').click();
  await click(menu,label);
  return page.getByRole('dialog');
}

test('A teacher sees the original and current bells before editing, including a changed end and P16',async({page})=>{
  await page.setViewportSize({width:320,height:760});
  const {writes,saved}=await open(page);
  const dialog=await action(page,'View');
  await expect(dialog).toContainText('Bell times changed for P2, P3, P16');
  const hours=comparison(dialog);
  await expect(hours.getByRole('columnheader')).toHaveText(['Period','Reported','Current']);
  await expect(hours.getByRole('cell')).toHaveText([
    '08:00 to 08:30','08:00 to 08:45','08:30 to 09:00','08:45 to 09:20','15:00 to 15:30','23:50 to 24:00',
  ]);
  for (const width of [320,375,1200]) {
    await page.setViewportSize({width,height:760});
    expect(await dialog.evaluate(root=>root.scrollWidth<=root.clientWidth+1)).toBe(true);
    const overflowing=await hours.evaluate(table=>[...table.querySelectorAll('td,th')]
      .filter(cell=>cell.scrollWidth>cell.clientWidth+1)
      .map(cell=>[cell.textContent,cell.clientWidth,cell.scrollWidth]));
    expect(overflowing,'Cells at '+width+'px').toEqual([]);
  }
  await click(dialog,'Close');
  await expect(dialog).toHaveCount(0);
  const edit=await action(page,'Edit');
  await expect(comparison(edit)).toBeVisible();
  await expect(edit.getByRole('button',{name:'Period 3, 08:45 to 09:20'})).toHaveAttribute('aria-pressed','true');
  await click(edit,'Period 4, 09:20 to 09:30');
  await click(edit,'Save absence');
  await expect(edit).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0].absenceEntry.periodTimes).toBeUndefined();
  expect(saved().periodTimes).toEqual({2:'08:00 to 08:30',3:'08:30 to 09:00',4:'09:20 to 09:30',16:'15:00 to 15:30'});
});

test('An older explicit report names unavailable times without presenting the current clock as original',async({page})=>{
  await open(page,{unknown:true});
  const dialog=await action(page,'View');
  await expect(dialog).not.toContainText('Bell times changed');
  await expect(comparison(dialog).getByRole('cell')).toHaveText([
    'Not recorded','08:00 to 08:45','Not recorded','08:45 to 09:20','Not recorded','23:50 to 24:00',
  ]);
});

test('A legacy clock report keeps its actual time range and has no manufactured periods',async({page})=>{
  await open(page,{legacy:true});
  const dialog=await action(page,'View');
  await expect(dialog).toContainText('08:00 to 09:45');
  await expect(comparison(dialog)).toHaveCount(0);
});

test('SMC confirmation reviews only remaining periods and cannot reopen after access changes',async({page})=>{
  const {writes}=await open(page,{user:officer});
  const dialog=await action(page,'Review timetable relief');
  await expect(comparison(dialog).getByRole('rowheader')).toHaveText(['P3','P16']);
  await expect(dialog).toContainText('08:30 to 09:00');
  await expect(dialog).toContainText('08:45 to 09:20');
  await click(dialog,'Cancel');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(()=>window.revokeDuty());
  await action(page,'Review timetable relief');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('Access or the report changed');
  expect(writes).toEqual([]);
});
