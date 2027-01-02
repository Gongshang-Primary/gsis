import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { school } from './staff-baseline-school.mjs';
import { user,monday } from './roster-personal-fixture.mjs';
import { suiteRequest } from '../server/suite.mjs';
import { readFile } from 'node:fs/promises';
import { readRoster,writeRoster } from '../server/suite-roster-storage.mjs';

async function open(page,screen,{actor=user,meeting=false,width=390,threeGaps=false}={}) {
  const f=school({after:finish=>page.once('close',finish)},{meeting,threeGaps});
  if (meeting) {
    const data=readRoster(f.sql);
    data.onDuty={[monday]:['otherstaff@gsps.edu.sg']};
    const day=data.days[monday];
    day.absences[0].periods='6';
    data.absenceCalendar=[{id:'reported',date:monday,email:'otherstaff@gsps.edu.sg',
      reportedStaffId:day.staff[1].id,periods:[7],typeId:'regular',generalNote:'Private reason'}];
    for(const person of data.days['2027-01-11'].staff) person.available='0-16';
    writeRoster(f.sql,data);
  }
  const store={suite:f.suite,ctx:{storage:{transactionSync:fn=>fn()}}};
  const issues=[];
  await page.setViewportSize({width,height:844});
  page.on('pageerror',error=>issues.push(error.message));
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (url.origin!=='https://roster.test') return route.abort();
    const path=url.pathname;
    if (path==='/v2/api/session') return route.fulfill({json:{...actor,enabled:true}});
    if (path.startsWith('/v2/roster/api/')) {
      const action=path.split('/').at(-1);
      if (!['state','start','updates','timetable'].includes(action)) {
        issues.push(action);
        return route.abort();
      }
      const response=await suiteRequest(store,new Request(request.url(),{
        method:request.method(),body:request.postData() || undefined}),{user:actor},'roster',action);
      const json=await response.json();
      if (!response.ok || action==='timetable' && /Unapplied|Private reason|ReaderPrivate|OtherPrivate|secret/.test(JSON.stringify(json)))
        issues.push([action,response.status]);
      return route.fulfill({status:response.status,json});
    }
    const file=path==='/v2/roster/' ? 'roster.html' : path.match(/^\/v2\/roster\/([\w.-]+\.(?:js|css))$/)?.[1];
    if (file) return route.fulfill({path:fileURLToPath(new URL('../public/'+file,import.meta.url))});
    return route.abort();
  });
  await page.goto('https://roster.test/v2/roster/?date='+monday+'#'+screen);
  await expect(page.locator('#status')).toHaveText('Baseline timetable · '+monday);
  return issues;
}

test('ordinary staff phone compares Jan 4 and Jan 5 lessons without a relief publication',async({page})=>{
  const issues=await open(page,'checkAvailability');
  const selector=page.getByLabel('Check teachers together');
  await selector.selectOption({label:'Sam Lee'});
  await selector.selectOption({label:'Another teacher'});
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  await expect(page.locator('.availability-table tbody tr')).toHaveCount(17);
  await expect(page.locator('main')).toContainText('Blue names have no recorded conflict.');
  await expect(page.locator('main')).toContainText('A timetable gap does not confirm availability.');
  await page.getByRole('button',{name:'Refresh availability'}).click();
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  const date=page.locator('input[type=date]').first();
  await date.fill('2027-01-05');
  await expect(page.locator('#status')).toHaveText('Baseline timetable · 2027-01-05');
  // Public aliases are date specific. Never transfer by a display name.
  await expect(page.locator('.teacher-chip')).toHaveCount(0);
  await selector.selectOption({label:'Sam Lee'});
  await selector.selectOption({label:'Another teacher'});
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  await expect(page.locator('.availability-table tbody tr')).toHaveCount(17);
  await date.fill('2027-01-18');
  await expect(page.locator('#status')).toHaveText('Not yet available · 2027-01-18');
  await expect(page.locator('main')).toContainText('Timetable not yet available for this date.');
  await expect(page.locator('.teacher-chip,.availability-table')).toHaveCount(0);
  expect(issues).toEqual([]);
});

test('ordinary staff phone browses both weeks for a teacher, class and TG before Daily Notify',async({page})=>{
  const issues=await open(page,'timetable');
  for (const [type,label] of [['Teacher','Sam Lee'],['Class','3P'],['TG','3P · SS group']]) {
    if(type!=='Teacher') await page.getByRole('button',{name:type+' timetables'}).click();
    const search=page.locator('#nameSearch');
    await search.fill(label);
    await search.press('Enter');
    const weeks=page.locator('.roster-weekly table');
    await expect(weeks).toHaveCount(2);
    await expect(weeks.first()).toContainText('SS');
    await expect(weeks.last()).toContainText('Art');
    await expect(page.locator('main')).not.toContainText(/Unapplied|Private reason|ReaderPrivate/);
  }
  expect(issues).toEqual([]);
});
for (const [role,actor,width] of [
  ['teacher',user,360],['administrator',{role:'admin',email:'admin@gsps.edu.sg'},1366],
  ['duty officer',{role:'user',email:'otherstaff@gsps.edu.sg'},390]
]) test('same three teacher meeting check for '+role,async({page})=>{
  const issues=await open(page,'checkAvailability',{actor,meeting:true,width});
  const rows=page.locator('.availability-table tbody tr');
  const picker=page.getByLabel('Check teachers together');
  const table=page.locator('.availability-table');
  await expect(rows).toHaveCount(17);
  await expect(table.locator('thead th')).toHaveText(['Period','Available teachers']);
  await expect(page.locator('.common-free,.baseline-common-free')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/Eligible together|Weekly R|No working periods|Private reason/);
  await picker.click();
  const search=page.locator('[data-staff-search] input');
  await search.fill('lee');
  await search.press('Enter');
  await expect(page.locator('.teacher-chip')).toHaveCount(1);
  await expect(rows.nth(1)).toContainText('Unavailable · Sam Lee');
  await picker.selectOption({label:'Another teacher'});
  await picker.selectOption({label:'Third teacher'});
  await expect(page.locator('.teacher-chip')).toHaveCount(3);
  await expect(rows.first()).toContainText('Shared lesson gap');
  await expect(rows.nth(6)).toContainText('Unavailable · Sam Lee');
  await expect(rows.nth(7)).toContainText('Unavailable · Another teacher');
  await expect(rows.nth(3)).not.toContainText('Shared lesson gap');
  await expect(page.locator('.common-free')).toHaveCount(0);
  expect(await table.evaluate(n=>n.getBoundingClientRect().right<=innerWidth+1)).toBe(true);
  await page.screenshot({path:test.info().outputPath('meeting-'+width+'.png')});
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export CSV'}).click();
  const csv=await readFile(await (await download).path(),'utf8');
  expect(csv.trim().split('\n')).toHaveLength(18);
  expect(csv).toContain('Sam Lee');
  expect(csv).not.toMatch(/Private|ReaderPrivate|@|absence|quota|pending/i);
  await page.getByRole('button',{name:'Remove Third teacher'}).click();
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  await page.getByRole('button',{name:'Refresh availability'}).click();
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  await page.locator('input[type=date]').first().fill('2027-01-11');
  await expect(page.locator('#status')).toHaveText('Baseline timetable · 2027-01-11');
  await expect(page.locator('.teacher-chip')).toHaveCount(0);
  for(const label of ['Sam Lee','Another teacher','Third teacher']) await picker.selectOption({label});
  // A regular teacher's former Staff field cannot prove attendance.
  await expect(rows.first()).toHaveClass('baseline-common-free');
  await expect(rows.nth(1)).not.toHaveClass('baseline-common-free');
  await expect(page.locator('.common-free')).toHaveCount(0);
  expect(issues).toEqual([]);
});
for(const [role,actor] of [['teacher',user],['admin',{role:'admin',email:'admin@gsps.edu.sg'}]])
  test('three shared gaps at P0 P13 P16 without R or explicit hours for '+role,async({page})=>{
    const issues=await open(page,'checkAvailability',{actor,meeting:true,threeGaps:true});
    const picker=page.getByLabel('Check teachers together');
    for (const label of ['Sam Lee','Another teacher','Third teacher']) await picker.selectOption({label});
    await expect(page.locator('.meeting-summary')).toHaveText('Common lesson gaps · P0, P13, P16');
    const rows=page.locator('.availability-table tbody tr');
    expect(await rows.evaluateAll(list=>list.flatMap((row,i)=>row.classList.contains('baseline-common-free')?[i]:[]))).toEqual([0,13,16]);
    await expect(page.locator('.common-free')).toHaveCount(0);
    await rows.first().scrollIntoViewIfNeeded();
    await page.screenshot({path:test.info().outputPath('three-gaps-'+role+'.png')});
    expect(issues).toEqual([]);
  });
