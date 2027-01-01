import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const first='2099-01-05', second='2099-01-06';
const origin='https://roster.test';
const opener=origin+'/v2/roster/?date='+first;
const admin={email:'admin@gsps.edu.sg',role:'admin'};

// Real page, API handlers and SQLite. No external resources or messages.
async function harness(page,{dropPublication=false,dropCheck=false,shared=false,batch=false}={}) {
  const db=new DatabaseSync(':memory:');
  const sql={exec(q,...params){
    const rows=db.prepare(q).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','teacher',
    JSON.stringify({directoryName:'Example',email:'teacher@gsps.edu.sg'}));
  const day=emptyDay(first);
  day.staff=[{id:'teacher',name:'Example',group:'EO',quota:'5',available:'0-16'}];
  day.lessons=[{id:'one',teachers:['teacher'],periods:'2-3',subject:'Math',className:'2A'}];
  if (shared || batch) {
    day.policy.sharedCoverSubjects=['Math'];
    day.staff.push({...day.staff[0],id:'second',name:'Example Two'});
    day.lessons[0].venue='Hall';
    day.lessons.push({...day.lessons[0],id:'two',className:'2B',teachers:['second']});
    if (batch) {
      day.staff.push({...day.staff[0],id:'free',name:'Free Example'},
        {...day.staff[0],id:'spare',name:'Spare Example'});
      for (const p of day.staff.slice(1)) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
        JSON.stringify({directoryName:p.name,email:p.id+'@gsps.edu.sg'}));
    } else day.absences=day.staff.map(p=>({id:p.id,staff:p.id,periods:'2-3'}));
  }
  const days={[first]:day,[second]:{...day,date:second}};
  const absenceCalendar=batch ? [] : [first,second].map(date=>({id:crypto.randomUUID(),date,periods:[2,3],
    email:'teacher@gsps.edu.sg',by:admin.email,at:'2098-01-01T00:00:00.000Z'}));
  writeRoster(sql,{days,absenceCalendar,runs:[],published:{},onDuty:{},archive:[],visibility:{}});
  const traffic=[],errors=[];
  const firstReport=batch ? Promise.withResolvers() : null;
  await page.addInitScript(()=>{ delete window.WebSocket; });
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const {pathname,origin:host}=new URL(route.request().url());
    if (host!==origin) return route.abort();
    if (pathname==='/v2/api/session') return route.fulfill({json:{...admin,enabled:true}});
    if (pathname.startsWith('/v2/roster/api/')) {
      const action=pathname.split('/').at(-1);
      if(action==='whatsapp') return route.fulfill({json:{pending:[]}});
      const body=route.request().postDataJSON();
      traffic.push({action,body});
      if (dropCheck && action==='state' && traffic.some(r=>r.action==='save')) {
        dropCheck=false;
        return route.abort();
      }
      db.exec('BEGIN');
      try {
        const result=suite.run('roster',action,admin,body);
        db.exec('COMMIT');
        if (dropPublication && action==='save' && body.data?.archive?.length) return route.abort();
        if (firstReport && action==='report') await firstReport.promise;
        return route.fulfill({json:result});
      } catch(e) {
        db.exec('ROLLBACK');
        errors.push(e.message);
        return route.fulfill({status:e.status||400,json:{error:e.message}});
      }
    }
    const name=pathname.split('/').at(-1)||'roster.html';
    if(!/^[a-z0-9.-]+$/.test(name)) return route.abort();
    const body=await readFile(new URL('../public/'+name,import.meta.url));
    return route.fulfill({body,contentType:name.endsWith('.html')?'text/html':
      name.endsWith('.css')?'text/css':name.endsWith('.js')?'text/javascript':'image/png'});
  });
  return {traffic,errors,read:()=>readRoster(sql),releaseReport:firstReport?.resolve,
    close(){firstReport?.resolve();db.close();}};
}

test('Dated Absences deep link confirms from one date, then loads the full editor before a date range',async({page})=>{
  const f=await harness(page);
  try {
    await page.goto(opener+'#absencesByDate');
    await expect(page.getByRole('heading',{name:'Manage school-wide absences'})).toBeVisible();
    await page.getByRole('button',{name:'Actions for '+first+' teacher@gsps.edu.sg'}).or(page.locator('summary')).first().click();
    await page.getByRole('button',{name:'Review timetable relief'}).click();
    await page.getByRole('button',{name:'Confirm relief periods'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(f.read().days[first].absences).toHaveLength(1);
    expect(f.read().days[second].absences).toHaveLength(0);
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','save']);
    expect(f.traffic[2].body).toMatchObject({expectedRole:'admin',reviewDate:first,confirmationPatch:true});
    await page.getByLabel('End date',{exact:true}).fill(second);
    await page.getByRole('button',{name:'Apply dates'}).click();
    await expect(page.locator('tbody tr')).toHaveCount(2);
    expect(f.traffic.at(-1).action).toBe('state');
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('SMC lineup can save an isolated period before opening the full relief editor',async({page})=>{
  await page.setViewportSize({width:320,height:640});
  const f=await harness(page);
  try {
    await page.goto(opener+'#smcDuty');
    await page.getByRole('button',{name:'Add duty period'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel(/School email addresses/).fill('officer@gsps.edu.sg');
    await dialog.getByRole('button',{name:'Save changes'}).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('tbody')).toContainText('officer@gsps.edu.sg');
    await page.getByRole('button',{name:'Duty change history'}).click();
    await expect(page.getByRole('dialog')).toContainText('Added SMC duty period');
    await expect(page.getByRole('dialog')).toContainText('Revision 1');
    await page.getByRole('dialog').getByText('1 changed date').click();
    await expect(page.getByRole('dialog')).toContainText('Before · No officers');
    await expect(page.getByRole('dialog')).toContainText('After · officer@gsps.edu.sg');
    await expect(page.getByRole('dialog')).toContainText(first);
    expect(await page.getByRole('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);
    await page.getByRole('dialog').getByRole('button',{name:'Close'}).click();
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','save']);
    expect(Object.keys(f.traffic[2].body.data)).toEqual(['dutyPeriod']);
    expect(f.read().days[second].lessons).toHaveLength(1);
    await page.goto(opener+'#Absences');
    await expect(page.getByRole('heading',{name:'Manage school-wide absences'})).toBeVisible();
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','save']);
    await page.goto(opener+'#assignRelief');
    await expect(page.getByRole('button',{name:'Publish',exact:true})).toBeVisible();
    expect(f.traffic.at(-1).action).toBe('state');
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('A late single date response cannot replace an editor opened while the date was loading',async({page})=>{
  const f=await harness(page);
  const pending=Promise.withResolvers();
  const released=Promise.withResolvers();
  try {
    await page.goto(opener+'#Absences');
    await expect(page.getByRole('heading',{name:'Manage school-wide absences'})).toBeVisible();
    await page.route('**/v2/roster/api/review',async route=>{
      pending.resolve();
      await released.promise;
      return route.fallback();
    });
    const start=page.getByLabel('Start date',{exact:true});
    await start.fill(second);
    await start.blur();
    await page.getByLabel('End date',{exact:true}).fill(second);
    await page.getByRole('button',{name:'Apply dates'}).click();
    await pending.promise;
    await page.goto(opener+'#assignRelief');
    const publish=page.getByRole('button',{name:'Publish',exact:true});
    await expect(publish).toBeVisible();
    const late=page.waitForResponse(response=>response.url().endsWith('/api/review'));
    released.resolve();
    await (await late).finished();
    await expect(publish).toBeVisible();
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','state','review']);
    expect(f.traffic.at(-1).body.reviewDate).toBe(second);
    expect(f.errors).toEqual([]);
  } finally { released.resolve(); f.close(); }
});

for (const dropCheck of [true,false]) for (const shared of [true,false])
test('Interrupted '+(shared?'shared ':'')+'quiet publication never publishes twice when the first check '+(dropCheck?'fails':'succeeds'),async({page})=>{
  const f=await harness(page,{dropPublication:true,dropCheck,shared});
  try {
    await page.goto(opener+'#assignRelief');
    await page.getByRole('button',{name:'Publish',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('combobox').selectOption('quiet');
    await dialog.getByRole('button',{name:'Review publication'}).click();
    await dialog.getByRole('button',{name:'Publish quietly'}).click();
    if (dropCheck) await dialog.getByRole('button',{name:'Check saved publication'}).click();
    await expect(page.getByText(/Publication verified against the saved record/).first()).toBeVisible();
    expect(f.traffic.map(x=>x.action)).toEqual(['state','save','state',...(dropCheck?['state']:[])]);
    expect(f.read().archive).toHaveLength(1);
    expect(f.read().archive[0].noticeMode).toBe('quiet');
    if (shared) expect(f.read().archive[0].sharedAbsences['one_2:shared']).toEqual(['second','teacher']);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('a second publication review distinguishes the original receipt from an unsent release',async({page})=>{
  const f=await harness(page,{dropPublication:true,dropCheck:true});
  try {
    await page.goto(opener+'#assignRelief');
    const dialog=page.getByRole('dialog');
    for (let i=0;i<2;i++) {
      await page.getByRole('button',{name:'Publish',exact:true}).click();
      await dialog.getByRole('combobox').selectOption('quiet');
      await dialog.getByRole('button',{name:'Review publication'}).click();
      await dialog.getByRole('button',{name:'Publish quietly'}).click();
      if (!i) {
        await expect(dialog.getByRole('button',{name:'Check saved publication'})).toBeVisible();
        await dialog.getByRole('button',{name:'Cancel'}).click();
      }
    }
    await expect(page.getByText(/This new release was not submitted/).first()).toBeVisible();
    expect(f.traffic.map(x=>x.action)).toEqual(['state','save','state','state']);
    expect(f.read().archive).toHaveLength(1);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('dated review saves just the private note and opens Assign Relief for the reviewed date without publishing',async({page})=>{
  const f=await harness(page);
  try {
    await page.goto(opener+'#absencesByDate');
    const button=(name)=>page.getByRole('button',{name,exact:true});
    const menu=page.locator('summary[aria-label^="Actions for"]');
    await menu.click();
    await button('Edit general note').click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('General note for this absence').fill('Private duty information');
    await button('Save general note').click();
    await expect(dialog).toHaveCount(0);
    const reports=f.read().absenceCalendar;
    expect(reports.find(r=>r.date===first).generalNote).toBe('Private duty information');
    expect(reports.find(r=>r.date===second).generalNote).toBeUndefined();
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','report']);
    await menu.click();
    await button('Review timetable relief').click();
    await expect(dialog).toContainText('Private duty information');
    await button('Confirm relief periods').click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('tab',{name:'Relief Assignments'}).click();
    await expect(page.locator('.roster-summary')).toContainText('2 unassigned');
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await expect(page.locator('tbody')).not.toContainText('Private duty information');
    await page.getByRole('link',{name:'Assign Relief',exact:true}).click();
    await expect(button('Publish')).toBeVisible();
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','report','save','state']);
    expect(f.read().published).toEqual({});
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});

test('My absences keeps Select on one line and scrolls the table within the phone',async({page})=>{
  const f=await harness(page);
  try {
    await page.setViewportSize({width:320,height:740});
    await page.goto(opener+'#myAbsences');
    const select=page.getByRole('columnheader',{name:'Select',exact:true}).first();
    await expect(select).toBeVisible();
    const sizes=await select.evaluate(el=>{
      const text=document.createRange();
      text.selectNodeContents(el);
      return {lines:text.getClientRects().length,width:document.documentElement.scrollWidth};
    });
    expect(sizes.lines).toBe(1);
    expect(sizes.width).toBeLessThanOrEqual(320);
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});

test('two teachers can review a shared class with separate instructions and a single proposal per period',async({page})=>{
  const f=await harness(page,{batch:true});
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    for (const name of ['teacher','second']) {
      await alias.fill(name);
      await alias.press('Enter');
      await expect(alias).toHaveValue('');
    }
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await click("I'm not available during the above selected periods");
    const text=page.getByLabel('Instructions for P2 to P3');
    await text.fill('Instructions from first');
    await expect(page.getByText(/Shared lessons need cover only/)).toBeVisible();
    await click('Own arrangements');
    await click('P2 · Math · 2A + 2B · Hall');
    await click('Cover by Free Example · P2');
    await click('Keep arrangements');
    await page.getByLabel('Absent teacher',{exact:true}).selectOption('second@gsps.edu.sg');
    await expect(text).toHaveValue('');
    await text.fill('Instructions from second');
    await expect(page.getByText(/already proposed for P2/)).toBeVisible();
    await click('Own arrangements');
    await click('P2 · Math · 2A + 2B · Hall');
    await expect(page.getByRole('button',{name:/Cover by .* · P2/})).toHaveCount(0);
    await click('P3 · Math · 2A + 2B · Hall');
    await click('Cover by Free Example · P3');
    await click('Keep arrangements');
    expect(f.read().absenceCalendar).toHaveLength(0);
    await click('Submit absence');
    await expect.poll(()=>f.read().absenceCalendar.length).toBe(2);
    // The Worker can have committed both rows while the browser is still
    // protecting this form. Check the guard and wait for the actual receipt.
    await expect(page.locator('[data-absence-form]')).toHaveJSProperty('inert',true);
    f.releaseReport();
    await expect(page.locator('#status')).toContainText('Absence saved · '+first);
    await expect(page.getByText(/^Saved · receipt \d+$/)).toBeVisible();
    const [a,b]=f.read().absenceCalendar;
    expect(a.plan.map(p=>p.text)).toEqual(['Instructions from first','Instructions from first']);
    expect(b.plan.map(p=>p.text)).toEqual(['Instructions from second','Instructions from second']);
    expect(a.plan.map(p=>p.staffId)).toEqual(['free',undefined]);
    expect(b.plan.map(p=>p.staffId)).toEqual([undefined,'free']);
    expect(f.read().days[first].absences).toEqual([]);
    expect(f.read().days[first].assignments).toEqual([]);
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(1);
    expect(f.traffic.filter(r=>r.action==='arrangements').every(r=>r.body.batch?.length===2)).toBe(true);
    await page.goto(opener+'#absencesByDate');
    await page.locator('summary[aria-label="Actions for '+first+' teacher@gsps.edu.sg"]').click();
    await click('Edit own arrangements');
    const matrix=page.getByRole('dialog',{name:'Arrange relief with colleagues'});
    await expect(matrix).toContainText('P3 already has a proposal');
    await expect(matrix.getByRole('button',{name:/^P3 ·/})).toHaveCount(0);
    await click('P2 · Math · 2A + 2B · Hall');
    await click('Cover by Spare Example · P2');
    await click('Keep arrangements');
    const changes=page.getByRole('dialog',{name:'Review proposal changes'});
    await expect(changes).toContainText('Before · Cover by Free Example');
    await expect(changes).toContainText('After · Cover by Spare Example');
    await expect(changes).not.toContainText('Instructions from');
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(1);
    await click('Save proposals');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [next,unchanged]=f.read().absenceCalendar;
    expect(next.plan).toEqual([{...a.plan[0],staffId:'spare'},a.plan[1]]);
    expect(unchanged).toEqual(b);
    expect(f.read().days[first].absences).toEqual([]);
    expect(f.read().days[first].assignments).toEqual([]);
    expect(f.read().exchange?.requests || []).toEqual([]);
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(2);
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});
