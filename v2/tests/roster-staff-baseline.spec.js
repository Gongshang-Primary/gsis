import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { school } from './staff-baseline-school.mjs';
import { user,monday } from './roster-personal-fixture.mjs';
import { suiteRequest } from '../server/suite.mjs';

async function open(page,screen) {
  const f=school({after:finish=>page.once('close',finish)});
  const store={suite:f.suite,ctx:{storage:{transactionSync:fn=>fn()}}};
  const issues=[];
  await page.setViewportSize({width:390,height:844});
  page.on('pageerror',error=>issues.push(error.message));
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (url.origin!=='https://roster.test') return route.abort();
    const path=url.pathname;
    if (path==='/v2/api/session') return route.fulfill({json:{...user,enabled:true}});
    if (path.startsWith('/v2/roster/api/')) {
      const action=path.split('/').at(-1);
      if (!['state','start','updates','timetable'].includes(action)) {
        issues.push(action);
        return route.abort();
      }
      const response=await suiteRequest(store,new Request(request.url(),{
        method:request.method(),body:request.postData() || undefined}),{user},'roster',action);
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
  await expect(page.locator('main')).toContainText('Baseline lessons only.');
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
