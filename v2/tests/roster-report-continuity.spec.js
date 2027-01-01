import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const date='2099-01-05';
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
async function open(page,tab='Mine') {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://reports.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-absence.css"><main></main>'});
    if (!/^\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://reports.test/');
  await page.evaluate(async({date,tab,starts})=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const {reporter}=await import('./roster-reports.js');
    const {reportSizeWarning}=await import('./roster-report-size.js');
    const email='teacher@gsps.edu.sg';
    const row={id:'new',date,email,periods:[2,3],by:email,at:'2099-01-04T09:00Z',
      editedBy:'duty@gsps.edu.sg',editedAt:'2099-01-04T14:00Z',typeId:'old',typeLabel:'Former reason',
      plan:[{period:2,lessonId:'math',text:'Private direction',staffId:'peer'},{period:3,lessonId:'science',text:'Read'}]};
    window.writes=[];
    window.lookups=[];
    const ctx={user:{email,role:'admin'},revision:3,status(){},periodStarts:starts,absenceContacts:[{email,id:'one'}],
      exchange:tab==='Mine'?{[date]:{proposals:[{reportId:row.id,period:2,outcome:'pending'}]}}:{},
      data:{absenceCalendar:[{id:'old',email,date:'2020-01-02',periods:[4]},row],
        days:{[date]:{date,staff:[{id:'one',name:'Teacher'}],absences:[{staff:'one',periods:'2'}]}},
        absenceTypes:[{id:'old',label:'Former reason',active:false},{id:'short',label:'Short',allowedPeriods:[3]}]},
      async reportReceipts(ref) {
        window.lookups.push(ref);
        return {recent:[],matched:window.lookups.length===1?4:5,changed:window.lookups.length===1};
      }};
    const send=reporter(ctx,async(action,request)=>{
      window.writes.push(request);
      if (window.oversize) throw Object.assign(Error(reportSizeWarning(request.absenceEntry)),{status:413});
      if (window.fail) throw Object.assign(Error('Wait'),{status:429});
      return {applied:4,revision:4,rows:ctx.data.absenceCalendar};
    });
    ctx.save=({absenceEntry})=>send(absenceEntry);
    window.uncertain=async()=>{
      window.fail=true;
      for (const alias of ['one','two']) {
        try { await send({alias,date,periods:[3],generalNote:'Private'}); } catch {}
      }
      window.fail=false;
    };
    const render=()=>absenceCalendar(ctx,{tools:document.querySelector('main')},date,render,tab);
    render();
  },{date,tab,starts:defaultPeriodStarts});
}

test('past rows are view only and skipped by select all while current rows preserve the original attribution',async({page})=>{
  await open(page);
  const old=page.locator('.ops-past');
  await expect(old.getByRole('checkbox')).toBeDisabled();
  await expect(old.getByRole('button')).toHaveCount(1);
  await click(old,'View');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Reported by · Not recorded');
  await expect(dialog).not.toContainText('Invalid Date');
  await click(dialog,'Close');
  await click(page,'Select all matching entries');
  await expect(page.getByText('1 selected',{exact:true})).toBeVisible();
  await click(page,'Delete selected');
  await expect(dialog).toContainText('2099-01-05');
  await expect(dialog).not.toContainText('2020-01-02');
  await click(dialog,'Cancel');
  const recent=page.locator('tbody tr:not(.ops-past)');
  await recent.locator('summary').click();
  await click(recent,'View');
  await expect(dialog).toContainText('Reported by · teacher@gsps.edu.sg');
  await expect(dialog).toContainText('Last edited by · duty@gsps.edu.sg');
});

for (const change of ['relief','reason','periods']) test('review affected plans before changing saved '+change,async({page})=>{
  await open(page);
  await page.locator('summary').click();
  await click(page,'Edit');
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByLabel('Absence type')).toHaveValue('old');
  await expect(dialog.getByLabel('Is relief required?')).toHaveValue('Yes');
  if (change==='relief') await dialog.getByLabel('Is relief required?').selectOption('No');
  if (change==='reason') await dialog.getByLabel('Absence type').selectOption('short');
  if (change==='periods') await dialog.locator('[data-period="2"]').click();
  const prompts=[];
  page.on('dialog',async d=>{
    prompts.push(d.message());
    if (prompts.length===1) await d.dismiss(); else await d.accept();
  });
  await click(dialog,'Save absence');
  expect(prompts[0]).toContain('P2 · Remove lesson instructions and colleague proposal');
  expect(prompts[0]).toContain('Already on the timetable · P2');
  expect(prompts[0]).toContain('P2 · The pending cover request will expire.');
  expect(prompts[0]).not.toContain('Private direction');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await click(dialog,'Save absence');
  await expect(dialog).toHaveCount(0);
  const [request]=await page.evaluate(()=>window.writes);
  expect(request.absenceEntry.periods).toEqual(change==='relief'?[2,3]:[3]);
  expect(request.absenceEntry.reliefRequired).toBe(change==='relief'?false:undefined);
  expect(request.absenceEntry.typeId).toBe(change==='reason'?'short':undefined);
  await expect(page.locator('.ops-freshness')).toContainText('Saved · receipt 4');
});

for(const tab of ['Mine','School']) test('recover every pending reference at click time without replay in '+tab,async({page})=>{
  await open(page,tab);
  await page.evaluate(()=>window.uncertain());
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toMatch(/Private|teacher|@gsps/);
  await click(page,'My save receipts');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('receipt 4');
  await expect(dialog).toContainText('since changed');
  await expect(dialog).toContainText('receipt 5');
  const {ids,lookups,pending}=await page.evaluate(()=>({ids:window.writes.map(w=>w.requestId),lookups:window.lookups,
    pending:sessionStorage.getItem('gsis.roster.unconfirmed')}));
  expect(ids).toHaveLength(2);
  expect(lookups).toEqual(ids);
  expect(pending).toBeNull();
});

test('a server size refusal keeps the filled fields editable without an uncertain receipt',async({page})=>{
  await open(page,'Report');
  await page.evaluate(()=>{window.oversize=true;});
  const form=page.locator('[data-absence-form]');
  await form.getByLabel(/School alias/).fill('example');
  await form.getByLabel('Reason',{exact:true}).selectOption('short');
  await form.locator('[data-period="3"]').click();
  await click(form,"I'm not available during the above selected periods");
  const note=page.getByLabel('General note for this absence');
  await note.fill('Private note to retain');
  await click(page,'Submit absence');
  await expect(form.getByRole('alert')).toContainText('Nothing was saved for any teacher or date.');
  await expect(form.getByRole('alert')).toContainText('select fewer teachers or dates');
  await expect(note).toBeEditable();
  await expect(note).toHaveValue('Private note to retain');
  await expect(form.getByLabel(/School alias/)).toHaveValue('example');
  await expect(form.locator('[data-period="3"]')).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(()=>sessionStorage.getItem('gsis.roster.unconfirmed'))).toBeNull();
  await page.evaluate(()=>{window.oversize=false;});
  await note.fill('Short');
  await click(page,'Submit absence');
  await expect(page.locator('.ops-freshness')).toContainText('Saved · receipt 4');
  const writes=await page.evaluate(()=>window.writes);
  expect(writes).toHaveLength(2);
  expect(writes[1].requestId).not.toBe(writes[0].requestId);
  expect(writes[1].absenceEntry.generalNote).toBe('Short');
});
