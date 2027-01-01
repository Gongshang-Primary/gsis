import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function week(page, role, readOnly = false) {
  await page.setViewportSize({width:360,height:740});
  await page.route('**/*', route => {
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test') return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-timetable.css"><main></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ({role,readOnly})=>{
    const {timetable} = await import('./roster-timetable.js');
    const {panel} = await import('./suite-calendar-ui.js');
    const make = (date,subject) => ({
      date,staff:[{id:date,name:'Casey'}],
      lessons:[{periods:'11-12',teachers:[date],subject,className:'4A · G1',venue:'Hall'}],
    });
    const day=make('2027-01-05','Tuesday class');
    const user={role,email:'teacher@gsps.edu.sg'};
    window.reads=[];
    const ctx={user,periodStarts:{11:'12:40',12:'13:10'},data:{
      onDuty:{[day.date]:[user.email]}, days:{
        '2027-01-04':make('2027-01-04','Private draft'),
        '2027-01-11':make('2027-01-11','Next week'),
      }},
      async readTimetable(date) {
        window.reads.push(date);
        if(date==='2027-01-04') return {day:make(date,'Published lesson')};
        if(date==='2027-01-06') return {day:make('2027-01-11','Wrong date')};
        if(date==='2027-01-07') throw Error('Unavailable');
        return {day:null};
      },
    };
    if (role==='pattern') {
      day.staplerDate=day.date;
      ctx.teacherPattern=async () => ({active:true,week:'even',days:[
        {...make(day.date,'Original lesson'),week:'even'},
        {...make('2027-01-12','Odd lesson'),week:'odd'},
      ]});
    }
    timetable({ui:panel(document.querySelector('main'),user.email),day,ctx,readOnly});
  },{role,readOnly});
  await page.getByLabel('Teacher',{exact:true}).fill('Casey');
  if (role==='pattern') return;
  const toggle=page.getByRole('button',{name:'Weekly timetable'});
  await toggle.click();
  const table=page.getByRole('table',{name:'Teacher: Casey',exact:true});
  await expect(table).toBeVisible();
  return {table,toggle};
}

for (const readOnly of [true,false]) {
  test('Teacher week respects publication boundaries for '+(readOnly?'staff':'duty officers'),async ({page})=>{
    const {table,toggle}=await week(page,'user',readOnly);
    await expect(table.locator('tbody tr')).toHaveCount(2);
    await expect(table).toContainText('Published lesson');
    await expect(table).not.toContainText(/Private draft|Wrong date|Next week/);
    await expect(table.locator('tbody tr').last().locator('td').nth(11).locator('div > *'))
      .toHaveText(['Tuesday class','4A','Hall','G1']);
    await expect(table.locator('thead tr').first().locator('th').nth(12).locator('span'))
      .toHaveText(['12:40','13:10']);
    await expect(table.locator('thead tr').last().locator('th').last()).toHaveText('P16');
    expect(await page.evaluate(()=>window.reads)).toEqual(['2027-01-04','2027-01-06','2027-01-07','2027-01-08']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
    await toggle.click();
    await expect(table).toHaveCount(0);
    await expect(page.locator('.timetable-grid')).toBeVisible();
  });
}

test('An administrator sees the authorised working week, without assumed parity',async ({page})=>{
  const {table}=await week(page,'admin');
  await expect(table).toContainText('Private draft');
  await expect(table).not.toContainText('Next week');
  expect(await page.evaluate(()=>window.reads)).toEqual([]);
});

test('Teacher sees the applied day above the original and both weeks automatically',async ({page})=>{
  await week(page,'pattern');
  const tables=page.locator('.roster-weekly table');
  await expect(tables).toHaveCount(3);
  const comparison=tables.first().locator('tbody tr');
  await expect(comparison).toHaveCount(2);
  await expect(comparison.first()).toContainText('Tuesday class');
  await expect(comparison.last()).toContainText('Original lesson');
  await expect(tables.nth(1)).toContainText('Odd lesson');
  await expect(tables.nth(2)).toContainText('Original lesson');
  await expect(tables.nth(2)).not.toContainText('Tuesday class');
  for (const i of [1,2]) await expect(tables.nth(i).locator('tbody tr')).toHaveCount(5);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});
