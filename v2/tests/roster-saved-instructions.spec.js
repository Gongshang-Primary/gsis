import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const date='2099-01-05';
async function open(page,mode='normal') {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='https://roster.test') return route.abort();
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-absence.css"><main></main>'});
    if(!/^\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({date,mode,starts})=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const {reporter}=await import('./roster-reports.js');
    const email='teacher@gsps.edu.sg';
    const row={id:'report',date,email,periods:[2,3],by:email,at:'2099-01-04T10:00:00Z',generalNote:'Private note',
      plan:[2,3].map(period=>({period,lessonId:'math',text:'Read chapter one',lessonDetails:['Math','2A','Hall',''],
        staffId:'peer',combine:period===2,...(period===2?{combineDetails:['art','Art','3B','','']}:{})}))};
    const preview={staffId:'teacher',name:'Teacher',lessons:[2,3].map(period=>({
      id:'math',period,subject:'Math',className:'2A',venue:'Hall'})),colleagues:[{id:'peer',name:'Peer',combine:[2],
        available:[3],lessons:[{id:'art',period:2,subject:'Art',className:mode==='changed'?'4A':'3B'}]}]};
    window.writes=[];
    const ctx={user:{email,role:'user'},periodStarts:starts,revision:5,data:{absenceCalendar:[row]},
      status(){},arrangementPreview:async input=>{
        window.preview=input;
        return mode==='confirmed'?{lessons:[],colleagues:[],message:'Use Lesson cover for confirmed relief.'}:preview;
      }};
    const report=reporter(ctx,async(action,input)=>{
      if(action!=='report') throw Error('Wrong endpoint.');
      window.writes.push(structuredClone(input));
      if(mode==='lost' && window.writes.length===1) throw Object.assign(Error('Response lost'),{status:503});
      return {rows:[row],applied:6,revision:6};
    });
    ctx.save=async data=>report(data.absenceEntry);
    window.stale=()=>{ctx.data.absenceCalendar=[{...row,generalNote:'Changed elsewhere'}];};
    const ui={tools:document.querySelector('main')};
    const render=()=>absenceCalendar(ctx,ui,date,render,'Mine');
    render();
  },{date,mode,starts:defaultPeriodStarts});
  await page.locator('summary[aria-label^="Actions for"]').click();
  await page.getByRole('button',{name:'Edit relief instructions'}).click();
  return page.getByRole('dialog',{name:'Edit relief instructions'});
}

test('edit grouped teaching text and withdraw one proposal with a single receipt after a lost response',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const dialog=await open(page,'lost');
  const text=dialog.getByLabel('Instructions for P2 to P3');
  await expect(text).toHaveValue('Read chapter one');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await text.fill('Read chapter two');
  const note=dialog.getByLabel('General note for this absence');
  await expect(note).toHaveValue('Private note');
  await note.fill('');
  await dialog.getByLabel(/Withdraw P2/).check();
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Save unconfirmed');
  await expect(dialog.getByRole('button',{name:'Retry same instructions'})).toBeVisible();
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toMatch(/chapter|Private|teacher@/);
  await dialog.getByRole('button',{name:'Retry same instructions'}).click();
  await expect(dialog).toHaveCount(0);
  const [first,retry]=await page.evaluate(()=>window.writes);
  expect(first).toEqual(retry);
  expect(first.before.generalNote).toBe('Private note');
  expect(first.absenceEntry).toEqual({id:'report',instructions:{staffId:'teacher',generalNote:'',withdraw:[2],
    lessons:[2,3].map(period=>({period,lessonId:'math',lessonDetails:['Math','2A','Hall',''],text:'Read chapter two'}))}});
});

test('a changed colleague class needs explicit withdrawal and a stale report cannot be submitted',async({page})=>{
  const dialog=await open(page,'changed');
  await expect(dialog).toContainText('changed or is unavailable');
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Withdraw');
  await dialog.getByLabel(/Withdraw P2/).check();
  await page.evaluate(()=>window.stale());
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('confirmed periods point to Lesson cover without opening the report editor',async({page})=>{
  const dialog=await open(page,'confirmed');
  await expect(dialog.getByRole('link',{name:'Lesson cover'})).toHaveAttribute('href','?date='+date+'#Lesson%20cover');
  await expect(dialog.getByRole('button',{name:'Save instructions'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});
