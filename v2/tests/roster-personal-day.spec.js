import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {appliedFixture} from './roster-personal-applied.mjs';
import { personalFixture, user, monday, saturday } from './roster-personal-fixture.mjs';

const shell=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace('<script type="module" src="./suite.js"></script>','');
const source=readFileSync(new URL('../../roster-update/public/roster-operations-ui.js',import.meta.url),'utf8');
const classic=runInNewContext(source.split('/* GSIS_ROSTER_TIMETABLE_VIEW_END */')[0]+'\nGSISRosterTimetableView');
const table=page=>page.locator('table.ops-daily-overlay');
async function open(page,{today=saturday,who=user,changed=false,retry=false,applied=false,rollover=false,...options}={}) {
  const fixture=applied ? appliedFixture() : personalFixture();
  const calls=[];
  let daily,issued,waDuties;
  try {
    fixture.publish(options);
    daily=fixture.read(today,who);
    if (!applied) waDuties=fixture.state(who).waDuties;
    if (rollover) issued=fixture.read(monday,who);
  } finally { fixture.db.close(); }
  await page.setViewportSize({width:390,height:820});
  if (rollover) await page.clock.install({time:new Date(today+'T23:59:00+08:00')});
  else await page.clock.setFixedTime(new Date(today+'T10:00:00+08:00'));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:shell});
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.exposeFunction('ownDay',(date,teacher,type)=>{
    calls.push([date,teacher,type]);
    if (retry && calls.length===1) throw Error('Offline');
    if (rollover && date===monday) return issued;
    return changed ? {...daily,revision:42} : daily;
  });
  await page.goto('https://roster.test/?date='+monday+'#Duties');
  await page.evaluate(async ({who,waDuties})=>{
    const {mount}=await import('./suite-roster.js');
    mount(document.querySelector('main'),{data:{},user:who,exchange:{},revision:0,waDuties,
      teacherPattern:(...args)=>window.ownDay(...args),status(){}});
  },{who,waDuties});
  return {daily,calls,issued};
}

// Compare labels, line breaks, changed markers and both rows to the real
// v0.9 daily renderer. The current table also has keyboard scroll controls.
async function compare(page,daily) {
  const expected=classic.render(daily);
  await expect(table(page)).toBeVisible();
  const actual=await table(page).evaluate((table,expected)=>{
    const legacy=new DOMParser().parseFromString(expected,'text/html').querySelector('table');
    const cells=table=>[...table.rows].map(row=>[...row.cells].map(cell=>[
      cell.innerHTML,cell.className.trim(),cell.dataset.timetableChanged]));
    return {reference:cells(legacy),current:cells(table)};
  },expected);
  expect(actual.current).toEqual(actual.reference);
}

test('Saturday remains today with Monday selected and keeps both aligned rows across phone and desktop widths',async({page})=>{
  const {daily,calls}=await open(page);
  await expect(page.getByLabel('Roster date')).toHaveValue(monday);
  await expect(page.getByRole('heading',{name:'Your timetable · 2 Jan 2027 (Sat)'})).toBeVisible();
  await compare(page,daily);
  expect(calls).toEqual([[saturday,undefined,'mine']]);
  await expect(table(page).locator('caption')).toHaveText('Sam Lee · '+saturday);
  await expect(table(page).locator('tbody td')).toHaveCount(34);
  await expect(page.getByText('Today’s published timetable includes suspended timetable, absence and relief changes. The usual baseline is aligned below for comparison.')).toBeVisible();
  await expect(page.locator('main')).toContainText('Blank cells do not confirm availability.');
  await expect(page.locator('main')).not.toContainText(/Switched Science|Math|Private/);
  for (const width of [320,390,1366]) {
    await page.setViewportSize({width,height:800});
    const layout=await table(page).evaluate(grid=>{
      const host=grid.parentElement;
      host.scrollLeft=host.scrollWidth;
      return {screen:document.documentElement.scrollWidth,scrollable:host.scrollLeft>0,
        blue:getComputedStyle(grid.tHead.rows[0].cells[1]).backgroundColor,
        aligned:[...grid.rows[0].cells].every((cell,i)=>[1,2].every(n=>
          Math.abs(cell.getBoundingClientRect().x-grid.rows[n].cells[i].getBoundingClientRect().x)<1))};
    });
    expect(layout.screen).toBe(width);
    expect(layout.aligned).toBe(true);
    expect(layout.blue).toBe('rgb(37, 95, 140)');
    if (width<=390) expect(layout.scrollable).toBe(true);
  }
});

test('A published STAPLER comparison is aligned to issued hours, with absence and relief changes in the upper row',async({page})=>{
  const {daily}=await open(page,{today:monday,stapler:true});
  await compare(page,daily);
  const duties=page.locator('.ops-duty-section').filter({hasText:'Today ·'});
  await expect(duties).toContainText(/P3.*Relief Art/);
  await expect(duties).not.toContainText('No published relief duties');
  await expect(table(page).locator('[data-timetable-changed]')).toHaveCount(4);
  await expect(table(page).locator('tbody tr').first()).toContainText(/Absent.*Relief Art.*Switched Science/);
  await expect(table(page).locator('tbody tr').last()).toContainText('Math');
  await expect(table(page).locator('thead')).toContainText(/07:40.*23:50.*24:00/);
  await expect(table(page)).not.toContainText(/Private|Never visible|Another teacher/);
  await expect(page.locator('main')).toContainText('Its source could not be verified.');
});

test('Real planner aliases preserve the published move and its original cell under the same teacher',async({page})=>{
  const {daily}=await open(page,{today:monday,applied:true});
  await compare(page,daily);
  const rows=table(page).locator('tbody tr');
  await expect(rows.first().locator('td').nth(5)).toContainText('Math');
  await expect(rows.last().locator('td').nth(3)).toContainText('Math');
  await expect(table(page).locator('[data-timetable-changed]')).toHaveCount(2);
  await expect(table(page)).not.toContainText('Private lesson');
});

test('Changed bell times mark unmatched slots without suggesting a lesson was removed',async({page})=>{
  await open(page,{today:monday,applied:true,mode:'before apply',move:false});
  const grid=table(page);
  await expect(grid.getByText('No matching time')).toHaveCount(2);
  await expect(grid.locator('[data-timetable-changed]')).toHaveCount(0);
  await expect(grid.locator('tbody tr').first()).toContainText(/Morning.*Art.*Science.*Math/);
  await expect(grid.locator('tbody tr').last()).toContainText(/Morning.*No matching time.*No matching time.*Math/);
  await expect(page.locator('main')).toContainText('Only periods with the same start and end times are compared.');
});

test('Changing the bell after Apply cannot move lessons or change the comparison at relief release',async({page})=>{
  const {daily}=await open(page,{today:monday,applied:true,mode:'end and start',move:false});
  await compare(page,daily);
  await expect(table(page).getByText('No matching time')).toHaveCount(0);
  await expect(table(page).locator('[data-timetable-changed]')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Applied timetable v2 is visible to Roster users.');
  await expect(page.locator('main')).toContainText('This view also includes released absences and relief.');
});

test('A verified free day has different evidence from an unavailable original day',async({page})=>{
  await open(page,{today:monday,who:{...user,email:'empty@gsps.edu.sg'}});
  await expect(page.locator('main')).toContainText('This publication has no lessons, absences or relief for you.');
  await expect(table(page).locator('tbody td')).toHaveCount(34);
});

test('A missing STAPLER original never marks every lesson changed. Retry keeps the date.',async({page})=>{
  const {calls}=await open(page,{today:monday,stapler:true,original:false,clock:false,retry:true});
  await page.getByRole('button',{name:'Retry timetable'}).click();
  await expect(table(page)).toBeVisible();
  await expect(table(page).locator('[data-timetable-changed]')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('The original baseline was not recorded');
  await expect(page.locator('main')).toContainText('Current school times are shown for reference.');
  expect(calls.map(row=>row[0])).toEqual([monday,monday]);
});

test('A stale comparison does not render any of the new lessons',async({page})=>{
  await open(page,{today:monday,changed:true});
  await expect(page.locator('main')).toContainText('The roster changed.');
  await expect(page.locator('main')).not.toContainText('Math');
  await expect(table(page)).toHaveCount(0);
});

for (const starter of ['working','upload']) test('Usual baseline identifies the chosen '+starter+' start without changing the Classic rows',async({page})=>{
  const {daily}=await open(page,{today:monday,applied:true,starter});
  await compare(page,daily);
  const rows=table(page).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('td').nth(3)).toContainText('Drama');
  await expect(rows.last().locator('td').nth(3)).toContainText(starter==='upload' ? 'Math' : 'Drama');
  await expect(page.locator('main')).toContainText(starter==='upload' ?
    'Usual baseline shows the uploaded timetable saved with this publication.' :
    'Usual baseline shows the working timetable used to start this STAPLER plan.');
  await expect(page.locator('main')).not.toContainText(/source could not be verified|weekBasis|Private lesson/);
  await page.setViewportSize({width:320,height:800});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

for (const hidden of [false,true]) test('Monday becomes today at Singapore midnight with Monday already selected, '+(hidden?'on focus':'in view'),async({page})=>{
  const sunday='2027-01-03';
  const {daily,calls,issued}=await open(page,{today:sunday,rollover:true});
  await compare(page,daily);
  const date=page.getByLabel('Roster date');
  await date.focus();
  if(hidden) await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(65000);
  if(hidden) {
    expect(calls).toHaveLength(1);
    await page.evaluate(()=>{
      delete document.hidden;
      window.dispatchEvent(new Event('focus'));
    });
  }
  await expect(page.getByRole('heading',{name:'Your timetable · 4 Jan 2027 (Mon)'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Today · 4 Jan 2027 (Mon)'})).toBeVisible();
  await compare(page,issued);
  await expect(date).toHaveValue(monday);
  await expect(date).toBeFocused();
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  expect(calls).toEqual([[sunday,undefined,'mine'],[monday,undefined,'mine']]);
});
