import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const date='2099-01-05', email='teacher@gsps.edu.sg';
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
const pick=(page,p)=>page.locator('[data-period="'+p+'"]').click();
const review=page=>click(page,"I'm not available during the above selected periods");
const preview=page=>page.getByRole('dialog',{name:'Review absence merge'});
const calls=page=>page.evaluate(()=>window.calls);

async function open(page,mode='normal') {
  await page.route('**/*',route=>{
    const {pathname}=new URL(route.request().url());
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-operations.css">
      <link rel="stylesheet" href="/roster-absence.css"><main></main>`});
    if (!/^\/[\w.-]+\.(css|js)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ({date,email,mode,starts})=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const {reporter}=await import('./roster-reports.js');
    const old={id:'old',email,date,generalNote:'private saved note',
      ...(mode==='clock'?{start:'08:00',end:'09:00'}:{
        periods:[2,6],periodTimes:{2:'07:45 to 08:15'},
        plan:[{period:2,lessonId:'math',lessonDetails:['Math','3A','Hall',''],text:'private saved instruction'}]})};
    window.calls=[];
    const ctx=window.ctx={user:{email,role:'user'},data:{absenceCalendar:[old]},revision:7,
      periodStarts:mode==='clock'?undefined:starts,status(){},
      arrangementPreview:async ({periods})=>({
        staffId:'teacher',
        lessons:periods.filter(p=>p===2 || p===3).map(period=>({period,subject:period===2?'Math':'Form',
          id:period===2?'math':'form',className:'3A',venue:'Hall'})),
        colleagues:[{id:'tim',name:'Tim',available:[3],combine:[],lessons:[]}],
      })};
    if (mode==='duty') {
      ctx.user.email='officer@gsps.edu.sg';
      ctx.data.onDuty={[date]:[ctx.user.email]};
    }
    const report=reporter(ctx,async (operation,request)=>{
      window.calls.push({operation,request});
      if (mode==='uncertain' && window.calls.length===1) throw Object.assign(Error('No receipt'),{status:503});
      const {periods,start,end}=request.absenceEntry;
      return {revision:8,applied:8,rows:[{...old,...(periods?{periods}:{start,end})}]};
    });
    ctx.save=({absenceEntry})=>report(absenceEntry);
    const ui={tools:document.querySelector('main')};
    const select=(day,draft)=>absenceCalendar(ctx,ui,day,select,'Report',day,draft);
    select(date);
  },{date,email,mode,starts:defaultPeriodStarts});
}

async function beginDraft(page) {
  await pick(page,3);
  await review(page);
  await page.getByLabel('Instructions for P3').fill('private draft instruction');
  await page.getByLabel('General note for this absence').fill('private draft note');
  await click(page,'Own arrangements');
  await click(page,'P3 · Form · 3A · Hall');
  await click(page,'Cover by Tim · P3');
  await click(page,'Keep arrangements');
}

async function extend(page) {
  await pick(page,2);
  await review(page);
  await click(page,'Merge into existing');
  await expect(preview(page)).toBeVisible();
}

test('merge shows the exact union, separates drafts, and can return to the intact review on a phone',async ({page})=>{
  await page.setViewportSize({width:360,height:760});
  await open(page);
  await beginDraft(page);
  await extend(page);
  const dialog=preview(page);
  for (const line of [email,date,'Existing · P2, P6','Requested · P2, P3','After merge · P2, P3, P6',
    'Adds only P3','Saved details kept','P2 · instructions','Drafts that will be discarded',
    'P3 · instructions and cover proposal','Bell times changed for P2']) await expect(dialog).toContainText(line);
  await expect(dialog).not.toContainText(/private|Tim\b/);
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await click(dialog,'Save merged absence');
  await expect(dialog).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await click(dialog,'Cancel');
  page.once('dialog',prompt=>prompt.dismiss());
  await click(page,'Keep existing');
  await click(page,'Edit new report');
  await pick(page,2);
  await review(page);
  await expect(page.getByLabel('Instructions for P3')).toHaveValue('private draft instruction');
  await expect(page.getByLabel('General note for this absence')).toHaveValue('private draft note');
  await expect(page.locator('.review-summary')).toContainText('Tim');
  expect(await calls(page)).toEqual([]);
});

test('explicit merge retries only its calendar receipt and opens eligible editors with saved details',async ({page})=>{
  await open(page,'uncertain');
  await beginDraft(page);
  await extend(page);
  const dialog=preview(page);
  await dialog.getByRole('checkbox').check();
  await click(dialog,'Save merged absence');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Save unconfirmed');
  const [first]=await calls(page);
  expect(first.operation).toBe('report');
  expect(first.request.absenceEntry).toEqual({id:'old',date,alias:email,periods:[2,3,6]});
  expect(JSON.stringify(first)).not.toMatch(/private draft|tim\b/);
  await click(page,'Retry same report');
  expect(await calls(page)).toEqual([first,first]);
  const next=page.getByRole('region',{name:'Review merged absence'});
  await expect(next.getByRole('heading')).toBeFocused();
  await expect(next).toContainText('P2, P3, P6');
  await expect(next.getByRole('button',{name:'Edit own arrangements'})).toBeVisible();
  await expect(next.getByRole('button',{name:'Edit general note'})).toBeVisible();
  await click(next,'Edit relief instructions');
  const edit=page.getByRole('dialog',{name:'Edit relief instructions'});
  await expect(edit.getByLabel('General note for this absence')).toHaveValue('private saved note');
  await expect(edit.getByLabel('Instructions for P2')).toHaveValue('private saved instruction');
  await expect(edit.getByLabel('Instructions for P3')).toHaveValue('');
  await click(edit,'Cancel');
  expect(await calls(page)).toHaveLength(2);
});

for (const change of ['actor','duty','new overlap','saved note','timetable','revision']) {
  test('merge refuses changed '+change+' before saving',async ({page})=>{
    await open(page,change);
    if (change==='duty') await page.getByLabel('School alias or @gsps.edu.sg email').fill(email);
    await pick(page,3);
    await extend(page);
    await page.evaluate(change=>{
      const {ctx}=window, rows=ctx.data.absenceCalendar;
      if (change==='duty') ctx.data.onDuty={};
      if (change==='actor') ctx.user.email='other@gsps.edu.sg';
      if (change==='new overlap') rows.push({...rows[0],id:'other',periods:[3]});
      if (change==='saved note') rows[0].generalNote='concurrent edit';
      if (change==='timetable') ctx.periodStarts[3]='09:04';
      if (change==='revision') ctx.revision++;
    },change);
    await click(preview(page),'Save merged absence');
    await expect(preview(page).getByRole('alert')).toContainText('Refresh before merging');
    expect(await calls(page)).toEqual([]);
  });
}

test('clock extension shows the exact bounds and requires an explicit save',async ({page})=>{
  await open(page,'clock');
  await page.getByLabel('Absent for',{exact:true}).selectOption('Time range');
  await page.getByLabel('Start time').fill('08:30');
  await page.getByLabel('End time').fill('09:20');
  await review(page);
  await click(page,'Merge into existing');
  const dialog=preview(page);
  await expect(dialog).toContainText('Existing · 08:00 to 09:00');
  await expect(dialog).toContainText('Requested · 08:30 to 09:20');
  await expect(dialog).toContainText('After merge · 08:00 to 09:20');
  expect(await calls(page)).toEqual([]);
  await click(dialog,'Save merged absence');
  expect((await calls(page))[0].request.absenceEntry).toEqual({id:'old',date,alias:email,start:'08:00',end:'09:20'});
});
