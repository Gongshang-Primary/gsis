import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

async function open(page,manager=true,verified=true,revision=1) {
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://impact.test' || route.request().method()!=='GET') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'+
        '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">'+
        '<link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://impact.test/');
  await page.evaluate(async({manager,verified,revision})=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const {clock}=await import('/stapler-times.js');
    const date='2099-01-05',user={role:'user',email:'synthetic@example.org'};
    const starts=Array.from({length:17},(_,i)=>clock(420+30*i));
    const initial={id:'one',teachers:['alias_a'],periods:'0-16',subject:'Art',className:'4A',venue:'Hall'};
    const staff=[{id:'alias_a',name:'Ada'},{id:'alias_b',name:'Bo'}];
    const lessons=[{...initial,periods:'1-16',venue:'Studio'},
      {...initial,id:'two',periods:'0',teachers:['alias_b']}];
    const state={date,canApply:manager,canEdit:true,canConfirm:true,revision:1,version:1,initialised:true,
      requests:[],sponsors:[],history:[],staff,lessons,startLessons:[initial],initialTiming:{starts},
      startLinksVerified:verified,...(manager ? {operationalStaff:staff,
        operational:[lessons[0],{...lessons[1],venue:'Roster room'}]} : {})};
    window.changeBell=()=>{state.schoolPeriodStarts=starts.with(2,'08:05');};
    const ctx={user,revision,periodStarts:starts,status(){},stapler:async()=>structuredClone(state)};
    sharedStapler({tools:document.querySelector('main div')},ctx,date,()=>{});
  },{manager,verified,revision});
  await page.getByRole('button',{name:'Changes',exact:true}).click();
  await page.getByText('Teacher and time changes',{exact:true}).click();
  return page.locator('details').filter({hasText:'Teacher and time changes'});
}

test('Changes keeps card review and filters the two authorised teacher comparisons by teacher, time and change',async({page})=>{
  const panel=await open(page);
  const grid=panel.getByRole('table');
  await expect(page.getByRole('table',{name:'Card changes since day start'})).toBeVisible();
  await expect(page.getByRole('table',{name:'Changes to Roster'})).toBeVisible();
  await expect(panel).toContainText('1 added · 1 removed · 16 changed');
  await expect(panel.getByRole('status')).toHaveText('1 to 15 of 18');
  await panel.getByRole('button',{name:'Next changes'}).click();
  await expect(grid.locator('tbody tr')).toHaveCount(3);
  await panel.getByLabel('Type of change').selectOption('Changed');
  await expect(panel.getByRole('status')).toHaveText('1 to 15 of 16');
  await panel.getByLabel('Lesson time').selectOption('07:30 to 08:00');
  await expect(grid.locator('tbody tr')).toHaveCount(1);
  await expect(grid).toContainText('P1 · Art · 4A · Studio');
  await panel.getByLabel('Find an affected teacher').fill('Bo');
  await expect(panel.getByRole('status')).toHaveText('No matching changes');
  await panel.getByLabel('Lesson time').selectOption('');
  await panel.getByLabel('Type of change').selectOption('Added');
  await panel.getByLabel('Find an affected teacher').fill('ＢＯ');
  await expect(grid).toContainText('P0 · Art · 4A · Hall');
  await expect(grid).not.toContainText('Ada');
  await panel.getByLabel('Compare plan with').selectOption('roster');
  await expect(grid.locator('tbody tr')).toHaveCount(1);
  await expect(grid).toContainText('Roster room');
  await expect(panel).not.toContainText('alias_');
});

test('An editor sees only day start, and unverified links never show a zero count',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const panel=await open(page,false,false);
  await expect(panel.getByLabel('Compare plan with').locator('option')).toHaveCount(1);
  await expect(panel).toContainText('Teacher links could not be verified');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('table',{name:'Changes to Roster'})).toHaveCount(0);
  await expect(page.getByRole('table',{name:'Card changes since day start'})).toBeVisible();
});

test('A phone editor can filter the day comparison without exposing the operational roster',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const panel=await open(page,false);
  await panel.getByLabel('Find an affected teacher').fill('Bo');
  const table=panel.getByRole('table');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('Added');
  await expect(table).not.toContainText('Ada');
  await expect(panel.getByLabel('Compare plan with').locator('option')).toHaveCount(1);
  await expect(page.getByRole('table',{name:'Changes to Roster'})).toHaveCount(0);
  const width=await panel.evaluate(node=>({visible:node.clientWidth,content:node.scrollWidth}));
  expect(width.content).toBeLessThanOrEqual(width.visible+1);
});

test('Refresh plan catches a school clock change even with an unchanged roster revision',async({page})=>{
  await open(page);
  await page.evaluate(()=>window.changeBell());
  await page.getByRole('button',{name:'Refresh plan'}).click();
  await expect(page.getByText(/School times changed/)).toBeVisible();
  await expect(page.getByText('Teacher and time changes',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Start editing'})).toHaveCount(0);
});

test('A stale school clock cannot produce a comparison with either school timetable',async({page})=>{
  const panel=await open(page,true,true,0);
  await expect(panel).toContainText('Refresh Roster');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await panel.getByLabel('Compare plan with').selectOption('roster');
  await expect(panel).toContainText('Refresh Roster');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('table',{name:'Card changes since day start'})).toBeVisible();
});
