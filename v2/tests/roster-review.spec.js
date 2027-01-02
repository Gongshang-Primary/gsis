import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { whatsapp } from '../server/wa.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { reviewItems } from './reviewed-plan.mjs';

const first='2099-01-05', second='2099-01-06';
const origin='https://roster.test';
const opener=origin+'/v2/roster/?date='+first;
const admin={email:'admin@gsps.edu.sg',role:'admin'};

// Real page, API handlers and SQLite. No external resources or messages.
async function harness(page,{socket=false,incoming=false,confirmed=false,dropDecision=false,dropDecisionCheck=false,dropPublication=false,dropCheck=false,shared=false,batch=false,separateRooms=false}={}) {
  const db=new DatabaseSync(':memory:');
  const sql={exec(q,...params){
    const rows=db.prepare(q).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const start=storage=>new Suite(storage,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  let suite=start(sql);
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
    if (separateRooms) day.lessons[1].venue='Room Two';
    if (batch) {
      day.staff.push({...day.staff[0],id:'free',name:'Free Example'},
        {...day.staff[0],id:'spare',name:'Spare Example'});
      for (const p of day.staff.slice(1)) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
        JSON.stringify({directoryName:p.name,email:p.id+'@gsps.edu.sg'}));
    } else day.absences=day.staff.map(p=>({id:p.id,staff:p.id,periods:'2-3'}));
  }
  let viewer=incoming ? {email:'peer@gsps.edu.sg',role:'user'} : admin;
  if (incoming) {
    day.staff.push({...day.staff[0],id:'peer',name:'Peer'});
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)','peer',
      JSON.stringify({directoryName:'Peer',email:viewer.email}));
  }
  const days={[first]:day,[second]:{...day,date:second}};
  const absenceCalendar=batch ? [] : [first,second].map(date=>({id:crypto.randomUUID(),date,periods:[2,3],
    email:'teacher@gsps.edu.sg',by:admin.email,at:'2098-01-01T00:00:00.000Z'}));
  writeRoster(sql,{days,absenceCalendar,runs:[],published:{},onDuty:{},archive:[],visibility:{}});
  if (confirmed || incoming) {
    suite.run('roster','save',admin,{expectedActor:admin.email,revision:0,data:{confirmRelief:{
      date:first,id:absenceCalendar[0].id,staffId:'teacher',periods:[2,3],confirmed:true}}});
    if (incoming) {
      const teacher={role:'user',email:'teacher@gsps.edu.sg'};
      const block=suite.run('roster','state',teacher).exchange[first].blocks[0];
      suite.run('roster','save',teacher,{expectedActor:teacher.email,revision:1,data:{lessonAction:{
        date:first,id:block.id,action:'ask',recipientId:'peer'}}});
    }
  }
  const traffic=[],errors=[];
  const firstReport=batch ? Promise.withResolvers() : null;
  await page.addInitScript(enabled=>{
    if (enabled) window.WebSocket=class {
      constructor(){ this.readyState=1; window.rosterSocket=this; }
    };
    else delete window.WebSocket;
  },socket);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const {pathname,origin:host}=new URL(route.request().url());
    if (host!==origin) return route.abort();
    if (pathname==='/v2/api/session') return route.fulfill({json:{...viewer,enabled:true}});
    if (pathname.startsWith('/v2/roster/api/')) {
      const action=pathname.split('/').at(-1);
      const body=route.request().postDataJSON();
      if(action==='whatsapp' && body?.operation!=='ack') return route.fulfill({json:{pending:[]}});
      traffic.push({action,body});
      if (dropDecisionCheck && action==='decision-check') {
        dropDecisionCheck=false;
        return route.abort();
      }
      if (dropCheck && action==='state' && traffic.some(r=>r.action==='save')) {
        dropCheck=false;
        return route.abort();
      }
      db.exec('BEGIN');
      try {
        const result=action==='whatsapp'
          ? await whatsapp({sql,suite,env:{}},viewer,body,()=>{throw Error('Unexpected outbound request');})
          : suite.run('roster',action,viewer,body);
        db.exec('COMMIT');
        if (dropDecision && action==='save' && body.operationId) return route.abort();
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
    const path=name==='exceljs.min.js' ? '../node_modules/exceljs/dist/exceljs.min.js' : '../public/'+name;
    const body=await readFile(new URL(path,import.meta.url));
    return route.fulfill({body,contentType:name.endsWith('.html')?'text/html':
      name.endsWith('.css')?'text/css':name.endsWith('.js')?'text/javascript':'image/png'});
  });
  return {sql,traffic,errors,read:()=>readRoster(sql),releaseReport:firstReport?.resolve,
    as(user){viewer=user;},
    state:(user=admin)=>suite.run('roster','state',user),
    save:(data,user=admin)=>suite.run('roster','save',user,{
      expectedActor:user.email,expectedRole:user.role,revision:suite.run('roster','state',user).revision,data}),
    restart(){suite=start({...sql});},
    close(){firstReport?.resolve();db.close();},
    reports:absenceCalendar=>writeRoster(sql,{...readRoster(sql),absenceCalendar}),
    report:(user,body)=>suite.run('roster','report',user,{expectedActor:user.email,expectedRole:user.role,requestId:crypto.randomUUID(),...body})};
}

test('Dated Absences confirms from one date, then reads a range without opening the annual editor',async({page})=>{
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
    expect(f.traffic.at(-1)).toMatchObject({action:'review',body:{reviewDate:first,reviewUntil:second}});
    expect(f.traffic.some(r=>r.action==='state')).toBeFalsy();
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

for (const revisit of [false,true]) test('A general note cannot follow an unvisited teacher address to another class · revisit '+revisit,async({page})=>{
  const f=await harness(page,{batch:true,separateRooms:true});
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    for (const name of ['teacher','second']) {
      await alias.fill(name);
      await alias.press('Enter');
    }
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await page.getByRole('button',{name:"I'm not available during the above selected periods"}).click();
    await expect(page.getByLabel('Instructions for P2 to P3')).toBeVisible();
    await page.getByLabel('General note for this absence').fill('First two classes only');
    f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',CASE staff WHEN 'second' THEN 'spare@gsps.edu.sg' ELSE 'second@gsps.edu.sg' END) WHERE staff IN ('second','spare')");
    if (revisit) {
      await page.getByLabel('Absent teacher',{exact:true}).selectOption('second@gsps.edu.sg');
      await expect(page.getByLabel('General note for this absence')).toHaveValue('');
      await expect(page.getByText(/earlier general note was cleared/)).toBeVisible();
    } else {
      f.releaseReport();
      await page.getByRole('button',{name:'Submit absence',exact:true}).click();
      await expect.poll(()=>f.errors.join(' ')).toContain('general note');
      await expect(page.getByText(/teachers or dates for the general note/).first()).toBeVisible();
    }
    expect(f.read().absenceCalendar).toHaveLength(0);
  } finally { f.close(); }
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
    await page.locator('summary[aria-label="Actions for '+first+' teacher@gsps.edu.sg · P2, P3"]').click();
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

test('reviewing a partial clash keeps the typed teacher and both dates without changing the original report',async({page})=>{
  test.setTimeout(80000);
  const f=await harness(page,{batch:true,separateRooms:true});
  const click=(name,scope=page)=>scope.getByRole('button',{name,exact:true}).click();
  const proceed="I'm not available during the above selected periods";
  const old=managedRow(first,'teacher@gsps.edu.sg',[2]);
  try {
    f.reports([old]);
    await page.setViewportSize({width:360,height:760});
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    await alias.fill('teacher');
    await alias.press('Enter');
    await expect(alias).toHaveValue('');
    await alias.fill('second');
    await page.getByLabel('End date',{exact:true}).fill(second);
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await click(proceed);
    const review=page.getByRole('button',{name:'Review remaining teachers'});
    await expect(review).toBeVisible();
    await review.click();
    const dialog=page.getByRole('dialog');
    for(const text of ['teacher@gsps.edu.sg','second@gsps.edu.sg',first,second,'every selected date'])
      await expect(dialog).toContainText(text);
    await expect(dialog).not.toContainText(old.generalNote);
    await click('Cancel',dialog);
    await expect(alias).toHaveValue('second');
    await expect(review).toBeVisible();
    await review.click();
    await click('Keep 1 teacher',dialog);
    await expect(dialog).toHaveCount(0);
    await expect(alias).toHaveValue('');
    await expect(page.getByRole('button',{name:/Remove .*second@/})).toHaveCount(1);
    await expect(page.getByRole('button',{name:/Remove .*teacher@/})).toHaveCount(0);
    await expect(page.getByLabel('End date',{exact:true})).toHaveValue(second);
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(0);
    expect(f.read().absenceCalendar).toEqual([old]);
    await click(proceed);
    await page.getByLabel('General note for this absence').fill('Only for the remaining teacher');
    f.releaseReport();
    const confirmation=page.waitForEvent('dialog');
    const submit=click('Submit absence');
    const prompt=await confirmation;
    expect(prompt.message()).toBe('Save 2 calendar days, including weekends, for Example Two?');
    await prompt.dismiss();
    await submit;
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(0);
    page.once('dialog',prompt=>prompt.accept());
    await click('Submit absence');
    await expect(page.locator('#status')).toContainText('Absence saved');
    const rows=f.read().absenceCalendar;
    expect(rows.find(r=>r.id===old.id)).toEqual(old);
    expect(rows.filter(r=>r.id!==old.id)).toMatchObject([first,second].map(date=>({
      date,email:'second@gsps.edu.sg',periods:[2,3],generalNote:'Only for the remaining teacher',
    })));
    expect(f.traffic.filter(r=>r.action==='report')).toHaveLength(1);
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});

test('two shared reports reach the right published colleagues without private notes',async({page})=>{
  test.setTimeout(120000);
  const f=await harness(page,{batch:true});
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
  const dialog=page.getByRole('dialog');
  const enter=async(user,hash)=>{
    await page.goto('about:blank');
    f.as(user);
    await page.goto(opener+hash);
  };
  const colleague=id=>({role:'user',email:id+'@gsps.edu.sg'});
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    for (const name of ['teacher','second']) {
      await alias.fill(name);
      await alias.press('Enter');
      await expect(alias).toHaveValue('');
    }
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await button("I'm not available during the above selected periods").click();
    for (const [name,p,cover] of [['teacher',2,'Spare'],['second',3,'Free']]) {
      await page.getByLabel('Absent teacher',{exact:true}).selectOption(name+'@gsps.edu.sg');
      await page.getByLabel('Instructions for P2 to P3').fill('Activities from '+name);
      await page.getByLabel('Note for this teacher and date').fill('Confidential office note for '+name);
      await button('Own arrangements').click();
      await button('P'+p+' · Math · 2A + 2B · Hall').click();
      await button('Cover by '+cover+' Example · P'+p).click();
      await button('Keep arrangements').click();
    }
    f.releaseReport();
    await button('Submit absence').click();
    await expect(page.locator('#status')).toContainText('Absence saved · '+first);
    const reports=f.read().absenceCalendar;
    expect(reports).toHaveLength(2);
    for (const staffId of ['second','teacher']) {
      const report=reports.find(r=>r.email===colleague(staffId).email);
      expect(report.generalNote).toBe('Confidential office note for '+staffId);
      f.save({confirmRelief:{date:first,id:report.id,staffId,periods:[2,3],confirmed:true}});
      const data=f.read();
      expect(display(data.days[first]).map(row=>row.period)).toEqual(staffId==='second'?[]:[2,3]);
      expect(data.exchange.requests).toEqual([]);
    }
    await enter(admin,'#Lesson%20cover');
    for (const p of [2,3]) {
      await button('Review request for P'+p).click();
      await button('Send request',dialog).click();
      await expect(dialog).toHaveCount(0);
    }
    const peers=[['spare',2],['free',3]];
    const requests=f.read().exchange.requests;
    expect(requests).toHaveLength(2);
    for (const [index,[id]] of peers.entries()) {
      await enter(colleague(id),'&peerRequest='+requests[index].id+'#myReliefDuties');
      await button('Accept').click();
      await button('Accept',dialog).click();
      await expect(dialog).toHaveCount(0);
      await expect(button('Accept')).toHaveCount(0);
    }
    await enter(admin,'#assignRelief');
    await button('Publish').click();
    await dialog.getByRole('combobox').selectOption('quiet');
    await button('Review publication',dialog).click();
    await button('Publish quietly',dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(f.read().archive[0].noticeMode).toBe('quiet');
    for (const [id,p] of peers) {
      await enter(colleague(id),'#myReliefDuties');
      const assigned=page.getByRole('row').filter({hasText:'Peer arrangement'});
      await expect(assigned).toHaveCount(1);
      await expect(assigned).toContainText('P'+p);
      await expect(page.locator('body')).not.toContainText('Confidential');
      await page.getByRole('heading',{name:'Updates to acknowledge · 1'}).click();
      await button('Review '+first).click();
      const rows=dialog.locator('li');
      await expect(rows).toHaveCount(1);
      for (const label of ['P'+p,'2A','2B','Math','Hall',p===2?'08:00':'08:30',p===2?'08:30':'09:00'])
        await expect(rows).toContainText(label);
      const text=await rows.innerText();
      for (const who of ['teacher','second']) expect(text.split('Activities from '+who)).toHaveLength(2);
      expect(text).not.toContain('Confidential');
      await button('Acknowledge',dialog).click();
      await expect(dialog).toHaveCount(0);
      expect(f.state(colleague(id)).waDuties[first].acknowledged).toBe(true);
    }
    const previous=f.read(), rows=display(previous.days[first]);
    const original=previous.archive[0].id;
    const acknowledgements=()=>f.sql.exec('SELECT publication,staff FROM wa_ack ORDER BY staff').toArray();
    for(const [id] of peers) expect(JSON.stringify(f.state(colleague(id)))).not.toContain('Confidential');
    expect(acknowledgements()).toEqual(['free','spare'].map(staff=>({publication:original,staff})));
    expect(f.errors).toEqual([]);
    // Only P3 ends later. P2 must keep its original receipt.
    const settings=preferences(f.sql);
    settings.timing.periodStarts[4]='09:10';
    f.sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify(settings));
    const latest={id:crypto.randomUUID(),date:first,rows,at:new Date().toISOString(),noticeMode:'quiet'};
    f.save({...previous,archive:[...previous.archive,latest],published:{[first]:rows}});
    const peer=colleague('free');
    await expect(whatsapp({sql:f.sql,suite:{role:()=>peer.role}},peer,
      {expectedActor:peer.email,date:first,publication:original,operation:'ack'},
      ()=>{throw Error('Unexpected outbound request');})).rejects.toMatchObject({status:409});
    expect(f.state(peer).waDuties[first]).toMatchObject({publication:latest.id,acknowledged:false});
    expect(f.state(colleague('spare')).waDuties[first]).toMatchObject({publication:latest.id,acknowledged:true});
    expect(acknowledgements()).toHaveLength(3);
    await enter(peer,'&publication='+original+'#myReliefDuties');
    await button('Acknowledge my duties').first().click();
    await expect(dialog).toContainText('Now 08:30 to 09:10 · Earlier 08:30 to 09:00');
    await expect(dialog).toContainText('This message links to an earlier roster');
    await button('Acknowledge',dialog).click();
    await expect(dialog).toHaveCount(0);
    expect(acknowledgements()).toHaveLength(4);
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});

const managedRow=(date,email,periods=[2])=>({id:crypto.randomUUID(),date,email,periods,by:admin.email,
  generalNote:'Private follow up',at:'2099-01-01T06:12:00Z'});
const manageClick=(scope,name)=>scope.getByRole('button',{name,exact:true}).click();
async function managedExport(page,choice,count) {
  await manageClick(page,'Download Excel');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Export Visible includes all matching pages.');
  const file=page.waitForEvent('download');
  await manageClick(dialog,choice);
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await file).path());
  const rows=book.worksheets[0].getSheetValues().filter(Boolean);
  expect(rows).toHaveLength(count+1);
  expect(JSON.stringify(rows)).not.toMatch(/Private follow up|lesson text|revision|editor/i);
  return rows;
}

test('school date range keeps page, search and order across a period edit and relief confirmation, then offers a date move',async({page})=>{
  const f=await harness(page);
  try {
    f.reports([...Array.from({length:50},(_,i)=>managedRow(first,'group'+i+'@gsps.edu.sg')),
      managedRow(second,'teacher@gsps.edu.sg',[2,3]),
      {...managedRow(first,'other@gsps.edu.sg'),by:'other@gsps.edu.sg'}]);
    await page.goto(opener+'#absencesByDate');
    const end=page.getByLabel('End date',{exact:true});
    const search=page.locator('.ops-search input');
    const dialog=page.getByRole('dialog');
    await end.fill(second);
    await manageClick(page,'Apply dates');
    await expect(page.getByText(/Matching reports · 52 of 52/)).toBeVisible();
    await search.fill('admin');
    await manageClick(page,'Absentee');
    await expect(page.getByText(/Matching reports · 51 of 52/)).toBeVisible();
    await manageClick(page,'Select all matching entries');
    await manageClick(page,'Next');
    const menu=page.locator('summary[aria-label^="Actions for '+second+' teacher@"]');
    const retained=async()=>{
      await expect(dialog).toHaveCount(0);
      await expect(page.getByLabel('Start date',{exact:true})).toHaveValue(first);
      await expect(end).toHaveValue(second);
      await expect(search).toHaveValue('admin');
      await expect(page.locator('.ops-pagination')).toContainText('2 / 2');
      await expect(page.locator('th[aria-sort="ascending"]')).toContainText('Absentee');
      await expect(page.locator('.ops-selection-bar')).toContainText('0 selected');
      await expect(page.locator('tbody tr')).toHaveCount(1);
    };
    await menu.click();
    await manageClick(page,'Edit');
    await dialog.locator('[data-period="4"]').click();
    await manageClick(dialog,'Save absence');
    await retained();
    await expect(menu).toHaveAttribute('aria-label','Actions for '+second+' teacher@gsps.edu.sg · P2, P3, P4');
    const selected=await managedExport(page,'Export Visible',51);
    expect(selected.at(-1)).toContain('P2, P3, P4');
    expect(JSON.stringify(selected)).not.toContain('other@');
    expect(JSON.stringify(await managedExport(page,'Export All',52))).toContain('other@');
    await page.getByRole('checkbox',{name:'Select '+second+' teacher@gsps.edu.sg · P2, P3, P4'}).check();
    await menu.click();
    await manageClick(page,'Review timetable relief');
    await manageClick(dialog,'Confirm relief periods');
    await retained();
    expect(f.read().days[second].absences).toHaveLength(1);
    await menu.click();
    await manageClick(page,'Edit');
    const target='2099-01-07';
    await dialog.getByLabel('Absence date').fill(target);
    page.once('dialog',prompt=>prompt.accept());
    await manageClick(dialog,'Save absence');
    await expect(dialog).toHaveCount(0);
    await expect(end).toHaveValue(second);
    await expect(search).toHaveValue('admin');
    await expect(page.locator('.ops-pagination')).toContainText('1 / 1');
    await manageClick(page,'Open '+target);
    await expect(end).toHaveValue(target);
    await expect(page.locator('tbody')).toContainText('teacher@gsps.edu.sg');
    expect(f.read().days[second].absences).toHaveLength(1);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('Mine preserves column filters on another date and refuses a changed selection without deleting any report',async({page})=>{
  const f=await harness(page);
  try {
    const rows=Array.from({length:15},(_,i)=>managedRow('2099-01-'+String(6+i).padStart(2,'0'),admin.email));
    const clockDate='2099-01-07';
    for (const [i,start,end] of [[1,'08:00','09:00'],[2,'09:00','10:00']]) {
      delete rows[i].periods;
      Object.assign(rows[i],{date:clockDate,start,end});
    }
    rows.push(managedRow(second,admin.email,[4]),{...managedRow(first,admin.email),by:'another@gsps.edu.sg'});
    f.reports(rows);
    await page.goto(opener+'#myAbsences');
    const filter=page.getByLabel('Filter Reported by',{exact:true});
    await filter.fill('admin');
    await expect(page.getByText(/Matching reports · 16 of 17/)).toBeVisible();
    for (const [date,key] of [[second,'P2'],[second,'P4'],[clockDate,'08:00 to 09:00'],[clockDate,'09:00 to 10:00']]) {
      const label=date+' '+admin.email+' · '+key;
      await expect(page.getByRole('checkbox',{name:'Select '+label,exact:true})).toHaveCount(1);
      await expect(page.locator('summary[aria-label="Actions for '+label+'"]')).toHaveCount(1);
    }
    await manageClick(page,'Select all matching entries');
    await manageClick(page,'Next');
    await page.locator('summary[aria-label^="Actions for 2099-01-20"]').click();
    await manageClick(page,'Edit');
    const dialog=page.getByRole('dialog');
    await dialog.locator('[data-period="5"]').click();
    await manageClick(dialog,'Save absence');
    await expect(dialog).toHaveCount(0);
    await expect(filter).toHaveValue('admin');
    await expect(page.locator('.ops-pagination')).toContainText('2 / 2');
    await expect(page.locator('.ops-selection-bar')).toContainText('0 selected');
    expect(new URL(page.url()).searchParams.get('date')).toBe(first);
    await managedExport(page,'Export Visible',16);
    await manageClick(page,'Select all matching entries');
    await manageClick(page,'Delete selected');
    await expect(dialog.getByRole('listitem')).toHaveCount(16);
    const before=f.read().absenceCalendar[0];
    f.report(admin,{before,revision:1,absenceEntry:{id:before.id,generalNote:'Late update'}});
    await manageClick(dialog,'Delete selected');
    const review=page.getByRole('dialog',{name:'Review combined absence'});
    await expect(review.getByRole('alert')).toContainText('Nothing was deleted.');
    expect(f.read().absenceCalendar).toHaveLength(17);
    await manageClick(review,'Close');
    await expect(review).toHaveCount(0);
    await manageClick(dialog,'Cancel');
    await page.reload();
    await filter.fill('admin');
    await manageClick(page,'Select all matching entries');
    await manageClick(page,'Delete selected');
    await manageClick(dialog,'Delete selected');
    await expect(review.getByRole('button',{name:'Confirm cancellation'})).toBeEnabled();
    expect(f.read().absenceCalendar).toHaveLength(17);
    await manageClick(review,'Go back');
    await expect(review).toHaveCount(0);
    expect(f.read().absenceCalendar).toHaveLength(17);
    await manageClick(dialog,'Delete selected');
    await manageClick(review,'Confirm cancellation');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/Matching reports · 0 of 1/)).toBeVisible();
    await expect(page.locator('.ops-selection-bar')).toContainText('0 selected');
    expect(f.read().absenceCalendar).toEqual([rows.at(-1)]);
    expect(f.errors).toHaveLength(1);
  } finally { f.close(); }
});

test('View reads current instruction evidence privately through the scoped route',async({page})=>{
  const f=await harness(page);
  try {
    f.reports([]);
    const teacher={email:'teacher@gsps.edu.sg',role:'user'};
    const plan=reviewItems(f.sql,teacher,[{
      date:first,email:teacher.email,period:2,lessonId:'one',text:'Private lesson text'}]);
    f.report(teacher,{revision:0,absenceEntry:{alias:teacher.email,date:first,periods:[2,3],plan}});
    await page.goto(opener+'#absencesByDate');
    await page.locator('summary[aria-label^="Actions for"]').click();
    await manageClick(page,'View');
    const dialog=page.getByRole('dialog');
    await manageClick(dialog,'Check instruction editors');
    await expect(dialog).toContainText('Latest · Original reporter · revision 1');
    expect(f.traffic.at(-1)).toEqual({action:'report-instructions',body:{
      id:f.read().absenceCalendar[0].id,email:teacher.email,date:first,revision:1,
      expectedActor:admin.email,expectedRole:admin.role}});
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

for (const choice of ['Accept','Decline']) test('lost decision · '+choice+' checks the original incoming request without resending',async({page})=>{
  const f=await harness(page,{incoming:true,dropDecision:true,dropDecisionCheck:true});
  try {
    const id=f.read().exchange.requests[0].id;
    await page.goto(opener+'&peerRequest='+id+'#myReliefDuties');
    await expect(page.locator('tr:focus')).toContainText('Example');
    await page.getByRole('button',{name:choice,exact:true}).click();
    if (choice==='Decline') await page.getByLabel('Reason for declining').fill('Private synthetic reason');
    await page.getByRole('dialog').getByRole('button',{name:choice,exact:true}).click();
    const check=page.getByRole('dialog',{name:'Check original save'});
    await expect(check).toBeVisible();
    await check.getByRole('button',{name:'Check original save'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#status')).toContainText(choice==='Accept'?'Earlier acceptance saved':'Earlier decline saved');
    await expect(page.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);
    expect(f.traffic.filter(r=>r.action==='save')).toHaveLength(1);
    const checks=f.traffic.filter(r=>r.action==='decision-check');
    expect(checks).toHaveLength(2);
    expect(checks[0].body).toEqual(checks[1].body);
    expect(JSON.stringify(checks)).not.toContain('Private synthetic reason');
    expect(f.read().days[first].assignments).toHaveLength(choice==='Accept'?2:0);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('lost decision · a later date is confirmed once and restores the same two day review',async({page})=>{
  const f=await harness(page,{dropDecision:true});
  try {
    await page.goto(opener+'#absencesByDate');
    await page.getByLabel('End date',{exact:true}).fill(second);
    await page.getByRole('button',{name:'Apply dates'}).click();
    await page.locator('summary[aria-label^="Actions for '+second+'"]').click();
    await page.getByRole('button',{name:'Review timetable relief'}).click();
    await page.getByRole('button',{name:'Confirm relief periods'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#status')).toContainText('Earlier relief confirmation saved');
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','review','save','decision-check','review']);
    for(const req of [f.traffic[2],f.traffic[3],f.traffic.at(-1)])
      expect(req.body).toMatchObject({reviewDate:first,reviewUntil:second});
    expect(f.read().days[first].absences).toHaveLength(0);
    expect(f.read().days[second].absences).toHaveLength(1);
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await page.getByLabel('End date',{exact:true}).fill(first);
    await page.getByRole('button',{name:'Apply dates'}).click();
    await expect(page.locator('tbody tr')).toHaveCount(1);
    expect(f.traffic.at(-1).body.reviewUntil).toBeUndefined();
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('lost decision · dated relief confirmation checks just the authorised date',async({page})=>{
  const f=await harness(page,{dropDecision:true});
  try {
    await page.goto(opener+'#absencesByDate');
    await page.locator('summary[aria-label^="Actions for"]').first().click();
    await page.getByRole('button',{name:'Review timetable relief'}).click();
    await page.getByRole('button',{name:'Confirm relief periods'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#status')).toContainText('Earlier relief confirmation saved');
    expect(f.traffic.map(r=>r.action)).toEqual(['start','review','save','decision-check','review']);
    expect(f.traffic.at(-1).body.reviewDate).toBe(first);
    expect(f.read().days[first].absences).toHaveLength(1);
    expect(f.read().days[second].absences).toHaveLength(0);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('lost decision · releasing cover keeps the report and verifies one save',async({page})=>{
  const f=await harness(page,{confirmed:true,dropDecision:true,dropCheck:true});
  try {
    await page.goto(opener+'#myAbsences');
    await page.getByText('Manage timetable absences',{exact:true}).click();
    await page.getByRole('button',{name:'Shorten or cancel'}).click();
    await page.getByRole('button',{name:'All remaining periods'}).click();
    await page.getByRole('button',{name:'Confirm release'}).click();
    await page.getByRole('button',{name:'Check original save'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#status')).toContainText('Earlier release saved');
    expect(f.traffic.filter(r=>r.action==='save')).toHaveLength(1);
    expect(f.traffic.filter(r=>r.action==='decision-check')).toHaveLength(2);
    expect(f.read().days[first].absences).toHaveLength(0);
    expect(f.read().absenceCalendar).toHaveLength(2);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('lost decision prevention · a second tab conflict retires the incoming button without a full reload',async({page})=>{
  const f=await harness(page,{incoming:true,socket:true});
  try {
    const id=f.read().exchange.requests[0].id, link=opener+'&peerRequest='+id+'#myReliefDuties';
    await page.goto(link);
    await expect(page.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
    const peer={role:'user',email:'peer@gsps.edu.sg'};
    const {revision}=f.report(peer,{revision:2,absenceEntry:{date:first,alias:peer.email,periods:[2]}});
    await page.evaluate(revision=>window.rosterSocket.onmessage({data:JSON.stringify({type:'roster',revision})}),revision);
    await expect(page.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);
    await expect(page.locator('tbody')).toContainText('expired');
    expect(f.traffic.map(r=>r.action)).toEqual(['state','updates']);
    await page.goto(link);
    await page.reload();
    await expect(page.getByText(/This request is unavailable/)).toBeVisible();
    await expect(page.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

test('No relief instructions reaches the assigned colleague in the duty table and receipt only',async({page})=>{
  test.setTimeout(90000);
  const f=await harness(page,{batch:true,separateRooms:true});
  const click=(name,scope=page)=>scope.getByRole('button',{name,exact:true}).click();
  const peer={role:'user',email:'spare@gsps.edu.sg'};
  try {
    await page.setViewportSize({width:360,height:760});
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    await alias.fill('teacher');
    await alias.press('Enter');
    await page.locator('button[data-period="2"]').click();
    await click("I'm not available during the above selected periods");
    await page.getByLabel('General note for this absence').fill('Confidential draft');
    page.once('dialog',dialog=>dialog.accept());
    await click('No relief instructions');
    await expect(page.getByRole('button',{name:'No relief instructions'})).toHaveAttribute('aria-pressed','true');
    f.releaseReport();
    await click('Submit absence');
    await expect(page.locator('#status')).toContainText('Absence saved');
    const [report]=f.read().absenceCalendar;
    expect(report.instructionsNA).toBe(true);
    f.save({confirmRelief:{date:first,id:report.id,staffId:'teacher',periods:[2],confirmed:true}});
    const data=f.read(),day=data.days[first];
    const [vacancy]=display(day);
    day.assignments=[{demandId:vacancy.id,staffId:'spare',origin:'manual'}];
    const rows=display(day);
    f.save({...data,visibility:{[first]:true},published:{[first]:rows},
      archive:[{date:first,rows,id:crypto.randomUUID(),at:new Date().toISOString(),noticeMode:'quiet'}]});
    expect(JSON.stringify(f.state(peer))).not.toContain('Confidential draft');
    await page.goto('about:blank');
    f.as(peer);
    await page.goto(opener+'#myReliefDuties');
    await expect(page.locator('.ops-duty-table .ops-text')).toHaveText('Instructions not applicable.');
    await click('Acknowledge my duties');
    const dialog=page.getByRole('dialog');
    await expect(dialog.locator('li')).toContainText('Instructions not applicable.');
    await click('Acknowledge',dialog);
    await expect(dialog).toHaveCount(0);
    expect(f.state(peer).waDuties[first].acknowledged).toBe(true);
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});

for (const change of ['extend dates','add teacher','shorten dates']) {
  test('No relief instructions survives a scope change to '+change,async({page})=>{
    const f=await harness(page,{batch:true,separateRooms:true});
    page.on('dialog',d=>d.accept());
    try {
      await page.goto(opener+'#Report');
      const alias=page.getByLabel('School alias or @gsps.edu.sg email');
      const end=page.getByLabel('End date',{exact:true});
      const click=name=>page.getByRole('button',{name,exact:true}).click();
      const review=()=>click("I'm not available during the above selected periods");
      const add=async name=>{
        await alias.fill(name);
        await alias.press('Enter');
        await expect(alias).toHaveValue('');
      };
      await add('teacher');
      if(change==='shorten dates') await end.fill(second);
      for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
      await review();
      const text=page.getByLabel('Instructions for P2 to P3');
      await text.fill('Withheld lesson');
      await page.getByLabel('General note for this absence').fill('Withheld general');
      if(change==='shorten dates')
        await page.getByLabel('Note for this teacher and date').fill('Withheld personal');
      await click('No relief instructions');
      if(change==='add teacher') await add('second');
      else await end.fill(change==='extend dates'?second:first);
      await review();
      await expect(text).toHaveValue('Withheld lesson');
      await expect(page.getByText(/earlier general note was cleared/)).toBeVisible();
      const skip=page.getByRole('button',{name:'No relief instructions'});
      await expect(skip).toHaveAttribute('aria-pressed','true');
      await expect(text).toHaveJSProperty('readOnly',true);
      await expect(page.locator('.review-summary')).toContainText('All instructions and general notes are excluded');
      f.releaseReport();
      await click('Submit absence');
      const n=change==='shorten dates'?1:2;
      await expect.poll(()=>f.read().absenceCalendar.length).toBe(n);
      const requests=f.traffic.filter(r=>r.action==='report');
      expect(requests.length).toBeGreaterThan(0);
      expect(JSON.stringify(requests)).not.toContain('Withheld');
      const rows=f.read().absenceCalendar;
      expect(rows.every(r=>r.instructionsNA===true)).toBe(true);
      expect(JSON.stringify(rows)).not.toContain('Withheld');
      expect(f.errors).toEqual([]);
    } finally { f.close(); }
  });
}

test('Narrowing an absence keeps exact matching dated instructions and an eligible colleague only',async({page})=>{
  const f=await harness(page,{batch:true,separateRooms:true});
  page.on('dialog',d=>d.accept());
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const review=()=>click("I'm not available during the above selected periods");
    await alias.fill('teacher');
    await alias.press('Enter');
    await page.getByLabel('End date',{exact:true}).fill(second);
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await review();
    const text=page.getByLabel('Instructions for P2 to P3');
    const personal=page.getByLabel('Note for this teacher and date');
    const general=page.getByLabel('General note for this absence');
    await text.fill('Removed day');
    await personal.fill('Removed note');
    await general.fill('Only the original range');
    await page.getByLabel('Absence date',{exact:true}).selectOption(second);
    await expect(text).toHaveValue('');
    await text.fill('Tuesday lesson');
    await personal.fill('Tuesday only');
    await click('Own arrangements');
    await click('P2 · Math · 2A · Hall');
    await click('Cover by Free Example · P2');
    await click('Keep arrangements');
    await page.getByLabel('Start date',{exact:true}).fill(second);
    await expect(page).toHaveURL(new RegExp('date='+second));
    await review();
    await expect(text).toHaveValue('Tuesday lesson');
    await expect(personal).toHaveValue('Tuesday only');
    await expect(page.getByText(/earlier general note was cleared/)).toBeVisible();
    await expect(general).toHaveValue('');
    f.releaseReport();
    await click('Submit absence');
    await expect.poll(()=>f.read().absenceCalendar.length).toBe(1);
    const [saved]=f.read().absenceCalendar;
    expect(saved.date).toBe(second);
    expect(saved.generalNote).toBe('Tuesday only');
    expect(saved.plan.map(p=>p.text)).toEqual(['Tuesday lesson','Tuesday lesson']);
    expect(saved.plan.map(p=>p.staffId)).toEqual(['free',undefined]);
    expect(JSON.stringify(saved)).not.toMatch(/Removed|original range/);
    expect(f.errors).toEqual([]);
  } finally { f.close(); }
});

for (const reopen of [false,true]) test('A common note cannot follow a changed account · reopen '+reopen,async({page})=>{
  const f=await harness(page,{batch:true,separateRooms:true});
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    await alias.fill('teacher');
    await alias.press('Enter');
    await expect(alias).toHaveValue('');
    for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    const review=()=>page.getByRole('button',{name:"I'm not available during the above selected periods"}).click();
    await review();
    await expect(page.getByLabel('Instructions for P2 to P3')).toBeVisible();
    const general=page.getByLabel('General note for this absence');
    await general.fill('Only applies to 2A');
    f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',CASE staff WHEN 'teacher' THEN 'second@gsps.edu.sg' ELSE 'teacher@gsps.edu.sg' END) WHERE staff IN ('teacher','second')");
    if (reopen) {
      await review();
      await expect(general).toHaveValue('');
      await expect(page.getByText(/earlier general note was cleared/)).toBeVisible();
    } else {
      f.releaseReport();
      await page.getByRole('button',{name:'Submit absence'}).click();
      await expect.poll(()=>f.errors.length+f.read().absenceCalendar.length).toBe(1);
      expect(f.errors[0]).toMatch(/teacher.*changed/i);
    }
    expect(f.read().absenceCalendar).toEqual([]);
  } finally { f.close(); }
});

for (const change of ['recipient','teachers','shared source','restart'])
  test('New batch review cannot revive a stale proposal after changing '+change,async({page})=>{
    const f=await harness(page,{batch:true});
    const prompts=[];
    page.on('dialog',dialog=>{
      prompts.push(dialog.message());
      return change==='recipient' ? dialog.dismiss() : dialog.accept();
    });
    try {
      await page.goto(opener+'#Report');
      const alias=page.getByLabel('School alias or @gsps.edu.sg email');
      const click=name=>page.getByRole('button',{name,exact:true}).click();
      const review=()=>click("I'm not available during the above selected periods");
      for (const name of ['teacher','second']) {
        await alias.fill(name);
        await alias.press('Enter');
        await expect(alias).toHaveValue('');
      }
      for (const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
      await review();
      const text=page.getByLabel('Instructions for P2 to P3');
      const person=page.getByLabel('Absent teacher',{exact:true});
      await text.fill('Applies only to 2A');
      const personal=page.getByLabel('Note for this teacher and date',{exact:true});
      await personal.fill('Only the first teacher');
      await click('Own arrangements');
      await click('P2 · Math · 2A + 2B · Hall');
      await click('Cover by Free Example · P2');
      await click('Keep arrangements');
      await expect(page.locator('.review-summary')).toContainText('Free Example');
      if (change==='restart') f.restart();
      if (change==='recipient')
        f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','replacement@gsps.edu.sg') WHERE staff='free'");
      if (change==='teachers')
        f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',CASE staff WHEN 'teacher' THEN 'second@gsps.edu.sg' ELSE 'teacher@gsps.edu.sg' END) WHERE staff IN ('teacher','second')");
      if (change==='shared source') {
        const current=f.read();
        const [a,b]=current.days[first].lessons;
        [a.teachers,b.teachers]=[b.teachers,a.teachers];
        writeRoster(f.sql,current);
      }
      // Reopening this exact selection must not associate a stale pick
      // with current proof just because the ID and period still match.
      await person.selectOption('second@gsps.edu.sg');
      await expect(text).toHaveValue('');
      await expect(personal).toHaveValue('');
      await expect(page.getByText('Earlier instructions excluded')).toHaveCount(0);
      await person.selectOption('teacher@gsps.edu.sg');
      await expect(text).toHaveValue(change==='recipient'?'Applies only to 2A':'');
      await review();
      await expect(text).toHaveValue(change==='recipient'?'Applies only to 2A':'');
      await expect(personal).toHaveValue(change==='teachers'?'':'Only the first teacher');
      const earlier=page.getByText('Earlier instructions excluded');
      if (change==='restart' || change==='shared source') {
        await earlier.click();
        await expect(page.getByText('Applies only to 2A',{exact:true})).toHaveCount(2);
        await expect(text).toHaveValue('');
        await click('Discard earlier drafts');
        await expect(earlier).toHaveCount(0);
      } else await expect(earlier).toHaveCount(0);
      await expect(page.locator('.review-summary')).not.toContainText('P2 · Free Example');
      await click('Own arrangements');
      await click('Refresh availability');
      await expect(page.getByRole('button',{name:'Refresh availability'})).toBeEnabled();
      await expect(page.locator('.arrange-chosen')).toHaveCount(0);
      await click('Close arrangements');
      if (change==='recipient') {
        f.releaseReport();
        await click('Submit absence');
        expect(prompts.at(-1)).toMatch(/arrangements/i);
      }
      expect(f.read().absenceCalendar).toEqual([]);
      expect(f.errors).toEqual([]);
    } finally { f.close(); }
  });

test('Two dated lesson drafts survive a temporary change to the report start date',async({page})=>{
  const f=await harness(page,{batch:true,separateRooms:true});
  page.on('dialog',dialog=>dialog.accept());
  try {
    await page.goto(opener+'#Report');
    const alias=page.getByLabel('School alias or @gsps.edu.sg email');
    for(const name of ['teacher','second']){
      await alias.fill(name);
      await alias.press('Enter');
      await expect(alias).toHaveValue('');
    }
    const end=page.getByLabel('End date',{exact:true});
    const day=page.getByLabel('Absence date',{exact:true});
    const start=async value=>{
      await page.getByLabel('Start date',{exact:true}).fill(value);
      await page.waitForURL(new RegExp('date='+value));
    };
    const review=()=>page.getByRole('button',{name:"I'm not available during the above selected periods",exact:true}).click();
    const lesson=page.getByLabel('Instructions for P2 to P3');
    const personal=page.getByLabel('Note for this teacher and date');
    const general=page.getByLabel('General note for this absence');
    await end.fill(second);
    for(const p of [2,3]) await page.locator('button[data-period="'+p+'"]').click();
    await review();
    await lesson.fill('Monday lesson');
    await personal.fill('Monday note');
    await general.fill('Entire range');
    await day.selectOption(second);
    await expect(lesson).toHaveValue('');
    await lesson.fill('Tuesday lesson');
    await personal.fill('Tuesday note');
    await start(second);
    await review();
    await expect(lesson).toHaveValue('Tuesday lesson');
    await expect(general).toHaveValue('');
    await start(first);
    await end.fill(second);
    await review();
    await expect(lesson).toHaveValue('Monday lesson');
    await expect(personal).toHaveValue('Monday note');
    await day.selectOption(second);
    await expect(lesson).toHaveValue('Tuesday lesson');
    await expect(personal).toHaveValue('Tuesday note');
    f.releaseReport();
    await page.getByRole('button',{name:'Submit absence',exact:true}).click();
    await expect.poll(()=>f.read().absenceCalendar.length).toBe(4);
    for(const row of f.read().absenceCalendar) {
      const own=row.email==='teacher@gsps.edu.sg', name=row.date===first?'Monday':'Tuesday';
      expect(row.generalNote).toBe(own ? name+' note' : undefined);
      expect(row.plan?.map(item=>item.text)).toEqual(own ? [name+' lesson',name+' lesson'] : undefined);
    }
    expect(f.errors).toEqual([]);
  } finally {f.close();}
});
