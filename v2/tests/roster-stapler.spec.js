import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { rememberBaseline } from '../server/roster-baselines.mjs';
import {setupDispatch} from '../server/wa.mjs';
import {setupContactsSource} from '../server/contacts-source.mjs';
import {preferences,savePreferences} from '../server/wa-settings.mjs';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { levelRows } from '../public/class-info.js';
import { plannerGridRows } from '../public/roster-stapler.js';

const date = '2099-01-05';
const staff = {email:'teacher@gsps.edu.sg',role:'user'};
const duty = {email:'sponsor@gsps.edu.sg',role:'user'};
const admin = {email:'admin@gsps.edu.sg',role:'admin'};

// Use the real planning transactions. No network requests leave the fixture.
function school(extraLessons=[],baseline=false,prepare) {
  const db = new DatabaseSync(':memory:');
  const sql = {exec(q,...values) {
    const rows = db.prepare(q).all(...values);
    rows.toArray = ()=>rows.slice();
    return rows;
  }};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day = emptyDay(date);
  day.staff = ['Alex','Beta'].map(name=>({id:'private_'+name,name,group:'EO',quota:'5',available:'0-16'}));
  day.lessons = [{id:'m',className:'4A',subject:'Math',periods:'0',venue:'Room',teachers:['private_Alex']},...extraLessons];
  prepare?.(day);
  const days={[date]:day};
  if (baseline) {
    for (const [target,subject] of [['2099-01-06','Tuesday art'],['2099-01-12','Other week']])
      days[target]={...day,date:target,lessons:[{...day.lessons[0],subject}]};
    rememberBaseline(sql,admin,{date,through:'2099-01-12',week:'odd',staffIds:day.staff.map(p=>p.id),
      days:Object.keys(days).map((key,i)=>({date:key,week:i===2?'even':'odd'}))},days);
  }
  writeRoster(sql,{days,onDuty:{[date]:[duty.email]},runs:[],published:{}});
  function request(user,action,body) {
    db.exec('BEGIN');
    try {
      const out = suite.run('roster',action,user,{expectedActor:user.email,...body});
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return {db,sql,request,read:()=>readRoster(sql),errors:[],dropNextSave:false};
}

async function startInManagement(page) {
  await page.getByRole('button',{name:'Copy these lessons once',exact:true}).click();
  const review=page.getByRole('dialog',{name:'Start from working day'});
  await review.getByLabel('After starting').selectOption('management');
  await review.getByRole('button',{name:'Start from working day'}).click();
}

async function open(page,model,user,day=date,fromHome=false) {
  page.on('pageerror',e=>model.errors.push(e.message));
  await page.route('**/*',async route=>{
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test') return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8">'+
        (fromHome ? '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">' : '')+
        '<link rel="stylesheet" href="/roster-classic.css"><main></main><output></output>'});
    if (pathname === '/api/stapler' || pathname === '/api/save' || pathname === '/api/timetable') {
      const body = route.request().postDataJSON();
      try {
        if (body.action==='acquire' && model.delayAcquire) await new Promise(resolve=>setTimeout(resolve,350));
        const write=body.data?.applyStapler ? 'apply' : body.action;
        if (['save','confirm','apply'].includes(write)) model.writes?.push(write);
        if (write==='save' && model.holdSave) await model.holdSave;
        if (write && model.interruptBefore===write) {
          delete model.interruptBefore;
          return route.abort();
        }
        const json = model.request(user,pathname.slice(5),body);
        if (write==='renew' && model.delayRenewal) await model.delayRenewal();
        if (write && model.interruptAfter===write) {
          delete model.interruptAfter;
          return route.abort();
        }
        if (model.tabKey && body.tabRecovery && json.canEdit && json.initialised) json.tabKey=model.tabKey;
        if (body.action === 'save' && model.dropNextSave) {
          model.dropNextSave = false;
          return route.abort();
        }
        return route.fulfill({json});
      } catch (e) {
        if (body.action==='renew' && model.delayRenewal) await model.delayRenewal();
        return route.fulfill({status:e.status || 500,json:{error:e.message}});
      }
    }
    if (pathname === '/exceljs.min.js') return route.fulfill({contentType:'text/javascript',
      body:await readFile(new URL('../node_modules/exceljs/dist/exceljs.min.js',import.meta.url))});
    if (pathname.endsWith('.svg')) return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/'+(fromHome ? '?date='+day : ''));
  await page.evaluate(async ({user,date,fromHome,periodStarts})=>{
    const {sharedStapler} = await import('/roster-stapler.js');
    async function command(action,body) {
      const res = await fetch('/api/'+action,{method:'POST',body:JSON.stringify(body),
        headers:{'Content-Type':'application/json'}});
      const result = await res.json();
      if (!res.ok) throw Object.assign(Error(result.error),{status:res.status});
      return result;
    }
    const ctx = {user,periodStarts,revision:0,stapler:body=>command('stapler',body),
      teacherPattern:(date,teacher,type)=>command('timetable',{date,teacher,type,weekly:true}),
      status:text=>{document.querySelector('output').textContent=text;},
      save:async data=>{ctx.revision=(await command('save',{data,revision:ctx.revision})).revision;}};
    if (fromHome) {
      const {mount} = await import('/suite-roster.js');
      mount(document.querySelector('main'),{...ctx,data:{}});
      return;
    }
    let stop;
    function render() {
      stop?.();
      const tools = document.createElement('div');
      document.querySelector('main').replaceChildren(tools);
      stop = sharedStapler({tools},ctx,date,render);
    }
    render();
  },{user,date:day,fromHome,periodStarts:model.periodStarts});
  if (fromHome) {
    await page.getByRole('button',{name:'Shared STAPLER',exact:true}).click();
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
  } else await expect(page.getByRole('button',{name:'Refresh plan'}).or(
    page.locator('summary').filter({hasText:/^Plan tools$/})).first()).toBeVisible();
  const click = name=>page.locator('main').getByRole('button',{name,exact:true}).click();
  const accept = async name=>{
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button',{name,exact:true}).click();
    await expect(dialog).toHaveCount(0);
  };
  const edit = async value=>{
    await click('Math · 4A · Room');
    await click('Edit selected');
    await page.getByRole('dialog').getByLabel('Subject').fill(value);
    await accept('Update draft');
  };
  return {click,accept,edit};
}

for(const applicant of ['teacher','officer']) test('A sponsored planner confirms a draft. Apply without publication by '+applicant,async ({page,context})=>{
  const model = school();
  try {
    const teacher = await open(page,model,staff);
    await expect(page.locator('main')).not.toContainText('Math');
    await page.getByLabel('SMC sponsor').selectOption(duty.email);
    await teacher.click('Request planning access');
    await expect(page.locator('main')).toContainText('pending');
    const other = await context.newPage();
    const officer = await open(other,model,duty);
    await officer.click('Approve');
    await expect(other.getByRole('dialog')).toContainText('apply a plan to Roster');
    await expect(other.getByRole('dialog')).toContainText('cancel conflicting venue bookings');
    await other.getByLabel('Comment, optional').fill('Check hall use');
    await officer.accept('Approve access');
    await expect(other.locator('main')).toContainText('approved');
    await teacher.click('Refresh plan');
    await expect(page.locator('main')).toContainText('Check hall use');
    await startInManagement(page);
    await teacher.edit('Art');
    await teacher.click('Undo');
    await expect(page.getByRole('button',{name:'Math · 4A · Room'})).toBeVisible();
    await teacher.click('Redo');
    await teacher.click('Preview draft');
    await expect(page.getByRole('table',{name:'Changes to the saved plan'})).toContainText('Art');
    await teacher.click('Save draft');
    await teacher.click('Confirm plan');
    await expect(page.getByRole('dialog')).toContainText('for '+date+' as version 2');
    await expect(page.getByRole('dialog')).toContainText('records agreement only');
    await teacher.accept('Confirm plan');
    await expect(page.locator('main')).toContainText('Confirmed v2');
    await expect(page.getByRole('button',{name:'Apply to Roster'})).toBeEnabled();
    await expect(page.getByRole('button',{name:'Rename',exact:true})).toHaveCount(0);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    if (applicant==='officer') {
      await teacher.click('Finish editing');
      await expect(page.locator('main')).toContainText('Editing finished.');
      await officer.click('Refresh plan');
      await expect(other.locator('main')).toContainText('Confirmed v2');
      await officer.click('Start editing');
    }
    const caller=applicant==='teacher' ? teacher : officer;
    const active=applicant==='teacher' ? page : other;
    await caller.click('Apply to Roster');
    if (applicant==='teacher') await expect(active.getByRole('dialog')).toContainText('only this plan');
    await expect(active.getByRole('dialog')).toContainText('All Roster users will see it immediately');
    await expect(active.locator('dialog[open]')).toContainText('No confirmed venue bookings would be cancelled for version 2');
    await caller.accept('Apply to Roster');
    await expect(active.locator('main')).toContainText('Applied v2');
    await expect(active.getByRole('list',{name:'Plan stages for '+date})).toContainText('Visible v2');
    const reader=model.request({email:'reader@gsps.edu.sg',role:'user'},'timetable',{date});
    expect(reader.appliedVersion).toBe(2);
    expect(reader.day.lessons[0].subject).toBe('Art');
    expect(model.read().days[date].lessons[0].subject).toBe('Art');
    expect(model.read().published).toEqual({});
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('One editor per date, stale token recovery, review of previous lessons and rollback as a draft',async ({page,context})=>{
  const model = school();
  try {
    const first = await open(page,model,admin);
    await startInManagement(page);
    await first.edit('Drama');
    const second = await context.newPage();
    await open(second,model,admin);
    await expect(second.locator('main')).toContainText('is editing');
    await expect(second.getByRole('button',{name:'Start editing'})).toHaveCount(0);
    model.db.exec('DELETE FROM stapler_locks');
    await first.click('Preview draft');
    await expect(page.getByRole('alert')).toContainText('expired');
    await expect(page.locator('main')).toContainText('Drama');
    await first.click('Start editing');
    await first.click('Preview draft');
    await first.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const reviews=[];
    second.on('request',r=>{if(r.url().endsWith('/api/stapler')) reviews.push(r.postDataJSON().action);});
    const view=name=>second.getByRole('button',{name,exact:true}).click();
    await view('Refresh plan');
    await expect(second.locator('main')).toContainText('Version 1');
    await view('History');
    await view('Inspect v0');
    const dialog=second.getByRole('dialog',{name:'Saved revision 0'});
    await expect(dialog.getByRole('table',{name:'Changes from current plan'})).toContainText('Math');
    await expect(dialog.getByRole('button',{name:'Restore as draft'})).toHaveCount(0);
    await view('Close');
    expect(reviews).toEqual(['read','reviewHistory']);
    await first.click('History');
    await first.click('Review v0');
    await expect(page.getByRole('table',{name:'Restore version 0'})).toContainText('Math');
    await first.click('Restore as draft');
    await first.accept('Restore as draft');
    await expect(page.locator('main')).toContainText('Restored as draft · Version 2');
    await first.click('Teachers');
    await expect(page.locator('main')).toContainText('Math');
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('An interrupted save never claims success or blindly retries a committed draft',async ({page})=>{
  const model = school();
  try {
    const editor = await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await editor.click('Preview draft');
    model.dropNextSave = true;
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await expect(page.locator('main')).not.toContainText('Saved draft');
    await editor.click('Refresh plan');
    await expect(page.locator('main')).toContainText('Version 1');
    expect(model.request(admin,'stapler',{date,action:'read'}).history).toHaveLength(2);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Standalone STAPLER starts blank, exports one full day, then copies a confirmed version independently',async ({page,context})=>{
  const model=school(), day='2099-01-06', target='2099-01-07';
  model.db.prepare('INSERT INTO publications VALUES (?)').run(JSON.stringify({
    revision:4,teachers:['Ann','Bernard'].map((ttbName,i)=>({id:'source_'+i,staffId:'staff_'+i,ttbName,status:'Deploy'})),
  }));
  try {
    const editor=await open(page,model,admin,day);
    await editor.click('Start blank');
    const review = page.getByRole('dialog', {name:'Start blank plan'});
    await expect(review).toContainText(day);
    await expect(review.getByLabel('After starting')).toHaveValue('planner');
    await page.keyboard.press('Escape');
    expect(model.request(admin,'stapler',{date:day,action:'read'}).initialised).toBe(false);
    await editor.click('Start blank');
    await review.getByLabel('After starting').selectOption('management');
    await editor.accept('Start blank plan');
    await expect(page.locator('main')).toContainText('This plan belongs to '+day);
    await expect(page.locator('main')).not.toContainText('Math');
    await editor.click('Add lesson');
    const panel=page.getByRole('dialog');
    await panel.getByLabel('Add teacher').selectOption({label:'Ann'});
    await panel.getByLabel('Class / TG').fill('3G');
    await panel.getByLabel('Subject').fill('Coding');
    await panel.getByLabel('Venue').fill('Lab');
    await panel.getByLabel('Periods').fill('1,3');
    await editor.accept('Update draft');
    await page.getByLabel('Find a teacher').fill('Bernard');
    await expect(page.getByRole('table',{name:'Teachers timetable'})).not.toContainText('Coding');
    await expect(page.getByRole('table',{name:'Classes timetable'})).toContainText('Coding');
    const pending=page.waitForEvent('download');
    await page.getByText('Files',{exact:true}).click();
    await editor.click('Export day to Excel');
    const xlsx=await pending;
    expect(xlsx.suggestedFilename()).toBe('GSiS STAPLER '+day+'.xlsx');
    const {default:ExcelJS}=await import('exceljs');
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load(await readFile(await xlsx.path()));
    expect(workbook.worksheets.map(sheet=>sheet.name)).toEqual(['Plan','Teachers','Classes']);
    const sheet=workbook.getWorksheet('Teachers');
    expect(sheet.pageSetup.printArea).toBe('A1:S'+sheet.rowCount);
    expect(sheet.pageSetup.printTitlesColumn).toBe('A:B');
    expect(sheet.pageSetup.printTitlesRow).toBe('1:2');
    const rows=workbook.getWorksheet('Plan').getSheetValues();
    expect(rows[1][1]).toContain('Unsaved draft');
    expect(rows[3].slice(1)).toEqual([day,1,'3G','Coding','Lab','Ann','Active']);
    expect(rows[4].slice(1)).toEqual([day,3,'3G','Coding','Lab','Ann','Active']);
    for (const sheet of workbook.worksheets) {
      const content=JSON.stringify(sheet.getSheetValues());
      expect(content).not.toMatch(/2099-01-05|2099-01-07|Alex|Math|private_|source_|staff_/);
      expect(content).toContain(day);
    }
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Confirm plan');
    await editor.accept('Confirm plan');
    await expect(page.locator('main')).toContainText('Confirmed v2');
    const second=await context.newPage();
    const copy=await open(second,model,admin,target);
    await copy.click('Copy a confirmed day');
    await expect(second.getByRole('dialog')).toContainText(day+' · v2');
    await expect(second.getByLabel('After starting')).toHaveValue('planner');
    const confirm=second.getByRole('dialog',{name:'Copy a confirmed day'});
    await confirm.getByRole('button',{name:'Start with copy'}).click();
    await expect(confirm).toHaveCount(0);
    const frame=second.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Coding');
    await frame.getByRole('button',{name:'Plan management'}).click();
    await expect(second.locator('main')).toContainText('This plan belongs to '+target);
    await expect(second.locator('main')).toContainText('Coding');
    await expect(second.locator('main')).not.toContainText('Confirmed v2');
    expect(Object.keys(model.read().days)).toEqual([date]);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('A phone shows booking impact on the saved draft and requires a deliberate cancellation review',async ({page})=>{
  const model=school();
  try {
    const room={id:crypto.randomUUID(),unit:'B1-01',name:'Lab',enabled:true,owners:[]};
    const booking={id:crypto.randomUUID(),kind:'Booking',date,room:room.id,from:'08:00',to:'08:30',
      owner:'holder@gsps.edu.sg',purpose:'Private booking',size:2,status:'Confirmed'};
    model.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({venues:[room]}));
    model.sql.exec("INSERT INTO suite_documents VALUES('venues',1,?)",JSON.stringify({rooms:[room],bookings:[booking]}));
    const status=()=>JSON.parse(model.sql.exec("SELECT data FROM suite_documents WHERE module='venues'")[0].data).bookings[0].status;
    const plan=model.request(admin,'stapler',{date,action:'acquire',revision:0,version:0,copyLessons:true});
    const saved=model.request(admin,'stapler',{date,action:'save',token:plan.token,version:0,
      lessons:[{...plan.lessons[0],venue:'Lab',periods:'2'}]});
    expect(saved.venueImpact.count).toBe(1);
    model.request(admin,'stapler',{date,action:'release',token:plan.token,version:1});
    await page.setViewportSize({width:390,height:844});
    const editor=await open(page,model,duty);
    await expect(page.locator('main')).toContainText('Applying version 1 will cancel 1 confirmed venue booking');
    await expect(page.locator('main')).not.toContainText(/Private booking|holder@/);
    expect(model.sql.exec('SELECT * FROM stapler_locks')).toHaveLength(0);
    await editor.click('Start editing');
    await editor.click('Confirm plan');
    await editor.accept('Confirm plan');
    await editor.click('Apply to Roster');
    const panel=page.getByRole('dialog');
    await expect(panel).toContainText('Applying version 2 will cancel 1 confirmed venue booking');
    await panel.getByRole('button',{name:'Apply to Roster'}).click();
    await expect(panel).toBeVisible();
    expect(status()).toBe('Confirmed');
    await panel.getByRole('checkbox',{name:/I reviewed the bookings/}).check();
    await editor.accept('Apply to Roster');
    await expect(page.locator('main')).toContainText('Applied v2');
    expect(status()).toBe('Cancelled');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Shared STAPLER reviews matching class and room periods without blocking a shared lesson',async ({page})=>{
  const model = school();
  try {
    const editor = await open(page,model,admin);
    await startInManagement(page);
    await editor.click('Add lesson');
    const panel = page.getByRole('dialog');
    await panel.getByLabel('Add teacher').selectOption({label:'Beta'});
    await panel.getByLabel('Class / TG').fill('4a');
    await panel.getByLabel('Subject').fill('Science');
    await panel.getByLabel('Venue').fill('room');
    await panel.getByLabel('Periods').fill('0-2,4');
    await editor.accept('Update draft');
    await editor.click('Preview draft');
    const review = page.getByRole('table',{name:'Possible overlaps'});
    await expect(review.getByRole('row')).toHaveCount(3);
    await expect(review).toContainText('Class / TG · 4A');
    await expect(review).toContainText('Room · Room');
    await expect(review).toContainText('P0');
    await expect(review).not.toContainText('P1');
    await editor.click('Undo');
    await expect(review).toHaveCount(0);
    await editor.click('Redo');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Confirm plan');
    await editor.accept('Confirm plan');
    await editor.click('Apply to Roster');
    await expect(panel.getByRole('table',{name:'Possible overlaps'})).toBeVisible();
    await editor.accept('Apply to Roster');
    await expect(page.locator('main')).toContainText('Applied v2');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Team teaching, suspended lessons, split groups and blank rooms do not create false overlaps',async ({page})=>{
  const model = school([
    {id:'team',periods:'1-2',className:'4A + 4B',subject:'PE',venue:'Hall',teachers:['private_Alex','private_Beta']},
    {id:'paused',periods:'0',className:'4A',subject:'Art',venue:'Room',teachers:['private_Beta'],suspended:true},
    {id:'one',periods:'3',className:'4A G1',subject:'EL',venue:'',teachers:['private_Alex']},
    {id:'two',periods:'3',className:'4A G2',subject:'EL',venue:'',teachers:['private_Beta']},
  ]);
  try {
    const editor = await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Art');
    await editor.click('Preview draft');
    await expect(page.getByRole('button',{name:'Save draft'})).toBeVisible();
    await expect(page.getByRole('table',{name:'Possible overlaps'})).toHaveCount(0);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Find a suspension date on a phone without opening a plan or taking a lock',async({page})=>{
  const model=school(), calls=[];
  try {
    await page.setViewportSize({width:360,height:780});
    const dated=Array.from({length:12},(_,i)=>({
      date:'2099-01-'+String(16-i).padStart(2,'0'),name:'Assembly '+i,
      initialised:true,version:5,confirmedVersion:4,appliedVersion:3,
      editing:i===11,canEdit:true,canApply:true
    }));
    model.request=(user,action,body)=>{
      calls.push(body.action);
      return {today:date,dates:dated,revision:0};
    };
    const {click}=await open(page,model,admin,date,true);
    const panel=page.locator('.stapler-dates');
    const row=panel.locator('tbody tr').filter({hasText:'Assembly 11'});
    await click('Show selected date');
    await expect(row.locator('time')).toBeFocused();
    await expect(row.locator('time')).toBeInViewport();
    await expect(row.getByRole('button',{name:'Preview STAPLER'})).toBeInViewport();
    await expect(row.getByText('Editing',{exact:true})).toBeVisible();
    await expect(row).toContainText('In use');
    await expect(row).toContainText('Confirmed · revision 4');
    await expect(row).toContainText('Applied · revision 3');
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const field=page.getByLabel('Suspension date',{exact:true});
    await field.fill('2099-01-20');
    await expect(page.getByRole('button',{name:'Show selected date'})).toHaveCount(0);
    await field.fill(dated[2].date);
    await click('Show selected date');
    await expect(panel.locator('time').nth(2)).toBeFocused();
    await page.setViewportSize({width:1366,height:800});
    await expect(row.getByText('Editing',{exact:true})).toBeHidden();
    expect(calls).toEqual(['dates']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Shared STAPLER lists suspension dates, copies one baseline and reopens the same independent plan',async ({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    const openPlan=page.getByRole('button',{name:'Open plan',exact:true});
    await expect(page.getByLabel('Suspension date',{exact:true})).toHaveValue(date);
    await expect(page.locator('main')).toContainText('No suspension dates are available');
    await expect(openPlan).toHaveCount(0);
    await editor.click('Add new suspension date');
    await expect(page.locator('main')).toContainText('Choose a starting point for '+date);
    await startInManagement(page);
    await expect(page.locator('main')).toContainText('This plan belongs to '+date);
    await page.getByText('Plan settings',{exact:true}).click();
    await editor.click('Rename');
    await page.getByLabel('Plan name').fill('Sports Day');
    await editor.accept('Save name');
    await expect(page.locator('main')).toContainText('Plan name saved.');
    await editor.click('Back to dates');
    await expect(page.locator('.stapler-dates tbody strong')).toHaveText('Sports Day');
    await expect(page.locator('main')).toContainText('Dates checked just now.');
    await expect(openPlan).toHaveCount(1);
    await expect(page.locator('main')).not.toContainText('Math');
    await openPlan.click();
    await expect(page.locator('main')).toContainText('This plan belongs to '+date);
    await expect(page.locator('main')).toContainText('Math');
    await expect(page.getByRole('button',{name:'Start editing'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Copy these lessons once'})).toHaveCount(0);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Create blank standalone plan confirms a different date and leaves live Roster untouched on a phone',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  const model=school(), target='2099-01-06';
  model.db.prepare('INSERT INTO publications VALUES (?)').run(JSON.stringify({
    revision:4,teachers:[{id:'source_1',staffId:'staff_1',ttbName:'Ann',status:'Deploy'}],
  }));
  try {
    const editor=await open(page,model,admin,date,true);
    const dates=()=>model.request(admin,'stapler',{action:'dates',date}).dates.map(row=>row.date);
    await page.getByLabel('Suspension date',{exact:true}).fill(target);
    await editor.click('Create blank standalone plan');
    const dialog=page.getByRole('dialog');
    await expect(dialog).toContainText(target);
    expect(dates()).toEqual([]);
    await expect(dialog.getByLabel('After starting')).toHaveValue('planner');
    await dialog.getByRole('button',{name:'Create plan'}).click();
    await expect(page.getByRole('dialog',{name:'Create blank standalone plan'})).toHaveCount(0);
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Ann');
    await frame.getByRole('button',{name:'Plan management'}).click();
    await expect(page.locator('main')).toContainText('This plan belongs to '+target);
    await expect(page.locator('main')).not.toContainText('Math');
    expect(dates()).toEqual([target]);
    await editor.click('Back to dates');
    const openPlan=page.getByRole('button',{name:'Open plan',exact:true});
    await expect(openPlan).toHaveCount(1);
    await expect(page.locator('.stapler-dates time')).toHaveAttribute('datetime',target);
    await expect(page.getByLabel('Suspension date',{exact:true})).toHaveValue(target);
    await openPlan.click();
    await expect(page.locator('main')).toContainText('This plan belongs to '+target);
    expect(Object.keys(model.read().days)).toEqual([date]);
    expect(model.read().published).toEqual({});
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Refresh dates picks up a plan made elsewhere without exposing lessons in the list',async ({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    const openPlan=page.getByRole('button',{name:'Open plan',exact:true});
    await expect(page.getByRole('button',{name:'Add new suspension date'})).toBeEnabled();
    await expect(openPlan).toHaveCount(0);
    const run=body=>model.request(admin,'stapler',{date,...body});
    const {version,revision}=run({action:'read'});
    const {token}=run({action:'acquire',copyLessons:true,version,revision});
    run({action:'release',token});
    await editor.click('Refresh dates');
    await expect(openPlan).toHaveCount(1);
    await expect(page.locator('main')).not.toContainText('Math');
    await openPlan.click();
    await expect(page.locator('main')).toContainText('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Seek SMC sponsor opens the date specific request without sharing plan details',async ({page})=>{
  const model=school();
  try {
    const teacher=await open(page,model,staff,date,true);
    await expect(page.getByRole('button',{name:'Create blank standalone plan'})).toHaveCount(0);
    await teacher.click('Seek SMC sponsor');
    await page.getByLabel('SMC sponsor').selectOption(duty.email);
    await teacher.click('Request planning access');
    await expect(page.locator('main')).toContainText('pending');
    await teacher.click('Back to dates');
    await expect(page.locator('.stapler-dates tbody')).toContainText('Access requested');
    await expect(page.getByRole('button',{name:'Seek SMC sponsor'})).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Home leads to a recoverable date and an undoable Card Pit',async ({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await editor.click('Math · 4A · Room');
    await editor.click('Edit selected');
    await editor.accept('Move to Card Pit');
    await expect(page.getByText('Card Pit (1)',{exact:true})).toBeVisible();
    await editor.click('Undo');
    await expect(page.getByText('Card Pit (0)',{exact:true})).toBeVisible();
    await editor.click('Edit multiple cards');
    await page.getByRole('dialog').getByLabel('Period',{exact:true}).selectOption('0');
    await editor.accept('Update draft');
    await expect(page.getByRole('table',{name:'Teachers timetable'}).getByRole('button',{name:/Math.*Suspended/})).toBeVisible();
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Back to dates');
    await editor.click('Reset plan');
    await editor.accept('Reset plan');
    await page.getByText('Reset history (1)',{exact:true}).click();
    await expect(page.locator('main')).toContainText('Revision 1 · Draft');
    await editor.click('Preview revision 1');
    const revision=page.getByRole('dialog');
    await expect(revision).toContainText('Math');
    await expect(revision).toContainText('Current plan · 0 cards');
    await revision.getByText('Inspect saved grids and cards').click();
    await expect(revision.getByRole('table',{name:'Saved Teachers'})).toContainText('Math');
    await expect(revision.getByRole('table',{name:'Saved Classes'})).toContainText('4A');
    const recoveries=[];
    page.on('request',request=>{
      if(request.url().endsWith('/api/stapler') && request.postDataJSON().action==='recoverPlan')
        recoveries.push(request.postDataJSON());
    });
    const restore=revision.getByRole('button',{name:'Restore revision'});
    await expect(restore).toBeDisabled();
    const review=revision.getByLabel(/I reviewed revision 1/);
    await review.check();
    await expect(restore).toBeEnabled();
    const search=revision.getByLabel('Find in saved revision');
    await search.fill('Alex');
    await search.press('Enter');
    await expect(search).toBeFocused();
    await expect(revision).toBeVisible();
    expect(model.request(admin,'stapler',{date,action:'read'}).lessons).toEqual([]);
    await revision.getByLabel('Saved view').selectOption('Classes');
    const grid=revision.getByRole('table',{name:'Saved Classes'});
    await expect(grid).toContainText('4A');
    await revision.getByLabel('Find in saved revision').fill('Other subject');
    await expect(revision).toContainText('No matching rows');
    await revision.getByLabel('Find in saved revision').fill('Ａlex');
    await expect(grid).toContainText('Math');
    await revision.getByLabel('Saved view').selectOption('Card Pit');
    await expect(revision).toContainText('No matching rows');
    await expect(revision.getByRole('button',{name:'Restore revision'})).toBeEnabled();
    expect(recoveries).toHaveLength(0);
    await editor.accept('Restore revision');
    expect(recoveries).toMatchObject([{reviewedArchive:true,targetVersion:1,version:2}]);
    await editor.click('Delete plan');
    await editor.accept('Delete plan');
    await expect(page.getByRole('button',{name:'Add new suspension date'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Create blank standalone plan'})).toHaveCount(0);
    await editor.click('Show deleted plans');
    await expect(page.getByText('Deleted plans (1)',{exact:true})).toBeFocused();
    await editor.click('Restore plan');
    await editor.accept('Restore plan');
    await editor.click('Open plan');
    await expect(page.locator('main')).toContainText('Math');
    expect(model.read().days[date].lessons[0].suspended).toBeFalsy();
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Both panes support click, keyboard, drag, Pit, aligned scroll and recess without applying a draft',async ({page})=>{
  const model=school();
  model.delayAcquire=true;
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    // Both grids also exist in the read only preview while the lease is in flight.
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const cell=(table,name)=>table.getByRole('cell',{name,exact:true});
    await expect(teachers).toBeVisible();
    await expect(classes).toBeVisible();
    const bar=page.getByRole('separator',{name:/Resize teacher/});
    await editor.click('Expand grids');
    await expect(page.locator('.stapler-board')).toHaveClass(/expanded/);
    const expanded=page.getByRole('dialog',{name:'Expanded timetables'});
    await expect(expanded).toBeVisible();
    await cell(teachers,'Alex P0').getByRole('button').click();
    await page.keyboard.press('Escape');
    await expect(expanded).toBeVisible();
    await expect(expanded.getByRole('button',{name:'Cancel move'})).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('.stapler-board')).not.toHaveClass(/expanded/);
    await expect(page.getByRole('button',{name:'Expand grids'})).toBeFocused();
    await bar.press('ArrowDown');
    await expect(bar).toHaveAttribute('aria-valuenow','55');
    await cell(teachers,'Alex P0').getByRole('button').click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(cell(teachers,'Beta P1')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cell(classes,'4A P1')).toContainText('Beta');
    // Align the workspace first. If Chromium scrolls a tall Pit into view
    // after pointerdown, the card can leave the pointer before dragstart.
    const pit=page.locator('.stapler-bin');
    const card=cell(classes,'4A P1').getByRole('button');
    await pit.evaluate(el=>el.scrollIntoView({block:'end',behavior:'instant'}));
    await expect(card).toBeInViewport({ratio:1});
    await card.dragTo(pit);
    await expect(page.getByText('Card Pit (1)',{exact:true})).toBeVisible();
    await page.locator('.stapler-bin [data-card]').click();
    await cell(teachers,'Alex P0').click();
    await expect(cell(classes,'4A P0')).toContainText('Alex');
    await editor.click('Manage recess');
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('4A').check();
    await dialog.getByLabel('From period').selectOption('1');
    await editor.accept('Add recess');
    await cell(classes,'4A P1').getByRole('button').click();
    await cell(classes,'4A P0').click({position:{x:1,y:1}});
    await expect(cell(classes,'4A P0')).toContainText('Recess');
    await expect(cell(teachers,'Alex P1')).toContainText('Math');
    const grids=page.locator('.stapler-pane .table-scroll');
    await grids.first().evaluate(el=>el.scrollLeft=300);
    await expect.poll(()=>grids.last().evaluate(el=>el.scrollLeft)).toBe(300);
    await page.setViewportSize({width:360,height:800});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Both');
    await expect(cell(classes,'4A P0')).toContainText('Recess');
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('An administrator checks the editor before releasing an abandoned lock from suspension dates',async({page})=>{
  const model=school();
  try {
    model.request(duty,'stapler',{date,action:'acquire',version:0,revision:0,copyLessons:true});
    const editor=await open(page,model,admin,date,true);
    await expect(page.locator('main')).not.toContainText(duty.email);
    await editor.click('Release abandoned lock');
    await expect(page.getByRole('dialog')).toContainText(duty.email);
    await editor.accept('Cancel');
    await editor.click('Release abandoned lock');
    await editor.accept('Release lock');
    await expect(page.locator('.stapler-dates tbody')).toContainText('Available');
    await editor.click('Open plan');
    await editor.click('Start editing');
    await expect(page.locator('main')).toContainText('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Editing the last parked lesson keeps its class row and allows a new period by click',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await editor.click('Math · 4A · Room');
    await editor.click('Send to Pit');
    const slot=page.getByRole('cell',{name:'4A P3',exact:true});
    await expect(slot).toBeVisible();
    const card=page.locator('.stapler-bin [data-card]');
    await card.click();
    await editor.click('Edit selected');
    const dialog=page.getByRole('dialog');
    await expect(dialog.getByLabel('Placement')).toHaveValue('pit');
    await dialog.getByLabel('Periods',{exact:true}).fill('');
    await dialog.getByLabel('Subject').fill('Art');
    await editor.accept('Update draft');
    await expect(card).toContainText('Art');
    await card.click();
    await slot.click();
    await expect(slot).toContainText('Art');
    await expect(card).toHaveCount(0);
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A reloaded planner compares unsaved work in a fresh view and must acquire editing again',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Private Arts');
    const retained=()=>page.evaluate(()=>JSON.stringify(sessionStorage));
    await expect.poll(retained).toContain('gsis.stapler.recovery');
    expect(await retained()).not.toContain(model.tabKey);
    expect(await retained()).not.toMatch(/Private Arts|Alex|@gsps/);
    await editor.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    page.once('dialog',d=>d.accept());
    const again=await open(page,model,admin);
    await expect(page.locator('main')).toContainText('Recovered unsaved edits');
    await expect(page.getByRole('table',{name:'Online versus your draft'})).toContainText('Private Arts');
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await again.click('Start editing');
    await again.click('Use my draft');
    await again.accept('Use my draft');
    await again.click('Preview draft');
    await again.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    await expect.poll(retained).not.toContain('gsis.stapler.recovery');
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Review combined cover, remove to the Pit, undo, save and reopen with the original period intact',async({page})=>{
  const model=school();
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const lesson=plan.lessons[0], beta=plan.staff.find(p=>p.name==='Beta');
    const saved=act('save',{version:0,token:plan.token,lessons:[
      {...lesson,teachers:[beta.id],coverFor:lesson.teachers,coverRefs:[{period:0,displaced:'own'}]},
      {...lesson,id:'own',teachers:[beta.id],pit:true,subject:'Art',className:'5B'},
    ]});
    act('release',{version:saved.version,token:plan.token});
    const editor=await open(page,model,admin);
    await editor.click('Start editing');
    const displaced=page.locator('.stapler-pit').getByRole('button',{name:/Art.*Displaced by cover for Alex.*Math/});
    await displaced.click();
    await editor.click('Edit selected');
    const dialog=page.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName('Review existing relief');
    await expect(dialog).toContainText('Original lesson · Alex · P0 · 4A · Math');
    await expect(dialog).toContainText('Displaced lesson in Card Pit · Beta · P0 · 5B · Art');
    await dialog.getByRole('combobox').selectOption('remove');
    await expect(dialog.getByRole('status')).toContainText('Beta moves to Card Pit');
    await expect(dialog.getByRole('status')).toContainText('Return Art to Beta at P0');
    await editor.accept('Update draft');
    const cell=name=>page.getByRole('cell',{name:name+' P0',exact:true});
    await expect(cell('Alex')).toContainText('Math');
    await expect(cell('Beta')).toContainText('Art');
    await editor.click('Undo');
    await expect(cell('Beta')).toContainText('For Alex');
    await editor.click('Redo');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const {lessons}=act('read');
    const parked=lessons.find(row=>row.pit);
    expect(parked.teachers).toEqual([beta.id]);
    await editor.click('Both');
    await expect(page.locator('.stapler-pit')).toContainText('Cover for Alex');
    expect(parked.coverRefs).toEqual([{period:0,original:lessons.find(r=>!r.pit && r.subject==='Math').id}]);
    await editor.click('Review existing relief');
    await expect(dialog).toContainText('Card Pit · 4A · Math');
    await expect(dialog).toContainText('On timetable');
    await editor.accept('Cancel');
    expect(model.read().days[date].lessons[0].teachers).toEqual(['private_Alex']);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Reopen existing relief and restore the original without changing operational duties',async({page})=>{
  const model=school();
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const lesson=plan.lessons[0], beta=plan.staff.find(p=>p.name==='Beta');
    const saved=act('save',{version:0,token:plan.token,lessons:[
      {...lesson,teachers:[beta.id],coverFor:lesson.teachers},
    ]});
    act('release',{version:saved.version,token:plan.token});
    const editor=await open(page,model,admin);
    await editor.click('Start editing');
    await expect(page.getByRole('table',{name:'Teachers timetable'})).toContainText('For Alex');
    await editor.click('Review existing relief');
    const dialog=page.getByRole('dialog');
    await expect(dialog).toContainText('Beta for Alex');
    await dialog.getByRole('combobox').selectOption('restore');
    await editor.accept('Update draft');
    await expect(page.getByRole('cell',{name:'Alex P0',exact:true})).toContainText('Math');
    await editor.click('Undo');
    await expect(page.getByRole('cell',{name:'Beta P0',exact:true})).toContainText('For Alex');
    await editor.click('Redo');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    expect(act('read').lessons[0].coverFor).toBeUndefined();
    expect(model.read().days[date].lessons[0].teachers).toEqual(['private_Alex']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('An empty custom class can receive a card, change name and return its card to the Pit',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const manage=async(action,name)=>{
      await page.getByText('Plan settings',{exact:true}).click();
      await editor.click('Plan classes');
      const dialog=page.getByRole('dialog');
      await dialog.getByLabel('Class action').selectOption(action);
      if (name) await dialog.getByLabel('Class name').fill(name);
      await editor.accept('Save class revision');
    };
    await manage('add','4B');
    const cell=label=>classes.getByRole('cell',{name:label,exact:true});
    await expect(cell('4B P1')).toBeVisible();
    await cell('4A P0').getByRole('button').click();
    await cell('4B P1').click();
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Both');
    await manage('rename','4C');
    await expect(cell('4C P1')).toContainText('Math');
    await manage('delete');
    await expect(page.getByText('Card Pit (1)',{exact:true})).toBeVisible();
    await expect(cell('4C P1')).toHaveCount(0);
    expect(model.read().days[date].lessons[0].className).toBe('4A');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Import a legacy class list, suspend one member of a shared lesson and reopen the saved draft',async({page})=>{
  const {default:legacy}=await import('../../shared/roster-stapler.js');
  const periods=Array.from({length:17},(_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  let plan=legacy.createStandalone({date,periods,endOfDayMinutes:930});
  for (const command of [{type:'addTeacher',teacher:{staffId:'a',name:'Alex'}},
    ...['4A','Band','Empty'].map(name=>({type:'addClass',class:{id:name,name}})),
    {type:'addTile',tile:{teacherId:'a',classIds:['4A','Band'],group:'Blue',subject:'Music',venue:'Hall'}}])
    plan=legacy.apply(plan,command);
  plan=legacy.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:2});
  const model=school();
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await editor.click('Import JSON');
    const dialog=page.getByRole('dialog');
    const buffer=Buffer.from(JSON.stringify({schema:2,date,plan}));
    await dialog.getByLabel('Recovery JSON').setInputFiles({name:'plan.json',mimeType:'application/json',buffer});
    // Classic addTeacher creates a guest. A name alone must never attach
    // this file to a permanent teacher before the manager reviews it.
    await expect(dialog).toContainText('The file marks this as an added teacher');
    await expect(dialog).not.toContainText('Custom classes · 4A, Band, Empty');
    const target=dialog.getByLabel('Teacher in this plan');
    await expect(target).toHaveValue('');
    await target.selectOption({label:'Alex · Row 1 · Possible match'});
    await expect(dialog).toContainText('File row 1 · Alex → Alex');
    await expect(dialog).toContainText('Custom classes · 4A, Band, Empty');
    await dialog.getByRole('checkbox').check();
    await editor.accept('Replace draft');
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const cell=name=>classes.getByRole('cell',{name:name+' P2',exact:true});
    for (const name of ['4A','Band']) await expect(cell(name)).toContainText('Blue');
    await expect(cell('Empty')).toBeVisible();
    await editor.click('Undo');
    await expect(cell('Empty')).toHaveCount(0);
    await editor.click('Redo');
    await editor.click('Manage recess');
    await expect(dialog.getByLabel('Empty')).toBeVisible();
    await editor.accept('Cancel');
    await editor.click('Suspend teacher or class');
    await dialog.getByLabel('Target').selectOption('class');
    await expect(dialog.getByLabel('Name').locator('option',{hasText:'Empty'})).toHaveCount(1);
    await dialog.getByLabel('Name').selectOption('4A');
    await dialog.getByLabel('From period').selectOption('2');
    await dialog.getByLabel('Through period').selectOption('2');
    await dialog.getByLabel('Reason').fill('Assembly');
    await editor.accept('Suspend in draft');
    await expect(cell('4A')).toContainText('Assembly');
    await expect(cell('Band')).not.toContainText('Music');
    await expect(page.locator('.stapler-bin')).toContainText('4A, Band · Blue');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    await editor.click('Refresh plan');
    await editor.click('Both');
    await expect(cell('Empty')).toBeVisible();
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.customClasses).toEqual(['4A','Band','Empty']);
    expect(saved.lessons.find(l=>l.pit).className).toBe('4A, Band · Blue');
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Both grids mark original periods without creating active cards or changing the duty day',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const c=(type,name)=>page.getByRole('table',{name:type+' timetable'}).getByRole('cell',{name,exact:true});
    await c('Teachers','Alex P0').getByRole('button').click();
    await c('Teachers','Beta P1').click();
    await editor.click('Compare day timetable');
    for (const original of [c('Teachers','Alex P0'),c('Classes','4A P0')]) {
      await expect(original).toContainText('Was · Math');
      await expect(original.getByRole('button')).toHaveCount(0);
    }
    await expect(c('Classes','4A P1')).toContainText('Beta');
    await editor.click('Expand grids');
    await editor.click('Compare day timetable');
    await expect(page.locator('.stapler-original')).toHaveCount(0);
    await expect(page.getByRole('dialog',{name:'Expanded timetables'})).toBeVisible();
    await editor.click('Return to plan');
    await editor.click('Undo');
    await editor.click('Compare day timetable');
    await expect(page.getByText('No earlier periods replaced.')).toBeVisible();
    expect(model.read().days[date].lessons[0].teachers).toEqual(['private_Alex']);
  } finally { model.db.close(); }
});

test('edit selected periods, preview the count and undo as a single action',async({page})=>{
  const model=school([{id:'range',teachers:['private_Alex'],className:'4A · Blue',subject:'Art',venue:'Lab',periods:'2-4'}]);
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await editor.click('Edit multiple cards');
    const d=page.getByRole('dialog');
    await d.getByLabel('Class / TG',{exact:true}).selectOption('4A');
    await d.getByLabel('Period',{exact:true}).selectOption('several');
    await d.getByLabel('Selected periods').fill('2,4');
    await d.getByLabel('Action',{exact:true}).selectOption('update');
    await d.getByLabel('New group').fill('Red');
    await expect(d.getByRole('status')).toContainText('2 changed · 0 created');
    await editor.accept('Update draft');
    const cell=p=>page.getByRole('table',{name:'Classes timetable'}).getByRole('cell',{name:'4A P'+p,exact:true});
    for (const p of [2,4]) await expect(cell(p)).toContainText('Red · Lab');
    await expect(cell(3)).toContainText('Blue · Lab');
    await editor.click('Undo');
    for (const p of [2,3,4]) await expect(cell(p)).toContainText('Blue · Lab');
    expect(model.read().days[date].lessons[1].periods).toBe('2-4');
  } finally { model.db.close(); }
});

test('phone planner keeps the grid within reach and secondary controls accessible',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    await expect(teachers).toBeVisible();
    expect(await teachers.evaluate(t=>t.getBoundingClientRect().top+window.scrollY)).toBeLessThan(700);
    const stages=page.getByText('Plan stages · Not applied',{exact:true});
    const size=await stages.boundingBox();
    expect(size.height).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeLessThan(55);
    await stages.click();
    await expect(page.getByRole('list',{name:'Plan stages for '+date})).toBeVisible();
    await stages.click();
    for (const [menu,control] of [['Edit cards','Edit multiple cards'],['Grid and absences','Refresh absences'],
        ['Plan tools','Refresh plan']]) {
      const link=page.getByText(menu,{exact:true});
      await link.click();
      await expect(page.getByRole('button',{name:control,exact:true})).toBeVisible();
      await link.click();
    }
    await editor.click('Expand grids');
    await expect(page.getByRole('dialog',{name:'Expanded timetables'})).toBeVisible();
    const original=teachers.getByRole('cell',{name:'Alex P0',exact:true});
    await original.getByRole('button').click();
    await expect(page.getByRole('button',{name:'Cancel move'})).toBeVisible();
    await editor.click('Cancel move');
    await editor.click('Return to plan');
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Editing a TG without a class keeps the group off the class grid through save',async({page})=>{
  const model=school([{id:'group',className:'5B',groupOnly:true,subject:'English',periods:'2',venue:'Hall',teachers:['private_Beta']}]);
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const teachingGroup=classes.getByRole('cell',{name:'5B P2',exact:true});
    await expect(classes.getByRole('cell',{name:'4A P0',exact:true})).toBeVisible();
    await expect(teachingGroup).toHaveCount(0);
    await editor.click('English · TG 5B · Hall');
    await editor.click('Edit selected');
    const dialog=page.getByRole('dialog');
    await expect(dialog.getByLabel('Teaching group only, no class')).toBeChecked();
    await dialog.getByLabel('Subject').fill('Reading');
    await editor.accept('Update draft');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await editor.click('Both');
    await expect(teachingGroup).toHaveCount(0);
    await editor.click('Reading · TG 5B · Hall');
    await editor.click('Edit selected');
    await dialog.getByLabel('Teaching group only, no class').uncheck();
    await editor.accept('Update draft');
    await expect(teachingGroup).toContainText('Reading');
    await editor.click('Undo');
    await expect(teachingGroup).toHaveCount(0);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Expanded grids keep editing controls, collapsed Card Pit and independent filters across undo',async ({page})=>{
  const model=school();
  try {
    await page.setViewportSize({width:1220,height:820});
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await editor.click('Expand grids');
    const screen=page.getByRole('dialog',{name:'Expanded timetables'});
    const pane=screen.locator('.stapler-panes');
    const pit=screen.locator('.stapler-pit');
    const width=(await pane.boundingBox()).width;
    await pit.locator('summary').click();
    await expect.poll(async()=>(await pane.boundingBox()).width).toBeGreaterThan(width+100);
    await screen.getByRole('searchbox',{name:'Find a teacher'}).fill('Alex');
    const lesson=screen.getByRole('table',{name:'Teachers timetable'}).getByRole('button',{name:/Math/});
    await lesson.dragTo(pit.locator('summary'));
    await expect(pit.locator('summary')).toHaveText('Card Pit (1)');
    await expect(pit).toHaveJSProperty('open',false);
    await editor.click('Undo');
    await expect(lesson).toBeVisible();
    await expect(screen.getByRole('searchbox',{name:'Find a teacher'})).toHaveValue('Alex');
    await expect(screen.getByRole('searchbox',{name:'Find a class'})).toHaveValue('');
    await editor.click('Redo');
    await expect(pit.locator('summary')).toHaveText('Card Pit (1)');
    await pit.locator('summary').click();
    await expect(pit.getByRole('button',{name:/Math/})).toBeVisible();
    await editor.click('Manage recess');
    const breaks=page.getByRole('dialog',{name:'Manage recess'});
    await expect(breaks).toBeVisible();
    await breaks.getByRole('button',{name:'Cancel'}).click();
    await expect(screen).toBeVisible();
    await editor.click('Return to plan');
    await expect(page.getByRole('button',{name:'Undo',exact:true})).toHaveCount(1);
    await editor.click('Undo');
    await expect(page.locator('.stapler-pit summary')).toHaveText('Card Pit (0)');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Divider scrolls both grids horizontally and the bottom handle retains workspace height',async ({page})=>{
  const model=school();
  try {
    await page.setViewportSize({width:1220,height:820});
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const bar=page.getByRole('separator',{name:/Resize teacher/});
    await bar.scrollIntoViewIfNeeded();
    const rect=await bar.boundingBox();
    const x=rect.x+rect.width/2, y=rect.y+rect.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x-135,y+4,{steps:5});
    await page.mouse.up();
    const offsets=()=>page.locator('.stapler-pane .table-scroll').evaluateAll(els=>els.map(e=>e.scrollLeft));
    await expect.poll(offsets).toEqual([135,135]);
    await expect(bar).toHaveAttribute('aria-valuenow','50');
    const size=page.getByRole('separator',{name:'Resize planner height'});
    const height=async()=>Math.round((await page.locator('.stapler-panes').boundingBox()).height);
    const start=await height();
    await size.press('ArrowDown');
    expect(await height()).toBe(start+100);
    await editor.click('Teachers');
    expect(await height()).toBe(start+100);
    await editor.click('Both');
    await expect.poll(offsets).toEqual([135,135]);
    await size.press('ArrowUp');
    expect(await height()).toBe(start);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Shared lesson keeps its second teacher and both classes when one teacher is suspended',async({page})=>{
  const model=school([{id:'music',periods:'2',subject:'Music',venue:'Hall',
    teachers:['private_Alex','private_Beta'],className:'4A/4B · Blue;4D'}]);
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const cell=name=>page.getByRole('cell',{name:name+' P2',exact:true});
    await expect(cell('4B')).toContainText('Alex, Beta');
    await expect(cell('4D')).toHaveCount(0);
    await editor.click('Suspend teacher or class');
    const d=page.getByRole('dialog',{name:'Suspend teacher or class'});
    await d.getByRole('combobox',{name:'Name',exact:true}).selectOption({label:'Alex'});
    await d.getByLabel('From period').selectOption('2');
    await d.getByLabel('Through period').selectOption('2');
    await d.getByLabel('Reason').fill('Visit');
    await editor.accept('Suspend in draft');
    await expect(cell('Alex')).toContainText('Visit');
    await expect(cell('Beta')).toContainText('Music');
    for (const name of ['4A','4B']) {
      await expect(cell(name)).toContainText('Beta · Blue;4D');
      await expect(cell(name)).not.toContainText('Alex');
    }
    await expect(page.locator('.stapler-pit [data-card]')).toContainText('Alex');
    await editor.click('Undo');
    await expect(cell('4B')).toContainText('Alex, Beta');
    await editor.click('Redo');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.lessons.filter(r=>r.subject==='Music').map(r=>r.teachers.length)).toEqual([1,1]);
    expect(model.read().days[date].lessons[1].teachers).toHaveLength(2);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Recover interrupted save, confirmation and application from fresh online evidence without replay',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await editor.click('Preview draft');
    model.interruptAfter='save';
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    page.once('dialog',d=>d.accept());
    const next=await open(page,model,admin);
    const host=page.locator('main');
    await expect(host).toContainText('Online version 1 matches the draft you tried to save.');
    await expect(host).not.toContainText('Unsaved edits');
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await next.click('Start editing');
    model.interruptAfter='confirm';
    await next.click('Confirm plan');
    await next.accept('Confirm plan');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await next.click('Refresh plan');
    await expect(host).toContainText('Online version 2 is confirmed.');
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    await next.click('Start editing');
    model.interruptAfter='apply';
    await next.click('Apply to Roster');
    await next.accept('Apply to Roster');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await open(page,model,admin);
    await expect(host).toContainText('Roster records version 2 as applied.');
    await expect(host).toContainText('No request was repeated.');
    expect(model.writes).toEqual(['save','confirm','apply']);
    expect(model.request(admin,'stapler',{date,action:'read'}).history).toHaveLength(3);
    expect(model.db.prepare('SELECT COUNT(*) AS n FROM stapler_applied').get().n).toBe(1);
    expect(model.read().days[date].lessons[0].subject).toBe('Music');
    expect(model.read().published).toEqual({});
    expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('gsis.stapler.recovery');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Compare earlier local drafts after an interrupted save and a later online edit without overwriting it',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await editor.click('Music · 4A · Room');
    await editor.click('Edit selected');
    await page.getByRole('dialog').getByLabel('Subject').fill('Drama');
    await editor.accept('Update draft');
    await editor.click('Preview draft');
    model.interruptBefore='save';
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    const other={email:'second@gsps.edu.sg',role:'admin'};
    const act=(action,data={})=>model.request(other,'stapler',{date,action,version:0,revision:0,...data});
    const {token,lessons}=act('acquire');
    act('save',{token,lessons:[{...lessons[0],subject:'Science'}]});
    act('release',{token});
    page.once('dialog',d=>d.accept());
    const next=await open(page,model,admin);
    await expect(page.locator('main')).toContainText('Could not verify the interrupted save from version 0');
    const comparison=page.getByRole('table',{name:'Online versus your draft'});
    await expect(comparison).toContainText('Science');
    await expect(comparison).toContainText('Drama');
    const select=page.getByLabel('Local draft',{exact:true});
    await select.selectOption({index:1});
    await expect(comparison).toContainText('Music');
    await expect(comparison).not.toContainText('Drama');
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await next.click('Start editing');
    await expect(comparison).toContainText('Music');
    await expect(page.getByRole('button',{name:'Use my draft'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Save draft'})).toHaveCount(0);
    await next.click('Discard edits');
    await next.accept('Discard edits');
    expect(model.writes).toEqual(['save']);
    expect(act('read').lessons[0].subject).toBe('Science');
    expect(act('read').version).toBe(1);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('gsis.stapler.recovery');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('A replacement account cannot see another editor’s recovery, even when the fixture reuses the tab key',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Private Art');
    await editor.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    await expect.poll(()=>page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
    page.once('dialog',d=>d.accept());
    const other=await open(page,model,{...admin,email:'second@gsps.edu.sg'});
    await expect(page.locator('main')).toContainText('could not be opened in this session');
    await other.click('Start editing');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Private Art');
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await other.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    await open(page,model,admin);
    await expect(page.getByRole('table',{name:'Online versus your draft'})).toContainText('Private Art');
    await page.evaluate(()=>window.dispatchEvent(new Event('gsis-session-ended')));
    expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('gsis.stapler.recovery');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Recover interrupted save without a receipt at the same version and prevent resurrection across a reset',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await editor.click('Preview draft');
    model.interruptBefore='save';
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await editor.click('Refresh plan');
    await expect(page.locator('main')).toContainText('Could not verify the interrupted save from version 0');
    await expect(page.getByRole('table',{name:'Online versus your draft'})).toContainText('Music');
    await editor.click('Start editing');
    await expect(page.getByRole('button',{name:'Use my draft'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Save draft'})).toHaveCount(0);
    await editor.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    model.request(admin,'stapler',{date,action:'resetPlan',version:0,previousName:''});
    await editor.click('Refresh plan');
    await expect(page.locator('main')).toContainText('This copy belongs to a different plan history');
    await editor.click('Start editing');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await editor.click('Discard edits');
    await editor.accept('Discard edits');
    expect(model.writes).toEqual(['save']);
    expect(model.request(admin,'stapler',{date,action:'read'}).lessons).toEqual([]);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Named standalone date needs no school staff and keeps nonuniform intervals through revisions',async({page})=>{
  const model=school(), target='2099-01-07';
  const before=model.read();
  try {
    const editor=await open(page,model,admin,target);
    await editor.click('New standalone plan');
    const panel=page.getByRole('dialog');
    await expect(panel.getByLabel('Start without school teachers')).toBeChecked();
    await panel.getByLabel('Plan name').fill('Activity morning');
    await panel.getByLabel('Use school periods').uncheck();
    await panel.getByLabel('Number of periods').fill('2');
    await panel.getByLabel('P0 end',{exact:true}).fill('07:50');
    await panel.getByLabel('P1 start',{exact:true}).fill('07:40');
    await panel.getByLabel('P1 end',{exact:true}).fill('08:15');
    await panel.getByLabel('End of day').fill('08:45');
    await panel.getByRole('button',{name:'Create plan'}).click();
    await expect(panel.getByRole('alert')).toContainText('must not overlap');
    expect(model.request(admin,'stapler',{action:'read',date:target}).initialised).toBe(false);
    await panel.getByLabel('P1 start',{exact:true}).fill('08:00');
    await panel.getByLabel('After starting').selectOption('management');
    await editor.accept('Create plan');
    await expect(page.locator('main')).toContainText('Activity morning');
    const grid=page.getByRole('table',{name:'Teachers timetable'});
    await expect(grid.getByRole('columnheader')).toHaveCount(3);
    await expect(grid.getByRole('columnheader').last()).toContainText('08:00 – 08:15');
    await expect(page.getByRole('button',{name:'Refresh absences'})).toHaveCount(0);
    const read=()=>model.request(admin,'stapler',{action:'read',date:target});
    expect(read().staff).toEqual([]);
    expect(read().endOfDayMinutes).toBe(525);
    await page.getByText('Plan settings',{exact:true}).click();
    await editor.click('Period setup');
    await expect(panel.getByLabel('End of day')).toHaveValue('08:45');
    await panel.getByLabel('Use school periods').check();
    await editor.accept('Save period revision');
    await expect(grid.getByRole('columnheader')).toHaveCount(18);
    expect(read().ends).toBeUndefined();
    expect(read().endOfDayMinutes).toBeUndefined();
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Class period review counts hidden rows and excludes standalone groups through save',async({page})=>{
  const model=school([
    {id:'tg',className:'4A',groupOnly:true,subject:'Reading',periods:'0',venue:'Library',teachers:['private_Beta']},
    {id:'art',className:'4B',subject:'Art',periods:'1',venue:'Lab',teachers:['private_Beta']},
  ]);
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await page.getByRole('searchbox',{name:'Find a class'}).fill('4A');
    const classes=page.getByRole('table',{name:'Classes timetable'});
    await classes.getByRole('button',{name:'Edit period · P0',exact:true}).click();
    const d=page.getByRole('dialog');
    await expect(d).toContainText('outside the current search or page (1)');
    await d.getByLabel('Replace classes on all selected lessons').fill('4B');
    await expect(d.getByRole('status')).toContainText('1 changed · 0 created · 0 unchanged · 1 skipped without a class');
    await editor.accept('Apply to periods');
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    await expect(teachers.getByRole('cell',{name:'Beta P0',exact:true})).toContainText('TG 4A');
    await expect(teachers.getByRole('cell',{name:'Alex P0',exact:true}).getByRole('button')).toHaveAccessibleName('Math · 4B · Room');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const stored=model.request(admin,'stapler',{action:'read',date});
    expect(stored.lessons.find(r=>r.id==='tg')).toMatchObject({className:'4A',groupOnly:true,venue:'Library'});
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Header edits preserve existing teams, fill missing lessons and undo as one operation',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const d=page.getByRole('dialog');
    await classes.getByRole('button',{name:'Edit row · 4A',exact:true}).click();
    await d.getByLabel('Periods',{exact:true}).fill('0,2');
    await d.getByLabel('Venue',{exact:true}).fill('Field');
    await d.getByLabel('Also fill empty periods').check();
    await d.getByLabel('Teacher for new cards').selectOption({label:'Beta'});
    await expect(d.getByRole('status')).toContainText('1 changed · 1 created');
    await editor.accept('Apply to row');
    const cell=(who,n)=>teachers.getByRole('cell',{name:who+' P'+n,exact:true});
    await expect(cell('Alex',0).getByRole('button')).toHaveAccessibleName('Math · 4A · Field');
    await expect(cell('Beta',2).getByRole('button')).toHaveAccessibleName('4A · Field');
    await expect(cell('Beta',2).locator('[data-origin]')).toHaveAttribute('data-origin','Edited');
    await editor.click('Undo');
    await expect(cell('Alex',0)).toContainText('Room');
    await expect(cell('Beta',2)).toBeEmpty();
    await teachers.getByRole('button',{name:'Edit period · P2',exact:true}).click();
    await d.getByLabel('Subject',{exact:true}).fill('Briefing');
    await d.getByLabel('Also fill empty periods').check();
    const target=d.getByLabel('Classes for new cards');
    await target.fill('4A');
    await expect(d.getByRole('status')).toContainText('Class already covered');
    await target.fill('');
    await expect(d.getByRole('status')).toContainText('2 created');
    await editor.accept('Apply to periods');
    for (const who of ['Alex','Beta']) await expect(cell(who,2)).toContainText('Briefing');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    expect(model.read().days[date].lessons).toHaveLength(1);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Whole row can include a parked block and a single parked period fits P16',async({page})=>{
  const model=school([{id:'lab',teachers:['private_Beta'],className:'4B',periods:'1-2',subject:'Lab',venue:'Room'}]);
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await page.getByRole('cell',{name:'Beta P1',exact:true}).getByRole('button').click();
    await editor.click('Edit selected');
    await editor.accept('Move to Card Pit');
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    await teachers.getByRole('button',{name:'Edit row · Beta'}).click();
    const d=page.getByRole('dialog');
    await expect(d.getByLabel('Include unplaced cards for the whole row')).toBeChecked();
    await d.getByLabel('Subject',{exact:true}).fill('Coding');
    await editor.accept('Apply to row');
    const pit=page.locator('.stapler-pit');
    await pit.getByRole('button',{name:/Coding/}).click();
    await editor.click('Edit selected');
    await editor.accept('Split into single periods');
    await expect(pit.getByText('Card Pit (2)',{exact:true})).toBeVisible();
    await pit.getByRole('button',{name:/Coding.*P1$/}).click();
    const last=teachers.getByRole('cell',{name:'Beta P16',exact:true});
    await last.click();
    await expect(last).toContainText('Coding');
    await expect(pit.getByRole('button',{name:/Coding.*P2$/})).toBeVisible();
    await editor.click('Undo');
    await expect(last).toBeEmpty();
    await editor.click('Undo');
    await expect(pit.getByText('Card Pit (1)',{exact:true})).toBeVisible();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('comparison marks an edited end time and recovers its original status after resetting hours',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    const original=page.getByRole('table',{name:'Teachers timetable'})
      .getByRole('cell',{name:'Alex P0',exact:true}).locator('[data-origin]');
    await expect(original).toHaveAttribute('data-origin','Original');
    async function change(reset) {
      const settings=page.getByText('Plan settings',{exact:true});
      if (!await page.getByRole('button',{name:'Period setup'}).isVisible()) await settings.click();
      await editor.click('Period setup');
      const dialog=page.getByRole('dialog');
      await dialog.getByLabel('Use school periods').setChecked(reset);
      if (!reset) await dialog.getByLabel('P0 end',{exact:true}).fill('07:25');
      await editor.accept('Save period revision');
    }
    await change(false);
    await expect(original).toHaveAttribute('data-origin','Edited');
    await editor.click('Compare day timetable');
    const earlier=page.locator('.stapler-unmatched');
    await earlier.locator('summary').click();
    await expect(earlier.locator('li')).toContainText('07:00 to 07:30');
    await expect(earlier.locator('li')).toContainText('Math');
    await change(true);
    await expect(original).toHaveAttribute('data-origin','Original');
    await expect(earlier).toHaveCount(0);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('plan week export rejects a stale source and keeps the independent dated file for an older plan',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read();
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    const week=page.getByRole('button',{name:'Export plan week to Excel',exact:true});
    await expect(week).toBeVisible();
    // Simulate an older restored version zero after the page was opened.
    model.db.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.weekBasis') WHERE version=0");
    await week.click();
    await expect(page.getByText(/original import cannot be verified/i)).toBeVisible();
    await editor.click('Refresh plan');
    await expect(week).toHaveCount(0);
    const files=page.getByText('Files',{exact:true});
    if (!await page.getByRole('button',{name:'Export day to Excel'}).isVisible()) await files.click();
    await expect(page.getByText(/Original import unverified/)).toBeVisible();
    const [file]=await Promise.all([page.waitForEvent('download'),editor.click('Export day to Excel')]);
    const {default:ExcelJS}=await import('exceljs');
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await file.path()));
    expect(book.getWorksheet('Teachers').getCell('C3').value).toContain('Math');
    for (const sheet of book.worksheets)
      expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/Tuesday art|Other week|private_|weekBasis/);
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('plan week export remains unavailable to a duty officer who can apply this day',async({page})=>{
  const model=school([],true);
  try {
    const editor=await open(page,model,duty);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await expect(page.getByRole('button',{name:'Export day to Excel'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Export plan week to Excel'})).toHaveCount(0);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('plan week export highlights a draft suspension and uses only the matching original weekdays',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read();
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.click('Suspend teacher or class');
    const d=page.getByRole('dialog',{name:'Suspend teacher or class'});
    await d.getByRole('combobox',{name:'Name',exact:true}).selectOption({label:'Alex'});
    await d.getByLabel('From period').selectOption('0');
    await d.getByLabel('Through period').selectOption('0');
    await d.getByLabel('Reason').fill('Private visit');
    await editor.accept('Suspend in draft');
    await page.getByText('Files',{exact:true}).click();
    const pending=page.waitForEvent('download');
    await editor.click('Export plan week to Excel');
    const file=await pending;
    const {default:ExcelJS}=await import('exceljs');
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await file.path()));
    const teachers=book.getWorksheet('Teachers');
    expect(teachers.getCell('A1').value).toContain('Odd week · Unsaved draft');
    expect(teachers.pageSetup.printArea).toBe('A1:U'+teachers.rowCount);
    expect(teachers.pageSetup.printTitlesColumn).toBe('A:D');
    expect(teachers.pageSetup.printTitlesRow).toBe('1:2');
    expect(teachers.getCell('E3').value).toBe('Suspended');
    expect(teachers.getCell('E3').fill.fgColor.argb).toBe('FFFFE4BC');
    expect(teachers.getCell('D4').value).toBe('2099-01-06');
    expect(teachers.getCell('E4').value).toContain('Tuesday art');
    expect(teachers.getCell('E5').value).toBe('Day unavailable');
    for (const sheet of book.worksheets)
      expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/Private visit|private_|Other week|2099-01-12/);
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('a recovered lesson cannot inherit a revised bell time even after taking the lock',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await expect.poll(()=>page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
    await editor.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    const other={email:'second@gsps.edu.sg',role:'admin'};
    const act=(action,data={})=>model.request(other,'stapler',{date,action,version:0,revision:0,...data});
    const {token}=act('acquire');
    act('configure',{token,starts:['09:00','11:00'],ends:['10:00','12:00'],endOfDayMinutes:720});
    act('release',{token});
    page.once('dialog',d=>d.accept());
    const next=await open(page,model,admin);
    await expect(page.locator('main')).toContainText('Period times changed');
    await next.click('Start editing');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Download local draft JSON'})).toBeVisible();
    await next.click('Review saved version 0');
    const review=page.getByRole('dialog',{name:'Review saved version 0'});
    await expect(review).toContainText('starting point');
    await review.getByText('Inspect saved grids and cards').click();
    await expect(review.getByRole('table',{name:'Saved Teachers'})).toContainText('Math');
    await expect(review.getByRole('button',{name:'Restore as draft'})).toHaveCount(0);
    await review.getByRole('button',{name:'Close'}).click();
    await expect(page.getByRole('table',{name:'Online versus your draft'})).toContainText('Music');
    expect(model.request(admin,'stapler',{date,action:'read'}).lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Merge a chosen subject with another planner’s room after an interrupted save',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await editor.edit('Music');
    await editor.click('Preview draft');
    model.interruptBefore='save';
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    const other={email:'second@gsps.edu.sg',role:'admin'};
    const act=(action,data={})=>model.request(other,'stapler',{date,action,version:0,revision:0,...data});
    const {token,lessons}=act('acquire');
    act('save',{token,lessons:[{...lessons[0],subject:'Science',venue:'Hall'}]});
    act('release',{token});
    page.once('dialog',d=>d.accept());
    const next=await open(page,model,admin);
    await expect(page.locator('main')).toContainText('Could not verify the interrupted save from version 0');
    await next.click('Start editing');
    await next.click('Merge changes');
    const dialog=page.getByRole('dialog',{name:'Merge changes'});
    await expect(dialog.getByRole('radio')).toHaveCount(3);
    await expect(dialog).toContainText('Originally loadedMath');
    await expect(dialog).toContainText('Current onlineScience');
    await dialog.getByRole('radio',{name:/Your change.*Music/}).check();
    await next.accept('Create merged draft');
    await expect(page.getByRole('table',{name:'Teachers timetable'})).toContainText('Music');
    await expect(page.getByRole('table',{name:'Teachers timetable'})).toContainText('Hall');
    const read=()=>model.request(admin,'stapler',{date,action:'read'});
    expect(read().lessons[0].subject).toBe('Science');
    expect(model.writes).toEqual(['save']);
    await next.click('Preview draft');
    await next.click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    expect(read().lessons[0]).toMatchObject({subject:'Music',venue:'Hall'});
    expect(model.writes).toEqual(['save','save']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('all teacher rows stay available for cross page moves and normalized name searches',async({page})=>{
  const model=school();
  try {
    const data=model.read(),day=data.days[date];
    for (let n=1;n<=16;n++) day.staff.push({...day.staff[0],id:'teach'+n,name:'Teacher '+n});
    writeRoster({exec:(query,...values)=>model.db.prepare(query).all(...values)},data);
    const editor=await open(page,model,admin);
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    const teachers=page.getByRole('table',{name:'Teachers timetable'});
    const classes=page.getByRole('table',{name:'Classes timetable'});
    const filter=page.getByLabel('Find a teacher');
    const all=page.getByRole('button',{name:'All rows · Teachers'});
    await expect(teachers.locator('tbody tr')).toHaveCount(15);
    await filter.fill('Ｔｅａｃｈｅｒ　１６');
    await expect(teachers.locator('tbody tr')).toHaveCount(1);
    await expect(teachers).toContainText('Teacher 16');
    await expect(classes).toContainText('Math');
    await filter.clear();
    await all.click();
    await expect(teachers.locator('tbody tr')).toHaveCount(18);
    await teachers.getByRole('cell',{name:'Alex P0',exact:true}).getByRole('button').click();
    await filter.fill('Teacher 16');
    await filter.clear();
    const origin=teachers.getByRole('cell',{name:'Alex P0',exact:true});
    await expect(origin.getByRole('button')).toHaveAttribute('aria-pressed','true');
    await expect(origin).toHaveAttribute('tabindex','0');
    const destination=teachers.getByRole('cell',{name:'Teacher 16 P2',exact:true});
    await destination.click();
    await expect(destination).toContainText('Math');
    await expect(classes).toContainText('Teacher 16');
    await expect(all).toHaveAttribute('aria-pressed','true');
    await all.click();
    await expect(teachers.locator('tbody tr')).toHaveCount(15);
    await editor.click('Undo');
    await expect(teachers.getByRole('cell',{name:'Alex P0',exact:true})).toContainText('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Narrow grids expose a single range picker per pane and keep the first two rows usable',async({page})=>{
  const model=school();
  try {
    const data=model.read(),day=data.days[date];
    for (let n=1;n<=18;n++) {
      day.staff.push({...day.staff[0],id:'teach'+n,name:'Teacher '+n});
      day.lessons.push({...day.lessons[0],id:'c'+n,teachers:['teach'+n],className:'Group '+n});
    }
    writeRoster({exec:(query,...values)=>model.db.prepare(query).all(...values)},data);
    await page.setViewportSize({width:360,height:830});
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await editor.click('Expand grids');
    const screen=page.getByRole('dialog',{name:'Expanded timetables'});
    await expect(screen.locator('.stapler-pit')).toHaveJSProperty('open',false);
    const teachers=screen.getByLabel('Rows shown · Teachers');
    const classes=screen.getByLabel('Rows shown · Classes');
    for (const pane of await screen.locator('.stapler-pane').all()) {
      await expect(pane.locator('tbody tr').nth(1).locator('th').first()).toBeInViewport({ratio:0.95});
      expect(await pane.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await teachers.selectOption('15');
    await expect(screen.getByRole('table',{name:'Teachers timetable'}).locator('tbody tr')).toHaveCount(5);
    await expect(classes).toHaveValue('0');
    await classes.selectOption('all');
    await expect(screen.getByRole('table',{name:'Classes timetable'}).locator('tbody tr')).toHaveCount(19);
    await expect(teachers).toHaveValue('15');
    await screen.getByLabel('Find a teacher').fill('nobody');
    await expect(teachers).toBeDisabled();
    await screen.getByLabel('Find a teacher').clear();
    await expect(teachers).toHaveValue('0');
    await expect(classes).toHaveValue('all');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Selecting a shared lesson identifies the particular teacher before moving the team',async({page})=>{
  const model=school([{id:'pair',className:'5B',subject:'Science',periods:'1',venue:'Lab',teachers:['private_Alex','private_Beta']}]);
  try {
    const editor=await open(page,model,admin);
    await startInManagement(page);
    const grid=page.getByRole('table',{name:'Teachers timetable'});
    const card=name=>grid.getByRole('cell',{name:name+' P1',exact:true}).getByRole('button');
    await card('Beta').click();
    await expect(card('Beta')).toHaveAttribute('aria-pressed','true');
    await expect(card('Alex')).toHaveAttribute('aria-pressed','false');
    const status=page.locator('.stapler-selection [role=status]').first();
    await expect(status).toContainText('Changing teacher replaces Beta only');
    await expect(status).toContainText('parking moves the whole team');
    await card('Alex').click();
    await expect(card('Alex')).toHaveAttribute('aria-pressed','true');
    await expect(card('Beta')).toHaveAttribute('aria-pressed','false');
    await expect(status).toContainText('Changing teacher replaces Alex only');
    await editor.click('Send to Pit');
    await expect(page.locator('.stapler-pit')).toContainText('Alex, Beta');
    await editor.click('Undo');
    await expect(card('Beta')).toHaveAttribute('aria-pressed','false');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Rename from dates locks only on save, keeps confirmation and rejects another editor',async({page})=>{
  const model=school();
  const act=(user,action,options={})=>model.request(user,'stapler',{date,action,revision:0,...options});
  try {
    const {token,lessons}=act(admin,'acquire',{version:0,copyLessons:true});
    const saved=act(admin,'save',{token,lessons,version:0});
    const confirmed=act(admin,'confirm',{token,version:saved.version});
    const version=confirmed.version;
    act(admin,'release',{token,version});
    const editor=await open(page,model,admin,date,true);
    const dialog=page.getByRole('dialog',{name:'Rename plan'});
    const name=dialog.getByLabel('Plan name');
    await editor.click('Rename');
    await expect(name).toHaveValue('');
    expect(act(admin,'read').lock).toBeFalsy();
    await editor.accept('Cancel');
    expect(act(admin,'read').lock).toBeFalsy();
    await editor.click('Back to dates');
    await editor.click('Rename');
    await name.fill('Sports day');
    await editor.accept('Save name');
    await expect(page.getByRole('table',{name:'Suspension dates'})).toContainText('Sports day');
    const current=act(admin,'read');
    expect(current.version).toBe(version);
    expect(current.confirmedVersion).toBe(confirmed.confirmedVersion);
    expect(current.lessons).toEqual(confirmed.lessons);
    expect(current.lock).toBeFalsy();
    await editor.click('Rename');
    await name.fill('Concert');
    const other={role:'admin',email:'second@gsps.edu.sg'};
    const editing=act(other,'acquire',{version});
    await editor.accept('Save name');
    await expect(page.locator('main')).toContainText('editing');
    const unchanged=act(admin,'read');
    expect(unchanged.name).toBe('Sports day');
    expect(unchanged.lock.owner).toBe(other.email);
    act(other,'release',{token:editing.token,version});
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const width of [360,1250]) test('Card Pit focus preserves filters, collapsed state and the next move at '+width,async ({page})=>{
  const model=school();
  try {
    await page.setViewportSize({width,height:810});
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    if (width>700) await editor.click('Expand grids');
    const board=page.locator('.stapler-board');
    const pit=board.locator('.stapler-pit');
    const teachers=board.getByRole('table',{name:'Teachers timetable'});
    const teacher=board.getByRole('searchbox',{name:'Find a teacher'});
    const search=pit.getByRole('searchbox');
    await teacher.fill('Alex');
    await teachers.getByRole('cell',{name:'Alex P0',exact:true}).getByRole('button').click();
    await editor.click('Send to Pit');
    if (await pit.evaluate(node=>node.open)) await pit.locator('summary').click();
    const focus=board.getByRole('button',{name:'Focus Pit (1)'});
    await expect(focus).toBeVisible({timeout:3000});
    await focus.click();
    await expect(search).toBeFocused();
    await expect(teachers).toBeHidden();
    await search.fill('unknown');
    await expect(pit).toContainText('No unplaced cards match');
    await search.fill('math');
    await pit.getByRole('button',{name:/Math/}).click();
    await expect(board.locator('.stapler-selection > [role=status]')).toContainText('Show grids');
    await expect(pit.getByRole('button',{name:'Move selection here'})).toBeHidden();
    await pit.getByRole('button',{name:/Math/}).dragTo(pit.locator('strong'));
    await expect(board.getByRole('button',{name:'Cancel move'})).toBeHidden();
    await pit.getByRole('button',{name:/Math/}).click();
    await expect(board.getByRole('button',{name:'Show grids'})).toBeVisible();
    expect(await board.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
    await editor.click('Show grids');
    await expect(pit).toHaveJSProperty('open',false);
    await expect(teacher).toHaveValue('Alex');
    await teachers.getByRole('cell',{name:'Alex P1',exact:true}).click();
    await expect(teachers.getByRole('cell',{name:'Alex P1',exact:true})).toContainText('Math');
    await expect(focus).toHaveCount(0);
    await editor.click('Undo');
    await focus.click();
    await expect(search).toHaveValue('math');
    await search.fill('');
    await search.press('Escape');
    await expect(focus).toBeFocused();
    await expect(teacher).toBeVisible();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Changing date waits for an outstanding save and checks the lost reply exactly once',async({page})=>{
  const model=school();
  const hold=Promise.withResolvers();
  model.holdSave=hold.promise;
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  model.interruptAfter='save';
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await editor.edit('Science');
    await editor.click('Preview draft');
    await editor.click('Save draft');
    await expect.poll(()=>model.writes).toEqual(['save']);
    const field=page.getByLabel('Roster date',{exact:true});
    await field.fill('2099-01-06');
    await expect(field).toHaveValue(date,{timeout:2000});
    await expect(page.getByRole('alert')).toContainText('Wait');
    hold.resolve();
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await field.fill('2099-01-06');
    await expect(field).toHaveValue(date);
    await expect(page.getByRole('alert')).toContainText('Refresh plan');
    await editor.click('Refresh plan');
    await expect(page.locator('main')).toContainText('matches the draft');
    await field.fill('2099-01-06');
    await expect(page.locator('.stapler-header')).toContainText('2099-01-06');
    expect(model.writes).toEqual(['save']);
    expect(model.errors).toEqual([]);
  } finally {hold.resolve(); model.db.close();}
});

test('Back to dates and the date picker protect a local draft when recovery storage is full',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('Full','QuotaExceededError');};});
    await editor.edit('Science');
    await expect(page.getByRole('alert')).toContainText('Browser recovery is unavailable');
    await editor.click('Back to dates');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible({timeout:2000});
    const field=page.getByLabel('Roster date',{exact:true});
    await field.fill('2099-01-06');
    await expect(field).toHaveValue(date);
    await expect(page.getByRole('table',{name:'Teachers timetable'})).toContainText('Science');
    await editor.click('Undo');
    await editor.click('Back to dates');
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const unsaved of [false,true]) test('STAPLER sign out protects other dates without trapping a slow read · '+(unsaved?'draft':'clean'),async({page})=>{
  const model=school();
  const slow=Promise.withResolvers();
  const secret=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const root='https://roster.test/v2/roster/';
  let logouts=0,reading=false,restarting=false;
  const prompts=[];
  let allow=false;
  try {
    await page.addInitScript(()=>{delete window.WebSocket;});
    page.on('pageerror',error=>model.errors.push(error.message));
    page.on('dialog',async dialog=>{
      prompts.push(dialog.message());
      await (allow?dialog.accept():dialog.dismiss());
    });
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.href==='https://roster.test/v2/') return route.fulfill({contentType:'text/html',body:'Signed out'});
      if (!url.href.startsWith(root)) return route.abort();
      const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
      if (/^[\w.-]+\.(js|css|svg|html)$/.test(name))
        return route.fulfill({path:new URL('../public/'+name,import.meta.url).pathname});
      if (name==='api/logout') {logouts++; return route.fulfill({json:{}});}
      if (name==='api/state' && restarting) {
        reading=true;
        await slow.promise;
        return route.abort();
      }
      if (name==='api/state') return route.fulfill({json:{user:admin,revision:0,data:model.read()}});
      if (name!=='api/stapler') return route.fulfill({json:{}});
      const body=req.postDataJSON();
      if (body.action==='read' && !unsaved) {
        reading=true;
        await slow.promise;
        return route.abort();
      }
      const json=model.request(admin,'stapler',body);
      if (body.tabRecovery && json.canEdit && json.initialised) json.tabKey=secret;
      return route.fulfill({json});
    });
    await page.goto(root+'?date='+date+'#Stapler');
    const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:7000});
    await click('Add new suspension date');
    if (unsaved) {
      await startInManagement(page);
      await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
      await click('Math · 4A · Room');
      await click('Send to Pit');
      await expect.poll(()=>page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
      await click('Back to dates');
      await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
      expect(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))).toBe(true);
      await page.locator('#logout').click();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain('STAPLER recovery');
      expect(logouts).toBe(0);
      expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
      // The first handler must protect the same copy before Roster finishes restarting.
      restarting=true;
      allow=true;
      await page.reload({waitUntil:'domcontentloaded'});
      allow=false;
      await expect.poll(()=>reading).toBe(true);
      await page.locator('#logout').click();
      await expect.poll(()=>prompts.at(-1)).toContain('STAPLER recovery');
      expect(logouts).toBe(0);
      expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
    } else await expect.poll(()=>reading).toBe(true);
    prompts.length=0;
    allow=true;
    await page.locator('#logout').click();
    await expect(page.locator('body')).toHaveText('Signed out');
    expect(logouts).toBe(1);
    expect(prompts).toHaveLength(unsaved?1:0);
    expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('gsis.stapler.recovery');
    expect(model.errors).toEqual([]);
  } finally {slow.resolve();model.db.close();}
});

test('Applied dates keep Rename without offering to move, reset or delete',async({page})=>{
  const model=school();
  const act=(action,options={})=>model.request(admin,'stapler',{date,action,revision:0,...options});
  try {
    const {token,lessons}=act('acquire',{version:0,copyLessons:true});
    const saved=act('save',{token,lessons,version:0});
    const {version,schoolPeriodStarts:reviewedStarts}=act('confirm',{token,version:saved.version});
    const {revision}=model.request(admin,'save',{revision:0,data:{applyStapler:{date,version,token,revision:0,reviewedStarts}}});
    const before=model.read();
    const editor=await open(page,model,admin,date,true);
    const dates=page.getByRole('table',{name:'Suspension dates'});
    await expect(dates.getByRole('button',{name:/Change date|Reset plan|Delete plan/})).toHaveCount(0);
    await expect(dates).toContainText('Applied plans stay on their original date.');
    await expect(dates).not.toContainText('Published history');
    await editor.click('Rename');
    await page.getByRole('dialog').getByLabel('Plan name').fill('Applied sports day');
    await editor.accept('Save name');
    await expect(dates).toContainText('Applied sports day');
    const current=act('read',{revision});
    expect(current.appliedVersion).toBe(version);
    expect(current.version).toBe(version);
    expect(current.lock).toBeFalsy();
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Card Pit keyboard placement skips original only class rows in both grids',async({page})=>{
  const model=school([{id:'art',className:'4C',subject:'Art',periods:'1',teachers:['private_Beta']}]);
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const saved=act('save',{version:0,token:plan.token,lessons:plan.lessons.map(lesson=>({
      ...lesson,className:lesson.className==='4A'?'4B':'4D',
    }))});
    act('release',{version:saved.version,token:plan.token});
    const editor=await open(page,model,admin);
    await editor.click('Start editing');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
    await editor.click('Compare day timetable');
    const cell=label=>page.getByRole('table',{name:'Classes timetable'}).getByRole('cell',{name:label,exact:true});
    const pit=page.locator('.stapler-bin');
    await cell('4B P0').getByRole('button').click();
    await pit.focus();
    await page.keyboard.press('Enter');
    await expect(pit.locator('[data-card]')).toHaveCount(1);
    await editor.click('Expand grids');
    await editor.click('Focus Pit (1)');
    await pit.locator('[data-card]').click();
    await editor.click('Show grids');
    await expect(cell('4A P0')).not.toHaveAttribute('data-target','class');
    await expect(cell('4B P0')).toHaveAttribute('tabindex','0');
    await cell('4B P0').focus();
    await page.keyboard.press('ArrowDown');
    await expect(cell('4D P0')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(cell('4B P0')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await expect(cell('4B P1')).toContainText('Math');
    await cell('4B P1').getByRole('button').click();
    await pit.focus();
    await page.keyboard.press('Space');
    await expect(pit.locator('[data-card]')).toHaveCount(1);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A long teacher name wraps on the original comparison cards at phone width',async({page})=>{
  const teacher='LongUnbrokenTeacherNameForThePhoneComparison';
  const model=school([],true,day=>{day.staff[0].name=teacher;});
  try {
    await page.setViewportSize({width:390,height:820});
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=(pane,n)=>frame.locator('[data-pane="'+pane+'"] tbody tr').first().locator('[data-period="'+n+'"]');
    await cell('teacher',0).locator('[data-tile]').click();
    await cell('teacher',2).click();
    for (const pane of ['teacher','class']) {
      const ghost=cell(pane,0).locator('.ghost');
      await expect(ghost.locator('strong')).toHaveText(teacher);
      expect(await ghost.evaluate(card=>card.scrollWidth-card.clientWidth)).toBeLessThanOrEqual(1);
      expect(await ghost.evaluate(card=>card.scrollHeight-card.clientHeight)).toBeLessThanOrEqual(1);
    }
  } finally {model.db.close();}
});

test('Original STAPLER moves the same card through both grids and the Pit and confirms without Apply',async({page})=>{
  const model=school([],true), errors=[];
  model.writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=(type,n)=>frame.locator('[data-pane="'+type+'"] tbody tr').first().locator('[data-period="'+n+'"]');
    const tile=(type,n)=>cell(type,n).locator('[data-tile]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    await expect(tile('teacher',0)).toContainText('Math');
    await expect(tile('class',0)).toContainText('Math');
    await expect(frame.locator('[data-pane=pit]')).toBeVisible();
    await expect(frame.locator('[data-comparison-toggle]')).toBeEnabled();
    await tile('teacher',0).click();
    await cell('teacher',2).click();
    await expect(tile('class',2)).toContainText('Math');
    for (const pane of ['teacher','class']) {
      const ghost=cell(pane,0).locator('.ghost');
      await expect(ghost).toHaveCount(1);
      expect(await ghost.evaluate(card=>{
        const labels=[...card.children].filter(node=>node.textContent).map(node=>node.getBoundingClientRect());
        return labels.every((rect,i)=>rect.bottom<=card.getBoundingClientRect().bottom+1 &&
          (!i || rect.top>=labels[i-1].bottom-1));
      })).toBe(true);
    }
    await action('Undo');
    await expect(tile('class',0)).toContainText('Math');
    await action('Redo');
    await tile('class',2).dragTo(frame.locator('[data-pit-cards]'));
    const parked=frame.locator('[data-pit-cards] [data-tile]');
    await expect(parked).toContainText('Math');
    await expect(parked).toHaveAttribute('aria-pressed','true');
    await cell('class',3).click();
    await expect(tile('teacher',3)).toContainText('Math');
    await action('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft · Revision 1');
    await expect(frame.locator('[data-period-apply]').first()).toBeEnabled();
    await expect(frame.locator('[data-teacher-fields] input').first()).toBeEnabled();
    await expect(frame.locator('[data-class-fields] button').first()).toBeEnabled();
    await action('Confirm');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Confirmed · Revision 2');
    await expect(frame.locator('[data-period-apply]').first()).toBeEnabled();
    await expect(frame.locator('[data-teacher-fields] input').first()).toBeEnabled();
    await expect(frame.locator('[data-class-fields] button').first()).toBeEnabled();
    await action('Refresh online records');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Refreshed · Revision 2');
    await expect(frame.locator('[data-period-apply]').first()).toBeEnabled();
    await expect(frame.locator('[data-teacher-fields] input').first()).toBeEnabled();
    await expect(frame.locator('[data-class-fields] button').first()).toBeEnabled();
    await expect(tile('class',3)).toContainText('Math');
    await action('Plan management');
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('main')).toContainText('Confirmed v2');
    expect(model.writes).toEqual(['save','confirm']);
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    expect(errors).toEqual([]);
  } finally {model.db.close();}
});

for (const priorEdit of [false,true]) test('Original STAPLER Undo back to '+(priorEdit?'a reopened draft':'the saved plan'),async({page})=>{
  page.on('dialog',dialog=>dialog.accept());
  const model=school([],true);
  model.writes=[];
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const recovered=()=>page.evaluate(()=>JSON.stringify(sessionStorage).includes('gsis.stapler.recovery'));
  try {
    model.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers:[
      {id:'row',staffId:'private_artist',ttbName:'Art teacher',status:'Deploy'},
    ]}));
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const button=name=>frame.getByRole('button',{name,exact:true});
    const press=name=>button(name).click();
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    await press('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    if (priorEdit) {
      await cell(0).locator('[data-tile]').click();
      await cell(2).click();
      await press('Plan management');
      await click('Open STAPLER');
      await expect(cell(2)).toContainText('Math');
    }
    const pick=async()=>{
      await press('Add teacher');
      const input=frame.locator('[data-add-teacher-picker] [data-teacher-search]');
      await input.fill('Art');
      await input.press('ArrowDown');
      await input.press('Enter');
      await expect(input).toHaveValue('Art teacher');
    };
    await pick();
    await press('Add selected teacher');
    for (let i=0;i<2;i++) {
      if (i) await press('Redo');
      await expect(frame.locator('[data-pane=teacher]')).toContainText('Art teacher');
      await expect.poll(recovered).toBe(true);
      await press('Undo');
      await expect(frame.locator('[data-pane=teacher]')).not.toContainText('Art teacher');
      await expect(cell(priorEdit?2:0)).toContainText('Math');
      await expect(button('Save to online')).toBeEnabled({enabled:priorEdit});
      await expect(button('Confirm')).toBeEnabled({enabled:!priorEdit});
      await expect(frame.locator('[data-stapler-message]')).toContainText(
        priorEdit?'Save when ready.':'Back to the saved revision.');
      await expect.poll(recovered).toBe(priorEdit);
    }
    await press('Plan management');
    const unsaved=page.getByText('Unsaved changes. Preview before saving.',{exact:true});
    await expect(unsaved).toHaveCount(priorEdit?1:0);
    await click('Open STAPLER');
    await expect(cell(priorEdit?2:0)).toContainText('Math');
    await pick();
    await expect(button('Review published link')).toHaveCount(priorEdit?0:1);
    expect(model.writes).toEqual(['save']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const existing of [false,true]) test('Original STAPLER reviews a published teacher and keeps existing cards · '+existing,async({page})=>{
  const model=school([],true);
  const plan=(action,extra={})=>model.request(admin,'stapler',{action,date,...extra});
  const day=model.read().days[date];
  try {
    model.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers:[
      {id:'row',staffId:'private_artist',ttbName:'Art teacher',status:'Deploy'},
    ]}));
    let guest;
    if (existing) {
      const {token}=plan('acquire',{version:0,revision:0,standalone:true,name:'Trial',blank:true});
      guest=plan('configure',{version:0,token,teacher:'Visitor'}).staff[0].id;
      plan('save',{version:1,token,lessons:[
        {id:'p',className:'4A',subject:'Workshop',periods:'2',teachers:[guest]},
        {id:'pit',className:'4B',subject:'Sketch',periods:'',pit:true,teachers:[guest]},
      ]});
      plan('release',{token});
    }
    const {click}=await open(page,model,admin,date,true);
    if (!existing) {
      await click('Add new suspension date');
      await startInManagement(page);
      await click('Back to dates');
    }
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const press=name=>frame.getByRole('button',{name,exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Plan staff',exact:true});
    if (existing) {
      await expect(frame.locator('[data-confirm-hint]')).toContainText('Link');
      await press('Plan staff');
      await dialog.getByLabel('Planning teacher',{exact:true}).selectOption({label:'Visitor'});
      await dialog.getByLabel('Published Deploy teacher',{exact:true}).selectOption({label:'Art teacher'});
      await expect(dialog).toContainText('2 related cards, including 1 in the Card Pit');
    } else {
      await press('Add teacher');
      const input=frame.locator('[data-add-teacher-picker] [data-teacher-search]');
      await input.fill('Art');
      await input.press('ArrowDown');
      await input.press('Enter');
      await expect(input).toHaveValue('Art teacher');
      await press('Review published link');
      await expect(dialog.getByLabel('Published Deploy teacher',{exact:true})).toHaveValue('Art teacher');
    }
    expect(plan('read').version).toBe(existing ? 2 : 0);
    await dialog.getByRole('button',{name:'Save staff revision'}).click();
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Art teacher');
    const linked=plan('read');
    const person=linked.staff.find(p=>p.name==='Art teacher');
    expect(person.guest).toBeFalsy();
    if (existing) {
      expect(person.id).toBe(guest);
      await expect(frame.locator('[data-pane=teacher]')).toContainText('Workshop');
      await expect(frame.locator('[data-pit-cards]')).toContainText('Sketch');
      await expect(frame.locator('[data-confirm-hint]')).not.toContainText('Link');
    }
    expect(linked.version).toBe(existing ? 3 : 1);
    expect(linked.appliedVersion).toBeNull();
    expect(model.read().days[date]).toEqual(day);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER opens from suspension dates, saves a guest and mat and releases the lock on return',async({page})=>{
  const model=school([],true);
  page.on('dialog',d=>d.accept());
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Back to dates');
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    await expect(frame.locator('[data-pane=class]')).toBeVisible();
    await action('Add teacher');
    await frame.locator('[data-new-teacher]').click();
    await frame.getByLabel('Guest name').fill('Visitor');
    await action('Add guest teacher');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Visitor');
    await expect(frame.getByRole('button',{name:'Plan staff',exact:true})).toHaveCount(0);
    await frame.locator('[data-add-class]').click();
    const dialog=frame.locator('dialog');
    await dialog.getByLabel('Class name').fill('Dance');
    await dialog.locator('button.primary').click();
    await expect(frame.locator('[data-pane=class]')).toContainText('Dance');
    await frame.locator('[data-suspend]').click();
    await dialog.getByLabel('Through').selectOption('2');
    await dialog.getByLabel('Reason').fill('Performance');
    await action('Suspend in draft');
    await expect(frame.locator('[data-pit-cards]')).toContainText('Math');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Performance');
    await action('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    await action('Suspension dates');
    await expect(page.locator('.stapler-dates')).toContainText('Revision 1');
    const online=model.request(admin,'stapler',{action:'read',date});
    expect(online.lock).toBeNull();
    expect(online.customClasses).toContain('Dance');
    expect(online.staff.some(p=>p.guest && p.name==='Visitor')).toBe(true);
    expect(online.lessons.find(row=>row.mat)).toMatchObject({subject:'Performance',mat:'teacher'});
    expect(online.lessons.find(row=>row.subject==='Math').pit).toBe(true);
    expect(online.appliedVersion).toBeNull();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER keeps 100 teachers and 40 classes aligned and moves a cohort at school scale',async({page})=>{
  test.setTimeout(120000);
  const model=school([],false,day=>{
    day.staff=Array.from({length:100},(_,i)=>({...day.staff[0],name:'Teacher '+(i+1),id:'staff_'+i}));
    day.formClasses=Array.from({length:40},(_,i)=>{
      const level=1+Math.floor(i/8), name=level+String.fromCharCode(65+i%8);
      return {id:name,name,level,traditional:true,venue:'Class '+name};
    });
    day.baselineRecess={1:[3],2:[4],3:[5],4:[6],5:[7]};
    day.lessons=day.formClasses.flatMap(({name,level,venue},i)=>
      Array.from({length:14},(_,p)=>p).filter(p=>p!==level+2 && p!==9).map(p=>({
        id:'row_'+i+'_'+p,className:name,subject:['Form','English','Math','Art','Music'][p%5],
        periods:String(p),venue,teachers:[day.staff[(i+7*p)%100].id],
      })));
  });
  try {
    await page.setViewportSize({width:1920,height:1080});
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-plan-meta]')).toContainText('100 teachers · 40 classes',{timeout:30000});
    const upper=frame.locator('[data-scroll=teacher]'),lower=frame.locator('[data-scroll=class]');
    await expect(upper.locator('tbody tr')).toHaveCount(100);
    await expect(lower.locator('tbody tr')).toHaveCount(40);
    await expect(lower.locator('[data-recess-group]')).toHaveCount(5);
    await expect(frame.locator('[data-comparison-status]')).toContainText('available for comparison');
    await expect(frame.locator('[data-cell-differences] summary')).toContainText('Cell differences (0)');
    const samples=await frame.locator('body').evaluate(async(body,count)=>{
      const cells=[...body.querySelectorAll('.planner-grid tbody td')];
      const frames=[];
      const at=(view,p)=>body.querySelector('[data-pane="'+view+'"] tbody tr [data-period="'+p+'"]');
      const frame=()=>new Promise(requestAnimationFrame);
      const measure=async(action,element)=>{
        await frame();
        const start=performance.now();
        element.click();
        const script=performance.now();
        void body.offsetHeight;
        const layout=performance.now();
        await frame();
        frames.push({action,script:script-start,layout:layout-start,frame:performance.now()-start});
      };
      for(let i=0;i<count;i++){
        const pane=i%2?'teacher':'class', card=at(pane,0).querySelector('[data-tile]');
        const id=card.dataset.tile;
        if(card.classList.contains('selected')) card.click();
        await measure('select',card);
        for(const [action,element,p] of [
          ['move',at(pane,9),9],['undo',body.querySelector('[data-undo]'),0],
          ['redo',body.querySelector('[data-redo]'),9],['restore',body.querySelector('[data-undo]'),0],
        ]){
          await measure(action,element);
          for(const view of ['teacher','class']){
            const selected=at(view,p).querySelector('[data-tile][aria-pressed="true"]');
            if(selected?.dataset.tile!==id || Boolean(at(view,0).querySelector('.ghost'))!==(p===9))
              throw Error(action+' did not update the selected card and comparison in '+view);
          }
          if(cells.some(cell=>!cell.isConnected)) throw Error(action+' replaced grid cells');
        }
      }
      return frames;
    },Number(process.env.STAPLER_BENCHMARK || 1));
    if(process.env.STAPLER_BENCHMARK) console.log('STAPLER timings in ms',JSON.stringify(samples));
    await frame.getByRole('button',{name:'Clear selection'}).click();
    await expect(frame.locator('[data-cell-differences] summary')).toContainText('Cell differences (0)');
    await expect.poll(()=>upper.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThan(3);
    await expect.poll(()=>lower.evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(1080);
    await page.setViewportSize({width:1280,height:720});
    await expect.poll(()=>lower.evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(720);
    await expect.poll(()=>frame.locator('[data-pane=pit]').evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(720);
    await expect.poll(()=>lower.evaluate(node=>node.clientHeight)).toBeGreaterThan(175);
    const help=frame.locator('[data-comparison] > p.hint:not([data-comparison-status])');
    await expect(frame.locator('[data-comparison-status]')).toBeVisible();
    await expect(frame.locator('[data-stapler-message]')).toContainText('undone');
    await expect(help).toBeHidden();
    await frame.locator('[data-cell-differences] summary').click();
    await expect(help).toBeVisible();
    await frame.locator('[data-cell-differences] summary').click();
    await page.setViewportSize({width:1366,height:768});
    await expect.poll(()=>lower.evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(768);
    await expect.poll(()=>frame.locator('[data-pane=pit]').evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(768);
    await expect.poll(()=>lower.evaluate(node=>node.clientHeight)).toBeGreaterThan(175);
    await lower.evaluate(node=>node.scrollTop=270);
    const labelClear=()=>lower.evaluate(node=>{
      const label=node.querySelector('.planner-recess-label strong').getBoundingClientRect();
      const header=node.querySelector('thead th').getBoundingClientRect();
      return label.top>=header.bottom && label.bottom<=node.querySelector('tfoot th').getBoundingClientRect().top;
    });
    await expect.poll(labelClear).toBe(true);
    const fit=frame.getByRole('button',{name:'Fit periods'});
    await fit.click();
    await expect(fit).toHaveAttribute('aria-pressed','true');
    await expect.poll(labelClear).toBe(true);
    await lower.evaluate(node=>node.scrollTop=0);
    for(const grid of [upper,lower])
      await expect.poll(()=>grid.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThan(3);
    await fit.click();
    await page.setViewportSize({width:1366,height:900});
    await upper.evaluate(node=>node.scrollLeft=260);
    await expect.poll(()=>lower.evaluate(node=>node.scrollLeft)).toBeGreaterThan(0);
    await expect.poll(()=>upper.evaluate(node=>node.scrollLeft)).toBe(await lower.evaluate(node=>node.scrollLeft));
    await upper.evaluate(node=>node.scrollLeft=0);
    const first=lower.locator('tbody tr').first();
    await first.locator('[data-recess-group]').click();
    await first.locator('[data-period="9"]').click();
    await expect(first.locator('[data-period="9"] [data-recess-group]')).toContainText('All 8 classes');
    await frame.locator('[data-undo]').click();
    await expect(first.locator('[data-period="3"] [data-recess-group]')).toContainText('All 8 classes');
    expect(model.read().days[date].baselineRecess[1]).toEqual([3]);
    const resize=frame.locator('.planner-resizer');
    await expect(resize).toHaveAttribute('aria-valuemin','460');
    await page.setViewportSize({width:1280,height:720});
    await expect(resize).toHaveAttribute('aria-valuemin','416');
    await resize.press('ArrowUp');
    await expect(resize).toHaveAttribute('aria-valuenow','416');
    await expect(frame.locator('.planner-workspace')).toHaveCSS('height','416px');
    await resize.press('ArrowDown');
    await expect(resize).toHaveAttribute('aria-valuenow','516');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const original of [true,false]) test('Suspending a linked teacher requires relief review in '+(original?'original STAPLER':'Plan management'),async({page})=>{
  const model=school([],false,day=>day.staff.push({...day.staff[1],id:'private_Gamma',name:'Gamma'}));
  model.writes=[];
  page.on('dialog',d=>d.accept());
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const lesson=plan.lessons[0], beta=plan.staff.find(p=>p.name==='Beta'), gamma=plan.staff.find(p=>p.name==='Gamma');
    const saved=act('save',{version:0,token:plan.token,lessons:[
      {...lesson,teachers:[beta.id],coverFor:lesson.teachers,coverRefs:[{period:0,displaced:'own'}]},
      {...lesson,id:'own',teachers:[beta.id],pit:true,subject:'Art',className:'5B'},
    ]});
    act('release',{version:saved.version,token:plan.token});
    const before=model.read();
    const {click}=await open(page,model,admin);
    await click(original?'Open STAPLER':'Start editing');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>original ? frame.getByRole('button',{name,exact:true}).click() : click(name);
    const modal=name=>page.getByRole('dialog',{name,exact:true});
    if (original) {
      await action('Manage suspensions');
      await modal('Manage suspensions').getByRole('button',{name:/Suspend teacher/}).click();
    } else await action('Suspend teacher or class');
    const suspend=modal('Suspend teacher or class');
    await suspend.getByLabel('Name').selectOption({label:'Beta'});
    await suspend.getByLabel('Through period').selectOption('0');
    await suspend.getByLabel('Reason').fill('Training');
    await suspend.getByRole('button',{name:'Suspend in draft'}).click();
    await expect(suspend).toContainText('Use Review existing relief');
    await suspend.getByRole('button',{name:'Cancel'}).click();
    expect(model.writes).toEqual([]);
    await action('Review existing relief');
    const review=modal('Review existing relief');
    await expect(review).toContainText('Displaced lesson in Card Pit · Beta · P0 · 5B · Art');
    await review.getByRole('combobox').selectOption('replace');
    await review.getByLabel(/Replacement/).selectOption({label:'Gamma'});
    await review.getByRole('button',{name:'Update draft'}).click();
    if (original) {
      await action('Save to online');
      await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    } else {
      await click('Preview draft');
      await click('Save draft');
      await expect(page.locator('main')).toContainText('Saved draft');
    }
    const final=act('read');
    expect(final.lessons).toHaveLength(2);
    expect(final.lessons.find(r=>r.subject==='Math')).toMatchObject({teachers:[gamma.id],coverFor:lesson.teachers});
    const art=final.lessons.find(r=>r.subject==='Art');
    expect(art).toMatchObject({teachers:[beta.id],periods:'0'});
    expect(art.pit).toBeFalsy();
    expect(model.read()).toEqual(before);
    expect(model.writes).toEqual(['save']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER reviews V2 linked relief and verifies an interrupted save without a second write',async({page})=>{
  const model=school();
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  model.writes=[];
  page.on('dialog',d=>d.accept());
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const lesson=plan.lessons[0], beta=plan.staff.find(p=>p.name==='Beta');
    act('save',{version:0,token:plan.token,lessons:[
      {...lesson,teachers:[beta.id],coverFor:lesson.teachers,coverRefs:[{period:0,displaced:'own'}]},
      {...lesson,id:'own',teachers:[beta.id],pit:true,subject:'Art',className:'5B'},
    ]});
    act('release',{version:1,token:plan.token});
    const {click}=await open(page,model,admin);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await frame.locator('[data-review-relief]').click();
    const dialog=page.getByRole('dialog',{name:'Review existing relief'});
    await expect(dialog).toContainText('Original lesson · Alex · P0 · 4A · Math');
    await expect(dialog).toContainText('Displaced lesson in Card Pit · Beta · P0 · 5B · Art');
    await dialog.getByRole('combobox').selectOption('remove');
    await dialog.getByRole('button',{name:'Update draft'}).click();
    await expect(frame.locator('[data-pit-cards]')).toContainText('Math');
    await expect(frame.locator('[data-scroll=teacher]')).toContainText('Art');
    await frame.locator('[data-undo]').click();
    await expect(frame.locator('[data-pit-cards]')).toContainText('Art');
    await frame.locator('[data-redo]').click();
    model.dropNextSave=true;
    await frame.locator('[data-save]').click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await click('Refresh plan');
    await expect(page.locator('main')).toContainText('Version 2');
    expect(model.writes).toEqual(['save']);
    const saved=act('read');
    expect(saved.lessons.find(l=>l.subject==='Art').pit).toBeFalsy();
    expect(saved.lessons.find(l=>l.subject==='Math' && l.pit).coverRefs[0].period).toBe(0);
    expect(saved.appliedVersion).toBeNull();
  } finally { model.db.close(); }
});

test('Officer review separates a restored lesson link from real timetable changes',async({page})=>{
  const model=school();
  try {
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const plan=act('acquire',{version:0,copyLessons:true});
    const {token}=plan, lesson=plan.lessons[0], beta=plan.staff.find(p=>p.name==='Beta');
    const saved=act('save',{version:0,token,lessons:[
      {...lesson,id:'restored'},
      {...lesson,id:'extra',teachers:[beta.id],subject:'Art',className:'5B',venue:'Studio'},
    ]});
    const {version}=act('confirm',{version:saved.version,token});
    act('release',{version,token});
    const current=model.read();
    current.days[date].staff[0].name='Alex current';
    writeRoster(model.sql,current);
    const officer=await open(page,model,duty);
    await officer.click('Start editing');
    await officer.click('Apply to Roster');
    const dialog=page.locator('dialog[open]');
    await expect(dialog.getByRole('heading',{name:'Changes to Roster · 1'})).toBeVisible();
    const changes=dialog.getByRole('table',{name:'Changes to Roster',exact:true});
    await expect(changes).toContainText('Art');
    await expect(changes).not.toContainText('Math');
    const links=dialog.getByRole('table',{name:'Changed card links'});
    await expect(links).toContainText('P0 · 4A · Math · Room · Alex current');
    await expect(links).toContainText('Card link changed');
    await expect(dialog).not.toContainText('private_');
    await officer.accept('Cancel');
    expect(model.read().days[date].lessons).toHaveLength(1);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Original STAPLER only offers approved controls and closes when a date sponsor revokes access',async({page})=>{
  const model=school();
  try {
    const request=model.request(staff,'stapler',{date,action:'request',sponsor:duty.email}).requests[0];
    const decide=decision=>model.request(duty,'stapler',{date,action:'decide',id:request.id,decision});
    decide('approve');
    const {click}=await open(page,model,staff);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-add-teacher]')).toBeDisabled();
    await expect(frame.locator('[data-add-class]')).toBeDisabled();
    await expect(frame.locator('[data-current-absences]')).toBeHidden();
    await expect(frame.locator('[data-scroll=teacher]')).toContainText('Math');
    decide('revoke');
    await frame.locator('[data-refresh-lock]').click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Math');
    await expect(page.getByRole('button',{name:'Open STAPLER'})).toHaveCount(0);
    expect(model.request(admin,'stapler',{date,action:'read'}).lock).toBeNull();
  } finally {model.db.close();}
});

for (const width of [390,1440]) test('STAPLER keeps aSc and Deploy order with active cards before comparisons at '+width,async({page})=>{
  await page.setViewportSize({width,height:900});
  const deploy={classes:['Z','A'].map(short=>({id:short,name:short,short,levels:[1,1,null,null,null,null]})),
    subjects:[],ip:{rows:[['P1','TG10'],['P2','TG1'],['P1','TG2']].map(([level,name])=>
      ({id:name,name,level,classIds:[],teachers:{}}))}};
  const expected=[...levelRows(deploy).values()].flat().map(row=>row.name);
  const model=school([],true,day=>{
    day.staff[0].name='Zed';
    day.staff[1].name='Aster';
    day.lessons=['2A','2A','1A','1Z','2Z','TG1','TG2','TG10','1Z, 1A · TG2'].map((className,i)=>({
      id:'lesson'+i,subject:'Subject '+i,periods:String(i===1 ? 0 : i),className,
      teachers:[day.staff[i===1?1:0].id],...(className.startsWith('TG') && {groupOnly:true})}));
  });
  try {
    model.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(deploy));
    const data=model.read();
    data.days[date].staff.reverse();
    writeRoster(model.sql,data);
    const act=(action,values)=>model.request(admin,'stapler',{date,action,revision:0,...values});
    const {token,lessons}=act('acquire',{version:0,copyLessons:true});
    const saved=act('save',{token,version:0,lessons:lessons.map((row,i)=>i<2 ?
      {...row,subject:'Changed '+i} : i===2 ? {...row,periods:'1'} : row)});
    act('release',{token,version:saved.version});
    const before=act('read');
    const names=new Map(before.staff.map(p=>[p.id,p.name]));
    const rows=teacher=>plannerGridRows(before.lessons,names,{teacher,order:before.rowOrder}).rows;
    expect(rows(true).map(r=>r.name)).toEqual(['Zed','Aster']);
    expect(rows(false).map(r=>r.name)).toEqual(expected);
    expect(rows(false).find(r=>r.name==='TG2').cells.get(8)).toHaveLength(1);
    const {click}=await open(page,model,admin,date,true);
    await click('Preview STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const labels=type=>frame.locator('[data-pane='+type+'] tbody tr[data-row-name] th.planner-name > span:first-child');
    await expect(labels('teacher')).toHaveText(['Zed','Aster']);
    await expect(labels('class')).toHaveText(expected);
    const cell=(type,name,p)=>frame.locator('[data-pane='+type+'] tr[data-row-name="'+name+'"] td[data-period="'+p+'"]');
    await expect(cell('class','tg2',8)).toContainText('Subject 8');
    await expect(cell('class','tg2',8)).not.toHaveAttribute('data-target','class');
    await expect(cell('class','1a',2).locator('.ghost')).toHaveCount(1);
    await expect(cell('class','1a',1).locator('.planner-tile:not(.ghost)')).toHaveCount(1);
    for (const [type,name,n] of [['teacher','zed',1],['class','2a',2]]) {
      const bounds=await cell(type,name,0).locator('.planner-tile').evaluateAll(cards=>cards.map(card=>{
        const {top,bottom}=card.getBoundingClientRect();
        return {top,bottom,grey:card.classList.contains('ghost')};
      }));
      expect(bounds.map(b=>b.grey)).toEqual([...Array(n).fill(false),...Array(n).fill(true)]);
      expect(Math.max(...bounds.slice(0,n).map(b=>b.bottom))).toBeLessThanOrEqual(bounds[n].top);
    }
    await frame.locator('[data-comparison-toggle]').uncheck();
    await expect(cell('class','2a',0).locator('.planner-tile')).toHaveCount(2);
    await frame.locator('[data-comparison-toggle]').check();
    await expect(labels('class')).toHaveText(expected);
    const after=act('read');
    expect(after.lock).toBeNull();
    expect(after.version).toBe(before.version);
    expect(after.lessons).toEqual(before.lessons);
    expect(after.staff).toEqual(before.staff);
  } finally {model.db.close();}
});

test('Original STAPLER preview reads saved grids without recovery, a lock or any write',async({page})=>{
  const model=school([],true), requests=[];
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Back to dates');
    const preview=page.getByRole('button',{name:'Preview STAPLER',exact:true});
    await expect(preview).toBeVisible();
    await expect(page.getByRole('button',{name:'Add new suspension date'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Create blank standalone plan'})).toHaveCount(0);
    const saved=()=>model.request(admin,'stapler',{action:'read',date});
    const before=saved();
    expect(before.lock).toBeNull();
    page.on('request',req=>{
      if(req.url().endsWith('/api/stapler')) requests.push(req.postDataJSON());
    });
    await preview.click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-editing-lock]')).toContainText('No editing lock taken');
    for(const name of ['teacher','class','pit']) await expect(frame.locator('[data-pane='+name+']')).toBeVisible();
    for(const name of ['save','confirm','import','suspend','add-teacher','add-class','plan-date'])
      await expect(frame.locator('[data-'+name+']')).toBeDisabled();
    await expect(frame.locator('[data-period-apply]')).toHaveCount(0);
    await frame.locator('[data-filter=teacher]').fill('Alex');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Math');
    await frame.locator('[data-comparison-toggle]').uncheck();
    await frame.locator('[data-refresh-lock]').click();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Refreshed');
    await frame.getByRole('button',{name:'Close preview'}).click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(preview).toBeVisible();
    expect(requests).toEqual([{action:'read',date},{action:'read',date}]);
    expect(saved().lock).toBeNull();
    expect(saved().lessons).toEqual(before.lessons);
    expect(saved().version).toBe(before.version);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER retains comparison on reopening edits and shows a failed recovery inside the planner',async({page})=>{
  const model=school([],true);
  model.tabKey=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-comparison-toggle]')).toBeEnabled();
    await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('Full','QuotaExceededError');};});
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    await cell(0).locator('[data-tile]').press('Enter');
    await cell(3).press('Space');
    await expect(cell(3).locator('[data-tile]')).toBeFocused();
    await expect(frame.locator('[data-editing-lock]')).toContainText('Browser recovery is unavailable');
    await frame.locator('[data-manage]').click();
    await click('Open STAPLER');
    await expect(frame.locator('[data-comparison-toggle]')).toBeEnabled();
    await expect(frame.locator('[data-cell-differences] summary')).toContainText('Cell differences (2)');
    await expect(cell(0).locator('.ghost')).toHaveCount(1);
    await expect(cell(3)).toContainText('Math');
    await frame.locator('[data-suspend]').click();
    await expect(frame.locator('dialog [name=targetId] option')).toHaveText(['Alex','Beta']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER opens neither preview nor editing on a changed school clock',async({page})=>{
  const model=school([],true);
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Back to dates');
    await expect(page.getByRole('button',{name:'Preview STAPLER'})).toBeVisible();
    setupDispatch(model.sql);
    const settings=preferences(model.sql);
    settings.timing.periodStarts[2]='08:05';
    savePreferences(model.sql,settings);
    await click('Preview STAPLER');
    await expect(page.locator('.stapler-dates')).toContainText('School times changed');
    await click('Open STAPLER');
    await expect(page.locator('main')).toContainText('School times changed. Refresh Roster and review this date again.');
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(model.request(admin,'stapler',{action:'read',date}).lock).toBeNull();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER offers saved teachers for suspension on a blank starting day',async({page})=>{
  const model=school();
  try {
    const {click}=await open(page,model,admin);
    await click('Start blank');
    await page.getByRole('dialog').getByRole('button',{name:'Start blank plan'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await frame.locator('[data-suspend]').click();
    const dialog=frame.locator('dialog');
    await expect(dialog.locator('[name=targetId] option')).toHaveText(['Alex','Beta']);
    await dialog.getByLabel('Name').selectOption({label:'Beta'});
    await dialog.getByLabel('Through').selectOption('2');
    await dialog.getByLabel('Reason').fill('Lab setup');
    await dialog.getByRole('button',{name:'Suspend in draft'}).click();
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Lab setup');
    await expect(frame.locator('[data-comparison-toggle]')).toBeDisabled();
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER exports only the verified week and uses the unsaved plan for the selected day',async({page})=>{
  const model=school([],true);
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    await cell(0).locator('[data-tile]').click();
    await cell(2).click();
    const exportWeek=frame.locator('[data-export-week]');
    await expect(exportWeek).toBeEnabled();
    const [file]=await Promise.all([page.waitForEvent('download'),exportWeek.click()]);
    const {default:ExcelJS}=await import('exceljs');
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await file.path()));
    const teachers=book.getWorksheet('Teachers');
    expect(teachers.getCell('A1').value).toContain('Odd week · Unsaved draft');
    expect(teachers.getCell('G3').value).toContain('Math');
    expect(teachers.getCell('E4').value).toContain('Tuesday art');
    for(const sheet of book.worksheets)
      expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/private_|Other week|2099-01-12/);
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    model.db.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.weekBasis') WHERE version=0");
    await exportWeek.click();
    await expect(frame.locator('[data-stapler-message]')).toContainText(/original import cannot be verified/i);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER edits a custom class break through the grid, Pit and save',async({page})=>{
  const model=school([],true);
  page.on('dialog',d=>d.accept());
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const modal=name=>page.getByRole('dialog',{name,exact:true});
    await frame.locator('[data-add-class]').click();
    await frame.locator('dialog').getByLabel('Class name').fill('Dance');
    await frame.locator('dialog button.primary').click();
    await action('Manage recess');
    const breaks=modal('Manage recess');
    await breaks.getByLabel('Dance').check();
    await breaks.getByLabel('From period').selectOption('1');
    await breaks.getByLabel('Through period').selectOption('2');
    await breaks.getByRole('button',{name:'Add recess'}).click();
    const row=frame.locator('[data-pane=class] tbody tr').filter({hasText:'Dance'});
    const cell=n=>row.locator('[data-period="'+n+'"]');
    await expect(cell(1)).toContainText('Recess');
    await expect(cell(2)).toContainText('Recess continues');
    await action('Move recess for Dance');
    await modal('Move recess').getByRole('button',{name:'Send recess to Pit'}).click();
    await expect(frame.locator('[data-pit-cards]')).toContainText('Dance');
    await expect(cell(1)).not.toContainText('Recess');
    await action('Place recess for Dance');
    const place=modal('Place recess');
    await place.getByLabel('Start at').selectOption('4');
    await place.getByRole('button',{name:'Place recess'}).click();
    await expect(cell(4)).toContainText('Recess');
    await action('Undo');
    await expect(frame.locator('[data-pit-cards]')).toContainText('Dance');
    await action('Redo');
    await expect(cell(5)).toContainText('Recess continues');
    await action('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    await expect(cell(4)).toContainText('Recess');
    const marker=frame.getByRole('button',{name:'Move recess for Dance'});
    // Reaching a cell below the window scrolls the frame during the
    // gesture and cancels the native drag before it starts.
    await expect.poll(()=>cell(7).evaluate(cell=>{
      const r=cell.getBoundingClientRect();
      return cell.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })).toBe(true);
    await marker.dragTo(cell(7));
    await expect(cell(7)).toContainText('Recess');
    await marker.dragTo(frame.locator('[data-pit-cards]'));
    await expect(frame.locator('[data-pit-cards]')).toContainText('Dance');
    await action('Reset recesses');
    await modal('Reset recesses').getByRole('button',{name:'Reset recesses'}).click();
    await expect(cell(1)).toContainText('Recess');
    await frame.locator('[data-suspend]').click();
    const dialog=frame.locator('dialog');
    await dialog.getByLabel('Target').selectOption('class');
    await dialog.getByLabel('Name').selectOption({label:'Dance'});
    await dialog.getByLabel('From').selectOption('2');
    await dialog.getByLabel('Through').selectOption('2');
    await dialog.getByLabel('Reason').fill('Assembly');
    await action('Suspend in draft');
    await expect(cell(2)).toContainText('Assembly');
    await expect(frame.locator('[data-pit-cards]')).toContainText('Dance');
    await action('Undo');
    await expect(cell(2)).toContainText('Recess continues');
    const online=model.request(admin,'stapler',{action:'read',date});
    expect(online.lessons.filter(r=>r.recess)).toMatchObject([{className:'Dance',periods:'4,5',defaultPeriods:'1,2'}]);
    expect(model.read().days[date].lessons).toHaveLength(1);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Cancelling a parked individual recess over shared teaching keeps both classes and the Pit intact',async({page})=>{
  const model=school([],false,day=>{day.lessons[0].className='4A, Dance · Blue';day.lessons[0].periods='3';});
  model.writes=[];
  try {
    await page.setViewportSize({width:1500,height:1000});
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const modal=name=>page.getByRole('dialog',{name,exact:true});
    await action('Manage recess');
    const breaks=modal('Manage recess');
    await breaks.getByLabel('Dance').check();
    await breaks.getByLabel('From period').selectOption('1');
    await breaks.getByLabel('Through period').selectOption('1');
    await breaks.getByRole('button',{name:'Add recess'}).click();
    await action('Move recess for Dance');
    await modal('Move recess').getByRole('button',{name:'Send recess to Pit'}).click();
    const pit=frame.locator('[data-pit-cards]');
    const marker=pit.getByRole('button',{name:'Place recess for Dance'});
    const cells=frame.locator('[data-pane=class] tbody tr [data-period="3"]');
    const target=frame.getByRole('cell',{name:/^Dance P3 ·/});
    const placed=cells.locator('[data-tile]').filter({hasText:'Math'});
    await expect(placed).toHaveCount(2);
    for (const accept of [false,true]) {
      await marker.dragTo(target);
      const review=modal('Review recess change');
      await expect(review).toContainText('4A, Dance · Blue');
      await expect(review).toContainText('1 lesson card');
      if (accept) await review.getByRole('button',{name:'Move to Card Pit'}).click();
      else await page.keyboard.press('Escape');
      await expect(review).toHaveCount(0);
      await expect(placed).toHaveCount(accept?0:2);
      await expect(marker).toHaveCount(accept?0:1);
      await expect(pit.locator('[data-tile]').filter({hasText:'Math'})).toHaveCount(accept?1:0);
    }
    await action('Undo');
    await expect(placed).toHaveCount(2);
    await expect(marker).toHaveCount(1);
    await expect(pit).not.toContainText('Math');
    expect(model.writes).toEqual([]);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER marks only the linked group and removes the mat independently',async({page})=>{
  const group='4A, 4B · Blue';
  const model=school([{id:'r',className:'4A · Red',subject:'Music',periods:'0',venue:'Hall',teachers:['private_Beta']}],
    true,day=>day.lessons[0].className=group);
  page.on('dialog',d=>d.accept());
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const modal=name=>page.getByRole('dialog',{name,exact:true});
    const manage=modal('Manage suspensions');
    await action('Manage suspensions');
    await manage.getByRole('button',{name:/Suspend teacher/}).click();
    const form=modal('Suspend teacher or class');
    await form.getByLabel('Target').selectOption('class');
    await form.getByLabel('Name').selectOption(group);
    await form.getByLabel('Through period').selectOption('1');
    await form.getByLabel('Reason').fill('Trip');
    await form.getByRole('button',{name:'Suspend in draft'}).click();
    const cells=n=>frame.locator('[data-pane=class] tbody tr [data-period="'+n+'"]').filter({hasText:'Blue · Trip'});
    const pit=frame.locator('[data-pit-cards]');
    await expect(cells(0)).toHaveCount(2);
    await expect(cells(1)).toHaveCount(2);
    await expect(cells(2)).toHaveCount(0);
    await expect(pit).toContainText('Math');
    await expect(pit).not.toContainText('Music');
    await action('Export Classic 4.3 JSON');
    const classic=modal('Export Classic 4.3 JSON');
    await expect(classic).toContainText('Classic cannot retain suspension markers');
    await expect(classic.getByRole('button',{name:'Download Classic JSON'})).toHaveCount(0);
    await page.keyboard.press('Escape');
    await action('Download recovery JSON');
    const download=page.waitForEvent('download');
    await modal('Download recovery JSON').getByRole('button',{name:'Download JSON'}).click();
    const buffer=await readFile(await (await download).path());
    expect(String(buffer)).not.toMatch(/private_|@gsps|currentAbsences/);
    await action('Undo');
    await expect(cells(0)).toHaveCount(0);
    for (const replace of [false,true]) {
      await action('Import JSON');
      const upload=modal('Import JSON');
      await upload.getByLabel('Recovery JSON').setInputFiles({name:'group.json',mimeType:'application/json',buffer});
      await expect(upload.getByText('Review incoming lessons')).toBeVisible();
      const agree=upload.getByRole('checkbox',{name:/Replace my current draft/});
      await expect(agree).not.toBeChecked();
      await agree.check();
      await upload.getByRole('button',{name:replace?'Replace draft':'Cancel'}).click();
      await expect(cells(0)).toHaveCount(replace?2:0);
      await expect(pit.locator('[data-tile]').filter({hasText:'Math'})).toHaveCount(replace?1:0);
      await expect(pit).not.toContainText('Music');
    }
    await action('Undo');
    await expect(cells(1)).toHaveCount(0);
    await action('Redo');
    await action('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    await expect(cells(1)).toHaveCount(2);
    const online=model.request(admin,'stapler',{action:'read',date});
    expect(online.lessons.filter(r=>r.mat)).toMatchObject([{className:group,subject:'Trip'}]);
    await action('Manage suspensions');
    await manage.getByRole('button',{name:'Remove mat'}).click();
    await modal('Remove suspension mat').getByRole('button',{name:'Remove mat'}).click();
    await expect(cells(0)).toHaveCount(0);
    await expect(pit).toContainText('Math');
    expect(model.read().days[date].lessons).toHaveLength(2);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER previews an older confirmation with its own lessons and no lock',async({page})=>{
  const model=school([],true);
  try {
    const request=(action,extra)=>model.request(admin,'stapler',{date,action,revision:0,...extra});
    const start=request('acquire',{version:0,copyLessons:true});
    const command={token:start.token,reviewedStarts:start.schoolPeriodStarts};
    request('save',{...command,version:0,lessons:start.lessons});
    request('confirm',{...command,version:1});
    request('save',{...command,version:2,lessons:[{...start.lessons[0],subject:'New subject'}]});
    request('release',{...command,version:3});
    const {click}=await open(page,model,admin,date,true);
    await click('Preview confirmed revision 2');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-editing-lock]')).toContainText('Confirmed revision 2 · Latest saved revision 3');
    await expect(frame.locator('[data-pane=class] [data-tile]')).toContainText('Math');
    await expect(frame.locator('[data-save]')).toBeDisabled();
    await frame.locator('[data-refresh-lock]').click();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Refreshed · Revision 2');
    await frame.getByRole('button',{name:'Close preview'}).click();
    await click('Preview STAPLER');
    await expect(frame.locator('[data-plan-meta]')).toContainText('Viewing revision 3 · Confirmed revision 2');
    await expect(frame.locator('[data-pane=class] [data-tile]')).toContainText('New subject');
    expect(request('read').lock).toBeNull();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A rejected request stays on the dates list and offers a fresh request without plan details',async({page})=>{
  const model=school([],true);
  try {
    const request=model.request(staff,'stapler',{date,action:'request',sponsor:duty.email}).requests[0];
    model.request(duty,'stapler',{date,action:'decide',id:request.id,decision:'reject',comment:'Please check dates'});
    const {click}=await open(page,model,staff,date,true);
    await expect(page.locator('.stapler-dates tbody')).toContainText('Request rejected');
    await expect(page.locator('.stapler-dates tbody')).not.toContainText('No saved plan');
    await click('View request');
    await expect(page.locator('main')).toContainText('Please check dates');
    await page.getByLabel('SMC sponsor').selectOption(duty.email);
    await click('Request planning access');
    await expect(page.locator('main')).toContainText('pending');
    await click('Back to dates');
    await expect(page.locator('.stapler-dates tbody')).toContainText('Access requested');
    await expect(page.locator('main')).not.toContainText('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A dropped move reply verifies only that date change and never resends it',async({page})=>{
  const model=school([],true),actions=[];
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await editor.click('Back to dates');
    await expect(page.getByRole('button',{name:'Change date'})).toBeEnabled();
    page.on('request',request=>{
      if(request.url().endsWith('/api/stapler')) actions.push(request.postDataJSON().action);
    });
    model.interruptAfter='movePlan';
    await editor.click('Change date');
    await page.getByRole('dialog').getByLabel('New suspension date').fill('2099-01-08');
    await editor.accept('Change date');
    await expect(page.locator('.stapler-dates')).toContainText('Verified after the connection was interrupted. Moved · 2099-01-05 · to 2099-01-08');
    expect(actions).toEqual(['prepareDateChange','movePlan','checkDateChange','dates']);
    const next=model.request(admin,'stapler',{date:'2099-01-08',action:'read'});
    expect(next.lessons[0].subject).toBe('Math');
    expect(next.lock).toBeNull();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('An unsent reset never claims success and an in use plan explains why it cannot change',async({page})=>{
  const model=school();
  try {
    const editor=await open(page,model,admin,date,true);
    await editor.click('Add new suspension date');
    await startInManagement(page);
    await editor.click('Back to dates');
    model.interruptBefore='resetPlan';
    await editor.click('Reset plan');
    await editor.accept('Reset plan');
    await expect(page.locator('.stapler-dates')).toContainText('Unable to verify Reset plan');
    expect(model.request(admin,'stapler',{date,action:'read'}).lessons[0].subject).toBe('Math');
    model.request(duty,'stapler',{date,action:'acquire',version:0,revision:0});
    await editor.click('Delete plan');
    const dialog=page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('being edited');
    await expect(dialog.getByRole('button',{name:'Delete plan'})).toHaveCount(0);
    await dialog.getByRole('button',{name:'Close'}).click();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER round trips an unsaved move through Classic 4.3 and recovery JSON',async({page})=>{
  const model=school([],true);
  model.writes=[];
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    const dialog=name=>page.getByRole('dialog',{name,exact:true});
    const download=async(title,button)=>{
      await action(title);
      const pending=page.waitForEvent('download');
      await dialog(title).getByRole('button',{name:button,exact:true}).click();
      const file=await pending;
      const bytes=await readFile(await file.path());
      expect(String(bytes)).not.toMatch(/private_|@gsps|stapler_locks|v2Import|currentAbsences/);
      return bytes;
    };
    await cell(0).locator('[data-tile]').click();
    await cell(4).click();
    const backup=await download('Download recovery JSON','Download JSON');
    const classic=await download('Export Classic 4.3 JSON','Download Classic JSON');
    expect(JSON.parse(String(classic))).toMatchObject({version:'4.3',selectedDate:date,
      tiles:[{teacher:'Alex',assignedPeriod:4,subject:'Math'}]});
    for(const buffer of [classic,backup]) {
      await action('Undo');
      await expect(cell(0).locator('[data-tile]')).toContainText('Math');
      await action('Import JSON');
      const upload=dialog('Import JSON');
      await upload.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',buffer});
      await expect(upload.getByText('Review incoming lessons')).toBeVisible();
      const replace=upload.getByRole('button',{name:'Replace draft'});
      await expect(replace).toBeDisabled();
      await upload.getByRole('checkbox',{name:/Replace my current draft/}).check();
      await replace.click();
      await expect(cell(4).locator('[data-tile]')).toContainText('Math');
    }
    expect(model.writes).toEqual([]);
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER compares a past day in preview without reopening the saved plan for edits',async({page})=>{
  const model=school([],true);
  try {
    const {stapler}=await import('../server/roster-stapler.mjs');
    const command=(action,body={})=>model.request(admin,'stapler',{date,action,...body});
    const start=command('acquire',{version:0,revision:0,copyLessons:true});
    const saved=command('save',{token:start.token,version:0,revision:0,
      lessons:start.lessons.map(row=>({...row,periods:'2'}))});
    command('release',{version:saved.version,token:start.token});
    const actions=[];
    model.request=(who,action,body)=>{
      expect(action).toBe('stapler');
      actions.push(body.action);
      return stapler(model.sql,who,body,0,Date.parse('2099-01-06T00:01:00+08:00'));
    };
    const {click}=await open(page,model,admin,date,true);
    await expect(page.locator('.stapler-dates')).toContainText('Past date');
    await expect(page.locator('.stapler-dates')).toContainText('Past dates are view only.');
    await expect(page.locator('.stapler-dates tbody tr td').nth(4)).toContainText('View only');
    await expect(page.locator('.stapler-dates tbody')).not.toContainText('Available');
    await expect(page.locator('.stapler-dates')).not.toContainText('Published history');
    await click('Preview STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-comparison-toggle]')).toBeEnabled();
    await expect(frame.locator('[data-pane=teacher] [data-period="0"] .ghost')).toContainText('Math');
    await expect(frame.locator('[data-pane=class] [data-period="2"] [data-tile]')).toContainText('Math');
    await expect(frame.locator('[data-save]')).toBeDisabled();
    await frame.locator('[data-comparison-toggle]').uncheck();
    await expect(frame.locator('.ghost')).toHaveCount(0);
    expect(actions).toEqual(['dates','read']);
    await frame.getByRole('button',{name:'Close preview'}).click();
    await click('View');
    await click('History');
    await click('Inspect v0');
    const review=page.getByRole('dialog',{name:'Saved revision 0'});
    await review.getByText('Inspect saved grids and cards').click();
    await expect(review.getByRole('table',{name:'Saved Teachers'})).toContainText('Math');
    await expect(review.getByRole('table',{name:'Saved Classes'})).toContainText('4A');
    await expect(review.getByRole('button',{name:/Restore/})).toHaveCount(0);
    expect(actions).toEqual(['dates','read','read','reviewHistory']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const exit of ['button','Escape','slow read']) test('Upload preview announces a delayed workspace and closes with '+exit,async({page})=>{
  const model=school([],true);
  const pending=Promise.withResolvers();
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    // Let the date read finish before intercepting the preview read.
    await expect(page.getByRole('button',{name:'Preview upload',exact:true})).toBeEnabled();
    const started=Promise.withResolvers();
    await page.route(exit==='slow read'?'**/api/stapler':'**/stapler-editor.js',async route=>{
      started.resolve();
      await pending.promise;
      await route.fallback();
    },{times:1});
    await click('Preview upload');
    await started.promise;
    const dialog=page.getByRole('dialog',{name:'STAPLER workspace'});
    await expect(dialog.getByRole('status')).toContainText('Loading STAPLER preview');
    await expect(dialog.locator('iframe')).toHaveAttribute('aria-busy','true');
    await expect(dialog.getByRole('button',{name:'Cancel loading'})).toBeFocused();
    if (exit!=='Escape') await dialog.getByRole('button',{name:'Cancel loading'}).click();
    else await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await click('Preview upload');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Math');
    pending.resolve();
    await expect(dialog.locator('iframe')).toHaveAttribute('aria-busy','false');
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await frame.getByRole('button',{name:'Close preview'}).click();
    expect(model.request(admin,'stapler',{action:'read',date}).initialised).toBe(false);
    expect(model.errors).toEqual([]);
  } finally { pending.resolve(); model.db.close(); }
});

for (const [width,height] of [[320,568],[390,844],[844,390]]) test('Small screen STAPLER jumps between the original panes at '+width,async({page})=>{
  const model=school([],true);
  try {
    await page.setViewportSize({width,height});
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await click('Preview upload');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const nav=frame.getByRole('navigation',{name:'Jump to planner section'});
    await expect(nav).toBeInViewport();
    const jump=name=>nav.getByRole('button',{name,exact:true});
    const pane=name=>frame.locator('[data-pane="'+name+'"]');
    const view=frame.locator('[data-view="teacher"]');
    await view.click();
    await expect(jump('Teachers')).toBeDisabled();
    await expect(jump('Classes')).toBeEnabled();
    await view.click();
    for (const [label,section] of [['Teachers','teacher'],['Classes','class'],['Pit','pit']]) {
      await jump(label).press('Enter');
      await expect(pane(section)).toBeFocused();
      await expect(pane(section)).toBeInViewport();
      // Chromium can report a fractional intersection for sticky content
      // in an iframe. Check the actual edges rounded to CSS pixels too.
      await expect(nav).toBeInViewport({ratio:.99});
      const target=await pane(section).boundingBox(),bar=await nav.boundingBox();
      expect(Math.round(bar.y)).toBeGreaterThanOrEqual(0);
      expect(Math.round(bar.x)).toBeGreaterThanOrEqual(0);
      expect(Math.round(bar.x+bar.width)).toBeLessThanOrEqual(width);
      expect(Math.round(bar.y+bar.height)).toBeLessThanOrEqual(height);
      expect(target.y).toBeGreaterThanOrEqual(bar.y+bar.height-1);
      expect(target.y).toBeLessThan(height-80);
    }
    await jump('Controls').click();
    await expect(view).toBeInViewport();
    await expect(frame.locator('[data-save]')).toBeDisabled();
    await expect(frame.locator('[data-editing-lock]')).toContainText('No editing lock taken.');
    expect(await nav.evaluate(n=>n.ownerDocument.documentElement.scrollWidth)).toBe(width);
    await page.setViewportSize({width:1366,height:768});
    await expect(nav).toBeHidden();
    await frame.getByRole('button',{name:'Close preview'}).click();
    expect(model.request(admin,'stapler',{action:'read',date}).initialised).toBe(false);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Small screen STAPLER retains a selected lesson through the Pit and back to class',async({page})=>{
  const model=school([],true);
  try {
    await page.setViewportSize({width:320,height:568});
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const jump=name=>frame.getByRole('navigation',{name:'Jump to planner section'}).getByRole('button',{name,exact:true}).click();
    const cell=(pane,period)=>frame.locator('[data-pane="'+pane+'"] tbody tr').first().locator('[data-period="'+period+'"]');
    await jump('Teachers');
    const lesson=cell('teacher',0).locator('[data-tile]');
    await lesson.click();
    await jump('Pit');
    await expect(lesson).toHaveAttribute('aria-pressed','true');
    await frame.locator('[data-pit-selected]').click();
    const parked=frame.locator('[data-pit-cards] [data-tile]');
    await expect(parked).toContainText('Math');
    await jump('Classes');
    await expect(parked).toHaveAttribute('aria-pressed','true');
    await cell('class',1).click();
    for (const pane of ['teacher','class']) await expect(cell(pane,1).locator('[data-tile]')).toContainText('Math');
    await jump('Controls');
    await frame.locator('[data-undo]').click();
    await expect(parked).toContainText('Math');
    await frame.locator('[data-undo]').click();
    await expect(lesson).toContainText('Math');
    expect(model.request(admin,'stapler',{action:'read',date}).version).toBe(0);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

for (const width of [390,1366]) test('A verified upload opens the original STAPLER grids directly at '+width,async({page})=>{
  const model=school([],true);
  try {
    const data=model.read();
    data.days[date].lessons[0].subject='Changed subject';
    writeRoster(model.sql,data);
    const starting=()=>model.request(admin,'stapler',{action:'read',date});
    const calls=[];
    page.on('request',req=>{
      if (req.url().endsWith('/api/stapler')) calls.push(req.postDataJSON());
    });
    await page.setViewportSize({width,height:820});
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    const source=page.locator('.stapler-source');
    await expect(source).toContainText('Uploaded baseline · Odd week');
    await expect(source).toContainText('2 teachers · 1 lesson · 0 recess blocks');
    await expect(source).toContainText('The working day below differs from the upload.');
    await click('Preview upload');
    const check=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(check.locator('[data-editing-lock]')).toContainText('No plan created. No editing lock taken.');
    const openDate=check.locator('.planner-heading time');
    await expect(openDate).toBeVisible();
    await expect(openDate).toHaveText('Mon, 5 Jan 2099');
    await expect(openDate).toHaveAttribute('datetime',date);
    await expect(check.locator('[data-pane=teacher]')).toContainText('Math');
    await expect(check.locator('[data-pane=class]')).not.toContainText('Changed subject');
    await expect(check.locator('[data-save]')).toBeDisabled();
    await check.locator('[data-refresh-lock]').click();
    await expect(check.locator('[data-stapler-message]')).toContainText('Refreshed · Uploaded baseline');
    await expect(openDate).toHaveText('Mon, 5 Jan 2099');
    await check.getByRole('button',{name:'Close preview'}).click();
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(calls.map(c=>c.action)).toEqual(['dates','read','read','read']);
    await click('Copy these lessons once');
    await expect(page.getByRole('dialog')).toContainText('edited lessons');
    await page.keyboard.press('Escape');
    expect(starting().initialised).toBe(false);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    await click('Start blank');
    await expect(page.getByRole('dialog')).toContainText('without lessons or a starting comparison');
    await page.keyboard.press('Escape');
    await click('Start from uploaded baseline');
    await expect(page.getByRole('dialog')).toContainText(date);
    await page.keyboard.press('Escape');
    expect(starting().initialised).toBe(false);
    await click('Start from uploaded baseline');
    await page.getByRole('dialog').getByRole('button',{name:'Start STAPLER'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-source]')).toHaveText('Uploaded baseline · odd week');
    for(const pane of ['teacher','class']) {
      const grid=frame.locator('[data-pane='+pane+']');
      await expect(grid).toContainText('Math');
      await expect(grid).not.toContainText('Changed subject');
    }
    await expect(frame.locator('[data-comparison-toggle]')).toBeEnabled();
    await frame.getByRole('button',{name:'Suspension dates'}).click();
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
    const prior=calls.length;
    await click('Preview upload');
    await expect(frame.locator('[data-editing-lock]')).toContainText('Saved plan unchanged');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Math');
    await expect(frame.locator('[data-pane=class]')).not.toContainText('Changed subject');
    await expect(frame.locator('[data-save]')).toBeDisabled();
    await frame.locator('[data-refresh-lock]').click();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Refreshed · Uploaded baseline');
    await frame.getByRole('button',{name:'Close preview'}).click();
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(calls.slice(prior)).toMatchObject([{action:'read',previewSource:true},{action:'read',previewSource:true}]);
    await click('Preview STAPLER');
    await expect(frame.locator('[data-source]')).toHaveText('Uploaded baseline · odd week');
    expect(calls.filter(c=>c.action==='acquire')).toHaveLength(1);
    expect(calls.some(c=>['save','confirm','apply'].includes(c.action))).toBe(false);
    expect(starting().lock).toBeNull();
    expect(model.read().days[date].lessons[0].subject).toBe('Changed subject');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Choosing an edited working day starts the reviewed lessons and leaves the original upload untouched',async({page})=>{
  const model=school([],true);
  try {
    const data=model.read();
    data.days[date].lessons[0].subject='Working day edit';
    writeRoster(model.sql,data);
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await click('Copy these lessons once');
    const prompt=page.getByRole('dialog');
    await expect(prompt).toContainText('The uploaded baseline stays unchanged.');
    await prompt.getByRole('button',{name:'Start from working day'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-source]')).toHaveText('Working day at start');
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Working day edit');
    await frame.getByRole('button',{name:'Suspension dates'}).click();
    await expect(page.locator('main')).toContainText('A later upload cannot replace this plan.');
    const {sourceWeeks}=await import('../server/roster-baselines.mjs');
    expect(sourceWeeks(model.sql,date).load().days[0].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const uploaded of [false,true]) test('Working day asks before taking a lock and opens the original grids · upload '+uploaded,async({page})=>{
  const model=school([],uploaded);
  try {
    const calls=[];
    page.on('request',r=>{
      if (r.url().endsWith('/api/stapler')) calls.push(r.postDataJSON().action);
    });
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await click('Copy these lessons once');
    const review=page.getByRole('dialog',{name:'Start from working day'});
    await expect(review).toContainText(date);
    await expect(review.getByLabel('After starting')).toHaveValue('planner');
    await review.getByRole('button',{name:'Cancel'}).click();
    expect(calls).toEqual(['dates','read']);
    expect(model.request(admin,'stapler',{date,action:'read'}).initialised).toBe(false);
    await click('Copy these lessons once');
    await review.getByRole('button',{name:'Start from working day'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    for (const pane of ['teacher','class'])
      await expect(frame.locator('[data-pane='+pane+']')).toContainText('Math');
    await expect(frame.locator('[data-source]')).toHaveText('Working day at start');
    expect(calls).toEqual(['dates','read','acquire']);
    await frame.getByRole('button',{name:'Suspension dates'}).click();
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
    expect(model.request(admin,'stapler',{date,action:'read'}).lock).toBeNull();
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('STAPLER uses the same midnight bell as the personal timetable in preview and after acquisition',async({page})=>{
  const model=school([],true);
  try {
    setupDispatch(model.sql);
    const settings=preferences(model.sql);
    settings.timing.periodStarts[16]='23:50';
    savePreferences(model.sql,settings);
    model.periodStarts=settings.timing.periodStarts;
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const check=async()=>{
      for (const pane of ['teacher','class'])
        await expect(frame.locator('[data-pane='+pane+']')).toContainText(/23:50.*24:00/);
    };
    await click('Preview upload');
    await check();
    await frame.getByRole('button',{name:'Close preview'}).click();
    expect(model.request(admin,'stapler',{date,action:'read'}).lock).toBeNull();
    await click('Start from uploaded baseline');
    await page.getByRole('dialog').getByRole('button',{name:'Start STAPLER'}).click();
    await check();
    await frame.getByRole('button',{name:'Suspension dates'}).click();
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
    expect(model.request(admin,'stapler',{date,action:'read'}).lock).toBeNull();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Open STAPLER leaves an incompatible inherited clock unlocked for a manager to correct', async({page})=>{
  const model=school();
  try {
    const start=model.request(admin,'stapler',{action:'acquire',date,copyLessons:true,version:0,revision:0});
    model.request(admin,'stapler',{action:'release',date,token:start.token});
    setupDispatch(model.sql);
    const prefs=preferences(model.sql);
    for (let p=0;p<17;p++) prefs.timing.periodStarts[p]='06:'+String(p*2).padStart(2,'0');
    savePreferences(model.sql,prefs);
    model.periodStarts=prefs.timing.periodStarts;
    const {click}=await open(page,model,admin,date,true);
    await click('Open STAPLER');
    await expect(page.getByRole('alert')).toContainText('Period setup');
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(model.request(admin,'stapler',{action:'read',date}).lock).toBeNull();
    await click('Start editing');
    await page.locator('summary').filter({hasText:'Plan settings'}).click();
    await expect(page.getByRole('button',{name:'Period setup',exact:true})).toBeEnabled();
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const embedded of [false,true]) test('Typing a year keeps the '+(embedded?'original grids':'Roster date')+' until the full change',async({page})=>{
  const model=school([],true),calls=[];
  page.on('request',req=>{
    if(req.url().endsWith('/api/stapler')) calls.push(req.postDataJSON());
  });
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    if (embedded) {
      await startInManagement(page);
      await click('Open STAPLER');
    }
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const field=embedded ? frame.locator('[data-plan-date]') : page.getByLabel('Roster date',{exact:true});
    await expect(field).toHaveValue(date);
    await expect(page.locator('.stapler-header')).toContainText(date);
    const prior=calls.length;
    await field.focus();
    await field.press('ArrowRight');
    await field.press('ArrowRight');
    await page.keyboard.type('209');
    await expect(field).toHaveValue('0209-01-05',{timeout:1600});
    if (embedded) {
      await expect(frame.locator('[data-pane=teacher]')).toBeVisible();
      await expect(frame.locator('.planner-heading time')).toHaveText('Mon, 5 Jan 2099');
      await expect(field).toHaveAccessibleDescription('Mon, 5 Jan 2099');
    }
    await field.blur();
    await expect(field).toHaveValue(date);
    expect(calls.slice(prior).filter(c=>c.action!=='renew')).toEqual([]);
    await field.focus();
    await field.press('ArrowRight');
    await field.press('ArrowRight');
    await page.keyboard.type('2098');
    await expect(page.locator('.stapler-header')).toContainText('2098-01-05');
    expect(calls.slice(prior).every(c=>[date,'2098-01-05'].includes(c.date))).toBe(true);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('V2 offline shared classes import into the original grids as one card with a reversible move',async({page})=>{
  const {staplerSnapshot}=await import('../public/suite-stapler.js');
  const model=school([],false,day=>{day.formClasses=[{name:'4A',level:4},{name:'5B',level:5}];});
  model.writes=[];
  page.on('dialog',d=>d.accept());
  try {
    const original=model.read(), source=structuredClone(original.days[date]);
    const className='4A, 5B · Blue, Green';
    Object.assign(source.lessons[0],{className,subject:'SS',periods:'2'});
    const file=staplerSnapshot(source);
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const cell=(name,p)=>frame.locator('[data-target=class][data-row="form:'+name+'"][data-period="'+p+'"]');
    const upload=page.getByRole('dialog',{name:'Import JSON'});
    const choose=data=>upload.getByLabel('Recovery JSON').setInputFiles({
      name:'day.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data)),
    });
    await action('Import JSON');
    const missing=structuredClone(file);
    delete missing.data.days[date].formClasses;
    await choose(missing);
    await expect(upload).toContainText('ambiguous class');
    await expect(upload.getByRole('button',{name:'Replace draft'})).toBeDisabled();
    await choose(file);
    await expect(upload.getByText('Review incoming lessons')).toBeVisible();
    await upload.getByRole('checkbox',{name:/Replace my current draft/}).check();
    await upload.getByRole('button',{name:'Replace draft'}).click();
    for (const name of ['4a','5b']) await expect(cell(name,2).locator('[data-tile]')).toContainText('SS');
    await cell('5b',2).locator('[data-tile]').click();
    await cell('5b',3).click();
    await expect(cell('4a',3)).toContainText('SS');
    await action('Undo');
    await expect(cell('4a',2)).toContainText('SS');
    await action('Redo');
    await action('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft · Revision 1');
    const saved=model.request(admin,'stapler',{action:'read',date});
    expect(saved.lessons).toMatchObject([{className,periods:'3',subject:'SS'}]);
    expect(model.read()).toEqual(original);
    expect(model.writes).toEqual(['save']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A shared class move from an upload survives V2 save, confirmation and reload without touching the source',async({page})=>{
  const className='4A, 4B · Blue';
  const model=school([],true,day=>{day.lessons[0].className=className;});
  model.writes=[];
  page.on('dialog',d=>d.accept());
  try {
    const original=model.read();
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await click('Start from uploaded baseline');
    await page.getByRole('dialog').getByRole('button',{name:'Start STAPLER'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=(name,p)=>frame.locator('[data-target=class][data-row="form:4'+name+'"][data-period="'+p+'"]');
    const action=name=>frame.getByRole('button',{name,exact:true}).click();
    const message=frame.locator('[data-stapler-message]');
    await cell('b',0).locator('[data-tile]').click();
    await cell('b',2).click();
    await expect(cell('a',2)).toContainText('Math');
    await action('Save to online');
    await expect(message).toContainText('Saved draft · Revision 1');
    await action('Confirm');
    await expect(message).toContainText('Confirmed · Revision 2');
    await action('Refresh online records');
    await expect(message).toContainText('Refreshed · Revision 2');
    for (const name of ['a','b']) {
      await expect(cell(name,2).locator('[data-tile]')).toContainText('Math');
      await expect(cell(name,0).locator('.ghost')).toHaveCount(1);
    }
    const state=model.request(admin,'stapler',{action:'read',date});
    expect(state.lessons).toMatchObject([{className,periods:'2'}]);
    expect(state.startLessons).toMatchObject([{className,periods:'0'}]);
    expect(model.read()).toEqual(original);
    expect(model.writes).toEqual(['save','confirm']);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Original STAPLER saves two short recess periods in one, then restores both without replacing teaching',async({page})=>{
  const model=school([],false,day=>{
    day.formClasses=[{name:'4A',level:4,traditional:true}];
    day.baselineRecess={4:[8,9]};
    day.lessons[0].periods='6';
  });
  try {
    setupDispatch(model.sql);
    const settings=preferences(model.sql);
    settings.timing.periodStarts[9]='11:15';
    settings.timing.periodStarts[10]='11:30';
    savePreferences(model.sql,settings);
    model.periodStarts=settings.timing.periodStarts;
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=p=>frame.locator('[data-pane=class] tbody tr').first().locator('[data-period="'+p+'"]');
    const pit=frame.locator('[data-pit-cards]');
    await frame.locator('[data-recess-mode]').selectOption('individual');
    await cell(8).locator('[data-tile]').click();
    await frame.locator('[data-pit-selected]').click();
    await expect(pit).toContainText('Recess');
    await pit.locator('[data-tile]').dragTo(cell(6));
    await expect(pit).toContainText('Math');
    await expect(cell(6).locator('[data-tile]')).toContainText('Recess');
    page.on('dialog',d=>d.accept());
    await frame.locator('[data-save]').click();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft');
    await expect(pit).toContainText('Math');
    const online=model.request(admin,'stapler',{action:'read',date});
    expect(online.lessons.find(row=>row.recess)).toMatchObject({periods:'6',defaultPeriods:'8,9'});
    expect(online.lessons.find(row=>row.subject==='Math').pit).toBe(true);
    await frame.locator('[data-reset-recess]').click();
    await expect(cell(8)).toContainText('Recess');
    await expect(cell(9)).toContainText('Recess');
    await expect(pit).toContainText('Math');
    expect(model.read().days[date].lessons[0].periods).toBe('6');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Whole cohort movement keeps the displaced original lesson visible in both projections',async({page})=>{
  const model=school([],false,day=>{
    day.formClasses=['4A','4B'].map(name=>({name,level:4,traditional:true}));
    day.baselineRecess={4:[4]};
    day.lessons[0].periods='5';
  });
  try {
    const {click}=await open(page,model,admin,date,true);
    await click('Add new suspension date');
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const pane=kind=>frame.locator('[data-pane="'+kind+'"]');
    const cell=(kind,period)=>pane(kind).locator('tbody tr').first().locator('[data-period="'+period+'"]');
    const compare=frame.locator('[data-comparison-toggle]');
    await expect(compare).toBeChecked();
    await cell('class',4).locator('[data-recess-group]').press('ArrowRight');
    await expect(cell('class',5).locator('[data-recess-group]')).toContainText('All 2 classes');
    await expect(cell('teacher',4).locator('[data-tile]')).toContainText('Math');
    await expect(cell('teacher',5).locator('.ghost')).toContainText('Math');
    await expect(frame.locator('[data-cell-differences] summary')).toContainText('Cell differences (2)');
    await expect(cell('class',5).locator('.ghost')).toContainText('Math');
    await compare.uncheck();
    await expect(pane('class').locator('.ghost')).toHaveCount(0);
    await compare.check();
    await frame.locator('[data-recess-mode]').selectOption('individual');
    await expect(cell('class',5).locator('.ghost')).toContainText('Math');
    await frame.locator('[data-recess-mode]').selectOption('cohort');
    await frame.locator('[data-undo]').click();
    await expect(cell('class',4).locator('[data-recess-group]')).toContainText('All 2 classes');
    await expect(cell('class',5).locator('[data-tile]')).toContainText('Math');
    await expect(pane('class').locator('.ghost')).toHaveCount(0);
    expect(model.read().days[date].lessons[0].periods).toBe('5');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('Original STAPLER ignores a late absence refresh after a move, a newer check and Undo',async({page})=>{
  const model=school();
  model.writes=[];
  let release;
  try {
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const controls=frame.locator('[data-current-absences]');
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    const marker=n=>cell(n).locator('[data-absence-marker]');
    const report=period=>{
      const roster=model.read();
      roster.days[date].absences=[{id:'report',staff:'private_Alex',periods:String(period),note:''}];
      writeRoster(model.sql,roster);
    };
    const refresh=()=>controls.locator('[data-refresh-absences]').click();
    await expect(cell(0).locator('[data-tile]')).toBeVisible();
    report(2);
    let calls=0;
    await page.route('**/api/stapler',async route=>{
      const body=route.request().postDataJSON();
      if (body.action!=='absences') return route.fallback();
      const json=model.request(admin,'stapler',body);
      if (++calls===1) await new Promise(resolve=>{release=resolve;});
      if (calls===4) return route.fulfill({status:503,json:{error:'Retry this check.'}});
      return route.fulfill({json});
    });
    await refresh();
    await expect.poll(()=>!!release).toBe(true);
    await cell(0).locator('[data-tile]').click();
    await cell(1).click();
    await expect(cell(1).locator('[data-tile]')).toBeVisible();
    report(4);
    await refresh();
    await expect(marker(4)).toBeVisible();
    const late=page.waitForResponse(r=>r.url().endsWith('/api/stapler') && r.request().postDataJSON().action==='absences');
    release();
    await (await late).finished();
    await expect(marker(4)).toBeVisible();
    for (const action of ['Undo','Redo']) {
      await frame.getByRole('button',{name:action,exact:true}).click();
      await expect(marker(4)).toBeVisible();
      await expect(marker(2)).toHaveCount(0);
    }
    await frame.getByRole('button',{name:'Plan management'}).click();
    const managed=n=>page.locator('td[aria-label="Alex P'+n+'"]');
    await expect(managed(4)).toContainText('Reported absent');
    report(5);
    await click('Refresh absences');
    await expect(managed(5)).toContainText('Reported absent');
    await click('Open STAPLER');
    await expect(marker(5)).toBeVisible();
    await expect(marker(4)).toHaveCount(0);
    await expect(cell(1)).toContainText('Math');
    await refresh();
    await expect(controls).toContainText('Retry absences');
    await expect(marker(5)).toHaveCount(0);
    await frame.getByRole('button',{name:'Plan management'}).click();
    await expect(managed(5)).not.toContainText('Reported absent');
    await click('Retry absences');
    await expect(managed(5)).toContainText('Reported absent');
    expect(calls).toBe(5);
    expect(model.writes).toEqual([]);
    expect(model.errors).toEqual([]);
  } finally {release?.();model.db.close();}
});

test('Plan management undoes one original STAPLER visit and discards an older redo branch',async({page})=>{
  const model=school();
  model.writes=[];
  try {
    const {click,edit}=await open(page,model,admin);
    await startInManagement(page);
    const cell=p=>page.getByRole('table',{name:'Classes timetable'}).getByRole('cell',{name:'4A P'+p,exact:true});
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const slot=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    const redo=page.getByRole('button',{name:'Redo',exact:true});
    const move=async()=>{
      await click('Open STAPLER');
      for (const n of [1,2]) {
        await slot(n-1).locator('[data-tile]').dragTo(slot(n));
        await expect(slot(n).locator('[data-tile]')).toHaveCount(1);
      }
      await frame.getByRole('button',{name:'Plan management'}).click();
      await expect(redo).toBeDisabled();
    };
    await edit('Art');
    await click('Undo');
    await expect(redo).toBeEnabled();
    await move();
    await expect(cell(2)).toContainText('Math');
    await click('Undo');
    await expect(cell(0)).toContainText('Math');
    await click('Redo');
    await expect(cell(2)).toContainText('Math');
    await click('Undo');
    await edit('Music');
    await move();
    await expect(cell(2)).toContainText('Music');
    await click('Undo');
    await expect(cell(0)).toContainText('Music');
    await click('Undo');
    await expect(cell(0)).toContainText('Math');
    expect(model.writes).toEqual([]);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

for (const exit of ['Escape','Plan management']) test('Original STAPLER keeps a moved lesson on '+exit+' during renewal',async({page})=>{
  const model=school();
  let resume;
  try {
    model.writes=[];
    model.delayRenewal=()=>new Promise(resolve=>{resume=resolve;});
    await page.clock.install();
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    if(exit==='Escape') {
      await cell(0).locator('[data-edit-tile]').click();
      await expect(frame.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(frame.getByRole('dialog')).toHaveCount(0);
      await cell(0).locator('[data-tile]').click();
      await expect(frame.locator('[data-selected-card]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(frame.locator('[data-selected-card]')).toHaveCount(0);
    }
    await cell(0).locator('[data-tile]').click();
    await cell(2).click();
    await expect(cell(2)).toContainText('Math');
    await page.clock.fastForward(45001);
    await expect.poll(()=>!!resume).toBe(true);
    const leave=()=>exit==='Escape' ? page.keyboard.press('Escape') :
      frame.getByRole('button',{name:'Plan management'}).click();
    if(exit==='Escape') {
      await expect(frame.locator('[data-selected-card]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(frame.locator('[data-selected-card]')).toHaveCount(0);
    }
    await leave();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Wait for the current check to finish.',{timeout:2500});
    expect(model.errors).toEqual([]);
    const reply=page.waitForResponse(r=>r.url().endsWith('/api/stapler') && r.request().postDataJSON().action==='renew');
    resume();
    await reply;
    await expect(frame.locator('[data-stapler-message]')).toContainText('You can return to Plan management.');
    await leave();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('main')).toContainText('Unsaved changes.');
    await click('Open STAPLER');
    await expect(cell(2)).toContainText('Math');
    expect(model.writes).toEqual([]);
    expect(model.errors).toEqual([]);
  } finally {resume?.();model.db.close();}
});

test('Original STAPLER can undo to the starting plan during a lock renewal',async({page})=>{
  const model=school();
  let resume;
  try {
    model.writes=[];
    model.delayRenewal=()=>new Promise(resolve=>{resume=resolve;});
    await page.clock.install();
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    await cell(0).locator('[data-tile]').click();
    await cell(2).click();
    await expect(cell(2)).toContainText('Math');
    await page.clock.fastForward(45001);
    await expect.poll(()=>!!resume).toBe(true);
    await frame.getByRole('button',{name:'Undo',exact:true}).click();
    await expect(cell(0)).toContainText('Math');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Back to the starting plan.');
    const reply=page.waitForResponse(r=>r.url().endsWith('/api/stapler') && r.request().postDataJSON().action==='renew');
    resume();
    await reply;
    await expect(frame.locator('[data-save]')).toBeEnabled();
    await expect(frame.locator('[data-confirm]')).toBeDisabled();
    await frame.getByRole('button',{name:'Plan management'}).click();
    await expect(page.locator('main')).not.toContainText('Unsaved changes.');
    expect(model.writes).toEqual([]);
    expect(model.errors).toEqual([]);
  } finally {resume?.();model.db.close();}
});

test('Expiry releases a renewed server lock before its reply and preserves the replacement session',async({page})=>{
  const model=school();
  let resume;
  try {
    model.writes=[];
    model.delayRenewal=()=>new Promise(resolve=>{resume=resolve;});
    await page.clock.install();
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const cell=n=>frame.locator('[data-pane=teacher] tbody tr').first().locator('[data-period="'+n+'"]');
    const lock=()=>model.db.prepare('SELECT token FROM stapler_locks WHERE day=?').get(date)?.token;
    await cell(0).locator('[data-tile]').click();
    await cell(2).click();
    await expect(cell(2)).toContainText('Math');
    const first=lock();
    expect(!!first).toBe(true);
    await page.clock.fastForward(45001);
    await expect.poll(()=>!!resume).toBe(true);
    await page.clock.fastForward(76000);
    await frame.getByRole('button',{name:'Plan management'}).click();
    await expect.poll(()=>!!lock()).toBe(false);
    // Bring the simulated tab back in sync with the real service clock.
    await page.clock.setSystemTime(new Date());
    await click('Refresh plan');
    await click('Start editing');
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
    expect(!!lock() && lock()!==first).toBe(true);
    const reply=page.waitForResponse(r=>r.url().endsWith('/api/stapler') && r.request().postDataJSON().action==='renew');
    resume();
    await reply;
    await click('Open STAPLER');
    await expect(cell(2)).toContainText('Math');
    await frame.getByRole('button',{name:'Plan management'}).click();
    await click('Finish editing');
    await expect.poll(()=>!!lock()).toBe(false);
    expect(model.writes).toEqual([]);
    expect(model.read().days[date].lessons[0].periods).toBe('0');
    expect(model.errors).toEqual([]);
  } finally {resume?.();model.db.close();}
});

test('An expired renewal cannot expose a revoked sponsored draft while denial is in transit',async({page})=>{
  const model=school();
  let resume;
  try {
    model.delayRenewal=()=>new Promise(resolve=>{resume=resolve;});
    const {id}=model.request(staff,'stapler',{date,action:'request',sponsor:duty.email}).requests[0];
    const decide=decision=>model.request(duty,'stapler',{date,action:'decide',id,decision});
    decide('approve');
    await page.clock.install();
    const {click}=await open(page,model,staff);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await frame.locator('[data-pane=teacher] [data-tile]').click();
    await frame.locator('[data-pit-selected]').click();
    await expect(frame.locator('[data-pit-cards]')).toContainText('Math');
    decide('revoke');
    await page.clock.fastForward(45001);
    await expect.poll(()=>!!resume).toBe(true);
    await page.clock.fastForward(76000);
    await frame.getByRole('button',{name:'Plan management'}).click();
    const main=page.locator('main');
    await expect(main).not.toContainText(/Start editing|Math|Unsaved edits/);
    const reply=page.waitForResponse(r=>r.url().endsWith('/api/stapler') && r.request().postDataJSON().action==='renew');
    resume();
    expect((await reply).status()).toBe(403);
    await expect(main).toContainText('Request a sponsor for this date.');
    await expect(main).not.toContainText(/Start editing|Math|Unsaved edits/);
    await click('Refresh plan');
    await expect(main).toContainText('Request planning access');
    await expect(main).not.toContainText(/Start editing|Math|Unsaved edits/);
    expect(model.errors).toEqual([]);
  } finally {resume?.();model.db.close();}
});

test('A displaced lesson stays beside its own class when the cohort moves',async({page})=>{
  const model=school([],false,day=>{
    day.formClasses=[...'ABCDEFGH'].map(ch=>({name:'1'+ch,level:1,traditional:true}));
    day.staff=day.formClasses.map(({name})=>({...day.staff[0],name:'Teacher '+name,id:'staff_'+name}));
    day.baselineRecess={1:[3]};
    day.lessons=day.formClasses.map(({name})=>({id:'row'+name,subject:'Lesson '+name,periods:'4',
      className:name,venue:'Room '+name,teachers:['staff_'+name]}));
  });
  try {
    await page.setViewportSize({width:1366,height:768});
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const classes=frame.locator('[data-scroll=class]');
    await classes.locator('[data-recess-group]').press('ArrowRight');
    await classes.evaluate(node=>{node.scrollIntoView({block:'end'});node.scrollTop=345;});
    for(const [i,suffix] of [...'ABCDEFGH'].entries()) {
      const cell=classes.locator('tbody tr').nth(i).locator('[data-period="4"]');
      await expect(cell.locator('.ghost')).toHaveCount(1);
      await expect(cell.locator('.ghost')).toContainText('Lesson 1'+suffix);
      await expect(cell.locator('[data-recess-group]')).toContainText('All 8 classes');
    }
    const controls=classes.locator('[data-recess-group]');
    const hit=await controls.evaluateAll(list=>list.some(control=>{
      const pane=control.closest('[data-scroll]');
      const r=control.getBoundingClientRect();
      const y1=Math.max(r.top,pane.querySelector('thead th').getBoundingClientRect().bottom);
      const y2=Math.min(r.bottom,pane.querySelector('tfoot th').getBoundingClientRect().top);
      return y2>y1 && control.contains(document.elementFromPoint(r.left+r.width/2,(y1+y2)/2));
    }));
    expect(hit).toBe(true);
    await classes.locator('[data-filter]').first().fill('1D');
    await expect(classes.locator('.ghost')).toContainText('Lesson 1D');
    await classes.locator('[data-filter]').first().fill('');
    await classes.locator('tbody tr').nth(3).locator('[data-recess-group]').press('ArrowLeft');
    await expect(classes.locator('[data-recess-group]')).toHaveCount(1);
    await expect(classes.locator('.ghost')).toHaveCount(0);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Dated timetable rows preview, undo and save separate instructions without replacing the upload',async({page})=>{
  const model=school([],true);
  try {
    const original=model.read(), requests=[];
    page.on('request',r=>{
      if(r.url().endsWith('/api/stapler'))requests.push(r.postDataJSON().action);
    });
    const {click}=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await click('Import timetable rows');
    const d=page.getByRole('dialog',{name:'Import timetable rows'});
    const input=d.getByLabel('Dated timetable JSON',{exact:true});
    const apply=d.getByRole('button',{name:'Use rows in local draft'});
    const review=d.getByRole('button',{name:'Review rows'});
    const data={format:'gsis-stapler-rows-v1',date,mode:'replace',notes:['Open hall first'],rows:[
      {ref:'A1',subject:'Gate duty',classes:[],periods:[0,1],teachers:['Alex'],venue:'North gate',instruction:'Collect passes'},
      {ref:'B4',subject:'Welcome',classes:['4A'],group:'Red',periods:[2],teachers:['Alex','Beta'],venue:'Foyer'},
    ]};
    await input.fill(JSON.stringify({...data,date:'2099-01-06'}));
    await review.click();
    await expect(d).toContainText('Wrong date');
    await expect(apply).toBeDisabled();
    const uncertain=structuredClone(data);
    uncertain.rows[0].teachers=['Example A'];
    uncertain.rows[1].teachers=['Example A'];
    uncertain.rows[1].classes=['Example Class'];
    await input.fill(JSON.stringify(uncertain));
    await review.click();
    await expect(d.getByLabel('Teacher · Example A')).toHaveValue('');
    await d.getByLabel('Teacher · Example A').selectOption('Alex');
    await d.getByLabel('Class · Example Class').selectOption('4A');
    await review.click();
    await expect(d).toContainText('Alex · Gate duty');
    const totals='Active lessons · Teacher POV 4 · Class POV 2';
    await d.getByText('Active lessons · Teacher POV 3 · Class POV 1',{exact:true}).click();
    await expect(d).toContainText('Teacher periods without a class 2 · Shared across classes 0 · Extra class appearances 0');
    await expect(d.getByText('Day notes 1 · Duty instructions 1 · Teacher periods with instructions 2')).toBeVisible();
    await d.getByText('Other duties without a class (1)',{exact:true}).click();
    await expect(d.locator('details[open] li').filter({hasText:'Gate duty'}).first()).toBeVisible();
    await d.getByRole('checkbox').check();
    await d.getByLabel('Teacher · Example A').selectOption('Beta');
    await expect(apply).toBeDisabled();
    await review.click();
    await expect(d).toContainText('Beta · Gate duty');
    await expect(d).not.toContainText('Alex · Gate duty');
    await d.getByLabel('Dated timetable JSON file').setInputFiles({name:'day.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await expect(input).toHaveValue(JSON.stringify(data));
    await review.click();
    await expect(d).toContainText('2 new rows');
    await expect(d.getByText(totals,{exact:true})).toBeVisible();
    await expect(d).toContainText('Collect passes');
    await expect(apply).toBeDisabled();
    await d.getByRole('checkbox').check();
    await input.fill(JSON.stringify(data)+' ');
    await expect(apply).toBeDisabled();
    await review.click();
    await d.getByRole('checkbox').check();
    await apply.click();
    const main=page.locator('main');
    await expect(main).toContainText('North gate');
    await expect(main).toContainText('Open hall first');
    await click('Undo');
    await expect(main).not.toContainText('Open hall first');
    await click('Redo');
    await expect(main).toContainText('Collect passes');
    expect(requests).not.toContain('save');
    await click('Preview draft');
    await click('Save draft');
    await expect(main).toContainText('Saved draft · Version 1');
    await expect(main.getByText(totals,{exact:true})).toBeVisible();
    await expect(main.getByText('Day notes 1 · Duty instructions 1 · Teacher periods with instructions 2')).toBeVisible();
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.version).toBe(1);
    expect(saved.confirmedVersion).toBeFalsy();
    expect(saved.worksheet.notes).toEqual(data.notes);
    expect(saved.worksheet.entries[0].instruction).toBe('Collect passes');
    expect(saved.lessons).toHaveLength(2);
    expect(saved.startLessons[0].subject).toBe('Math');
    expect(saved.lessons[0].venue).toBe('North gate');
    expect(saved.lessons[0].className).toBe('');
    expect(saved.lessons[1].className).toBe('4A · Red');
    expect(requests.filter(x=>x==='save')).toHaveLength(1);
    expect(requests).not.toContain('confirm');
    expect(model.read()).toEqual(original);
    await page.getByText('Files',{exact:true}).click();
    await click('Write planning notes');
    const change=page.getByRole('dialog',{name:'Write planning notes'});
    await change.getByLabel('Find a note or duty').fill('A1 Gate duty');
    await expect(change.getByLabel('Date note or duty').locator('option')).toHaveCount(1);
    await expect(change).toContainText('A1 · P0, P1 · Alex · Gate duty · North gate');
    await change.getByLabel('Planner instruction').fill('Collect visitor badges');
    await change.getByRole('button',{name:'Keep in local draft'}).click();
    await expect(main).toContainText('Collect visitor badges');
    await click('Undo');
    await expect(main).not.toContainText('Collect visitor badges');
    await expect(main).toContainText('Collect passes');
    expect(requests.filter(x=>x==='save')).toHaveLength(1);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await expect(frame.locator('[data-scroll=teacher]')).toContainText('North gate');
    await expect(frame.locator('[data-scroll=class]')).toContainText('Foyer');
    await expect(frame.locator('[data-scroll=class]')).toContainText('Math');
    await frame.getByRole('button',{name:'Planning notes'}).click();
    await expect(frame.getByRole('dialog')).toContainText('Collect passes');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Dated timetable review keeps names distinct and can detach an instruction after a local move',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read();
    const {click,accept}=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await click('Import timetable rows');
    const dialog=page.getByRole('dialog');
    const file={format:'gsis-stapler-rows-v1',date,mode:'teachers',represented:['Alex','Alex (Music)'],rows:[]};
    const input=dialog.getByLabel('Dated timetable JSON',{exact:true});
    const review=dialog.getByRole('button',{name:'Review rows'});
    await input.fill(JSON.stringify(file));
    await review.click();
    const match=dialog.getByLabel('Teacher · Alex (Music)');
    await expect(match.locator('option')).toHaveText(['Choose a verified match','Beta']);
    await expect(match).toHaveValue('');
    await input.fill(JSON.stringify({...file,represented:['Alex']}));
    await review.click();
    await expect(dialog).toContainText('Entire day cleared for Alex');
    await expect(dialog.getByRole('button',{name:'Use rows in local draft'})).toBeDisabled();
    const row={ref:'A1',subject:'Welcome',teachers:['Alex'],classes:['4A'],periods:[0],venue:'Lobby',instruction:'Meet visitors'};
    await input.fill(JSON.stringify({...file,represented:['Alex'],rows:[row]}));
    await review.click();
    await dialog.getByRole('checkbox').check();
    await accept('Use rows in local draft');
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const first=frame.locator('[data-pane=teacher] tbody tr').first();
    await first.locator('[data-period="0"] [data-tile]').click();
    await first.locator('[data-period="3"]').click();
    await expect(first.locator('[data-period="3"]')).toContainText('Welcome');
    await frame.locator('[data-manage]').click();
    await expect(page.getByRole('button',{name:'Write planning notes'})).toHaveCount(0);
    await click('Review changed instructions');
    await expect(dialog).toContainText('A1 · P0 · Alex · Welcome');
    await accept('Keep as notes in local draft');
    await click('Undo');
    await expect(page.locator('main')).toContainText('Original duty changed');
    await click('Redo');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 1');
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.worksheet.entries).toEqual([]);
    expect(saved.worksheet.notes[0]).toContain('A1 · P0 · Alex · Welcome');
    expect(saved.worksheet.notes[0]).toContain('Meet visitors');
    expect(saved.lessons[0].periods).toBe('3');
    expect(saved.confirmedVersion).toBeFalsy();
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Excel authoritative review parks the whole dated grid and retains the original in both views',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read(), {click,accept}=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await click('Import timetable rows');
    const dialog=page.getByRole('dialog'),act=dialog.getByLabel('Import action');
    const input=dialog.getByLabel('Dated timetable JSON',{exact:true});
    const check=dialog.getByRole('button',{name:'Review rows'});
    const file={format:'gsis-stapler-rows-v1',date,mode:'replace',notes:['Morning duty'],rows:[
      {ref:'E4',teachers:['Music teacher'],classes:['Form A'],subject:'Welcome',periods:[2,3],venue:'Stall',instruction:'Collect slips'},
    ]};
    await input.fill(JSON.stringify(file));
    await check.click();
    await dialog.getByLabel('Teacher · Music teacher').selectOption('Beta');
    await dialog.getByLabel('Class · Form A').selectOption('4A');
    await check.click();
    await dialog.getByRole('checkbox').check();
    await act.selectOption('authoritative');
    await expect(dialog.getByRole('button',{name:'Use rows in local draft'})).toBeDisabled();
    await check.click();
    for(const line of ['Active teacher periods 2 · Teachers 1 · Periods moving to Card Pit 1',
      'Alex · Starting day 1 · To Pit 1 · Active 0','Beta · Starting day 0 · To Pit 0 · Active 2',
      'Music teacher → Beta','Form A → 4A','Collect slips','Original starting lessons (1)'])
      await expect(dialog).toContainText(line);
    await dialog.getByRole('checkbox').check();
    await accept('Use rows in local draft');
    await click('Undo');
    await expect(page.locator('main')).not.toContainText('Morning duty');
    await click('Redo');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 1');
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.lessons).toHaveLength(2);
    expect(saved.lessons.find(r=>r.pit)).toMatchObject({subject:'Math',periods:'0',suspended:false});
    expect(saved.lessons.find(r=>!r.pit)).toMatchObject({subject:'Welcome',periods:'2,3',venue:'Stall'});
    expect(saved.startLessons[0].subject).toBe('Math');
    expect(saved.confirmedVersion).toBeFalsy();
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    for(const pane of ['teacher','class']) {
      const grid=frame.locator('[data-scroll="'+pane+'"]');
      await expect(grid.locator('.ghost')).toContainText('Math');
      await expect(grid.locator('[data-tile]')).toHaveCount(2);
    }
    await expect(frame.locator('[data-pit-cards] [data-tile]')).toContainText('Math');
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('Private planning notes restore only the matching dated instructions and leave timetable recovery clean',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read(),{click,accept}=await open(page,model,admin);
    await startInManagement(page);
    const main=page.locator('main'),dialog=page.getByRole('dialog');
    async function files(name) {
      const control=main.getByRole('button',{name,exact:true});
      if(!await control.isVisible())await page.getByText('Files',{exact:true}).click();
      await control.click();
    }
    const payload={format:'gsis-stapler-rows-v1',date,mode:'authoritative',notes:['Private gate note'],rows:[
      {ref:'T1',subject:'Welcome',teachers:['Alex','Beta'],classes:['4A'],periods:[2,3],venue:'Hall',instruction:'Prepare forms\n准备材料'},
    ]};
    await files('Import timetable rows');
    await dialog.getByLabel('Dated timetable JSON',{exact:true}).fill(JSON.stringify(payload));
    await dialog.getByRole('button',{name:'Review rows'}).click();
    await dialog.getByRole('checkbox').check();
    await accept('Use rows in local draft');
    const save=async version=>{
      await click('Preview draft');
      await click('Save draft');
      await expect(main).toContainText('Saved draft · Version '+version);
    };
    await save(1);
    const read=()=>model.request(admin,'stapler',{date,action:'read'});
    const first=read();
    async function download(title,action) {
      await files(title);
      const pending=page.waitForEvent('download');
      await dialog.getByRole('button',{name:action,exact:true}).click();
      const file=await pending;
      return readFile(await file.path());
    }
    const timetable=await download('Download recovery JSON','Download JSON');
    expect(String(timetable)).not.toMatch(/Private gate note|Prepare forms|准备材料/);
    const backup=await download('Download private planning notes','Download private JSON');
    expect(String(backup)).not.toMatch(/private_|@gsps|absences|members|token|lessons|tabKey/);
    const file=JSON.parse(String(backup));
    expect(file).toMatchObject({date,local:false,version:1,notes:payload.notes});
    await files('Write planning notes');
    await dialog.getByLabel('Planner instruction').fill('Different date note');
    await accept('Keep in local draft');
    await save(2);
    await files('Restore private planning notes');
    const input=dialog.getByLabel('Private planning notes file');
    const load=object=>input.setInputFiles({name:'notes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(object))});
    const replace=dialog.getByRole('button',{name:'Replace notes in local draft'});
    await load(file);
    await expect(dialog).toContainText('Teacher periods with instructions 4');
    await expect(dialog).toContainText('Different date note');
    await expect(dialog).toContainText('准备材料');
    await dialog.getByRole('checkbox').check();
    await expect(replace).toBeEnabled();
    await load({...file,date:'2099-01-06'});
    await expect(replace).toBeDisabled();
    await expect(dialog).toContainText('Choose the private notes for '+date);
    await load(file);
    await expect(replace).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await accept('Replace notes in local draft');
    await expect(main).not.toContainText('Different date note');
    await click('Undo');
    await expect(main).toContainText('Different date note');
    await click('Redo');
    expect(read().version).toBe(2);
    await save(3);
    const final=read();
    expect(final.worksheet).toEqual(first.worksheet);
    expect(final.lessons).toEqual(first.lessons);
    expect(final.confirmedVersion).toBeFalsy();
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});

test('A grid move on a saved instruction requires review before another save',async({page})=>{
  const model=school([],true);
  try {
    const before=model.read(),{click,accept}=await open(page,model,admin);
    await startInManagement(page);
    await page.getByText('Files',{exact:true}).click();
    await click('Write planning notes');
    const d=page.getByRole('dialog',{name:'Write planning notes'});
    await d.getByLabel('Find a note or duty').fill('Alex P0 Math');
    await expect(d.getByLabel('Date note or duty').locator('option')).toHaveCount(1);
    await d.getByLabel('Planner instruction').fill('Collect worksheets');
    await accept('Keep in local draft');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 1');
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const first=frame.locator('[data-pane=teacher] tbody tr').first();
    await first.locator('[data-period="0"] [data-tile]').click();
    await first.locator('[data-period="3"]').click();
    await expect(first.locator('[data-period="3"]')).toContainText('Math');
    await frame.getByRole('button',{name:'Save to online'}).click();
    await expect(frame.locator('main')).toContainText('no longer matches the duty');
    expect(model.request(admin,'stapler',{date,action:'read'}).version).toBe(1);
    await frame.locator('[data-manage]').click();
    await click('Review changed instructions');
    await expect(page.getByRole('dialog')).toContainText('P0 · Alex · Math');
    await accept('Keep as notes in local draft');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 2');
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.worksheet.entries).toEqual([]);
    expect(saved.worksheet.notes[0]).toContain('Collect worksheets');
    expect(saved.lessons[0].periods).toBe('3');
    expect(saved.confirmedVersion).toBeFalsy();
    expect(model.read()).toEqual(before);
  } finally {model.db.close();}
});

test('A planner can write a private day note and one team period without a worksheet file',async({page})=>{
  const model=school([{id:'t',className:'4A',subject:'Music',periods:'1,2',venue:'Hall',teachers:['private_Alex','private_Beta']}],true);
  try {
    const before=model.read(),{click,accept}=await open(page,model,admin);
    await startInManagement(page);
    const d=page.getByRole('dialog',{name:'Write planning notes'});
    const select=d.getByLabel('Date note or duty');
    const filter=d.getByLabel('Find a note or duty');
    const input=d.getByLabel('Planner instruction');
    const write=async()=>{
      await page.getByText('Files',{exact:true}).click();
      await click('Write planning notes');
    };
    await write();
    await input.fill('Open west gate');
    await accept('Keep in local draft');
    await write();
    await filter.fill('Beta P2 Music');
    await expect(select.locator('option')).toHaveCount(1);
    await expect(d).toContainText('P2 · Alex, Beta · Music · 4A · Hall');
    await input.fill('Meet in hall\nBring folders');
    await expect(select).toBeDisabled();
    await accept('Keep in local draft');
    await click('Undo');
    await expect(page.locator('main')).not.toContainText('Bring folders');
    await click('Redo');
    await expect(page.locator('main')).toContainText('Bring folders');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 1');
    const saved=model.request(admin,'stapler',{date,action:'read'});
    expect(saved.worksheet.notes).toEqual(['Open west gate']);
    const teachers=['Alex','Beta'].map(name=>saved.staff.find(t=>t.name===name).id);
    expect(saved.worksheet.entries).toEqual([expect.objectContaining({periods:'2',teachers,
      subject:'Music',className:'4A',venue:'Hall',instruction:'Meet in hall\nBring folders'})]);
    await write();
    await filter.fill('no match');
    await expect(input).toBeDisabled();
    await filter.fill('Bring folders');
    await expect(input).toHaveValue('Meet in hall\nBring folders');
    await input.fill('Bring red folders');
    await accept('Keep in local draft');
    await click('Preview draft');
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft · Version 2');
    const updated=model.request(admin,'stapler',{date,action:'read'});
    expect(updated.worksheet.entries).toEqual([{...saved.worksheet.entries[0],instruction:'Bring red folders'}]);
    expect(updated.lessons).toEqual(saved.lessons);
    expect(updated.confirmedVersion).toBeFalsy();
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    await frame.getByRole('button',{name:'Planning notes'}).click();
    const notes=frame.getByRole('dialog');
    await notes.getByLabel('Find planning notes').fill('BETA hall');
    await expect(notes.locator('li:visible')).toHaveCount(1);
    await expect(notes.locator('li:visible')).toContainText('Bring red folders');
    await notes.getByLabel('Find planning notes').fill('');
    await expect(notes.locator('li:visible')).toHaveCount(2);
    expect(model.read()).toEqual(before);
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});
test('Blank STAPLER orders the unsaved Classic import and keeps the aSc order when reopened',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {classicPlan}=await import('../public/roster-stapler-classic.js');
  const model=school([],true,day=>{
    day.staff[0].name='Zed';
    day.staff[1].name='Aster';
    day.lessons=['2A','1A','2Z','1Z','Blue','TG10','TG2'].map((className,i)=>({
      id:'lesson'+i,subject:'Subject '+i,periods:String(i),className,venue:'Hall',
      teachers:[day.staff[i%2].id],...(i>=4 && {groupOnly:true})}));
  });
  const deploy={classes:['Z','A'].map(short=>({id:short,name:short,short,levels:[1,1,null,null,null,null]})),
    subjects:[],ip:{rows:['Blue','TG10','TG2','Unused'].map((name,i)=>({id:name,name,
      level:'P1',levels:i?['P1']:['P1','P2'],classIds:[],teachers:{}}))}};
  try {
    model.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(deploy));
    const current=model.read(),day=current.days[date];
    day.staff.reverse();
    writeRoster(model.sql,current);
    const starts=Object.values(preferences(model.sql).timing.periodStarts);
    const data=classicPlan({date,starts,staff:day.staff,lessons:day.lessons});
    delete data.v2Groups;
    const {click}=await open(page,model,admin,date);
    await click('Start blank');
    await page.getByRole('dialog',{name:'Start blank plan'}).getByRole('button',{name:'Start blank plan'}).click();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const labels=type=>frame.locator('[data-pane='+type+'] tbody tr[data-row-name] th.planner-name > span:first-child');
    await frame.getByRole('button',{name:'Import JSON',exact:true}).click();
    const upload=page.getByRole('dialog',{name:'Import JSON'});
    await upload.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(data))});
    await upload.getByRole('checkbox',{name:/Replace my current draft/}).check();
    await upload.getByRole('button',{name:'Replace draft'}).click();
    const expected=[...levelRows(deploy).values()].flat().map(r=>r.name).filter(n=>n!=='Unused');
    await expect(labels('teacher')).toHaveText(['Zed','Aster']);
    await expect(labels('class')).toHaveText(expected);
    const read=()=>model.request(admin,'stapler',{action:'read',date});
    expect(read().version).toBe(0);
    let confirmation;
    page.once('dialog',async dialog=>{
      confirmation=dialog.message();
      await dialog.accept();
    });
    await frame.getByRole('button',{name:'Save to online'}).click();
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft · Revision 1');
    expect(confirmation).toContain('Save 7 records for '+date+' as a new draft?');
    const state=read();
    expect(state.weekLinked).toBeUndefined();
    expect(state.lessons).toHaveLength(7);
    expect(plannerGridRows(state.lessons,new Map(),{order:state.rowOrder}).rows.map(r=>r.name)).toEqual(expected);
    expect(plannerGridRows(state.lessons,new Map(state.staff.map(p=>[p.id,p.name])),
      {teacher:true,order:state.rowOrder}).rows.map(row=>row.name)).toEqual(['Zed','Aster']);
    expect(model.read().days[date].staff).toEqual(day.staff);
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});
test('a late dated aSc source ranks a saved independent plan without relinking or changing the rows',()=>{
  const model=school();
  try {
    const act=(action,extra={})=>model.request(admin,'stapler',{action,date,revision:0,...extra});
    const {token,lessons}=act('acquire',{version:0,copyLessons:true});
    act('save',{token,version:0,lessons});
    act('release',{token});
    const before=act('read');
    const names=state=>plannerGridRows(state.lessons,new Map(state.staff.map(p=>[p.id,p.name])),
      {teacher:true,order:state.rowOrder}).rows.map(r=>r.name);
    expect(names(before)).toEqual(['Alex','Beta']);
    const day=model.read().days[date];
    day.staff.reverse();
    rememberBaseline(model.sql,admin,{date,week:'odd',staffIds:day.staff.map(p=>p.id)},{[date]:day});
    const writes=()=>model.sql.exec('SELECT total_changes() AS n')[0].n;
    const count=writes();
    const after=act('read');
    expect(names(after)).toEqual(['Beta','Alex']);
    expect(writes()).toBe(count);
    expect(after.weekLinked).toBeUndefined();
    expect(after.startLessons).toEqual(before.startLessons);
    expect(after.staff).toEqual(before.staff);
    expect(after.lessons).toEqual(before.lessons);
    model.db.exec('DELETE FROM roster_baseline_parts');
    expect(names(act('read'))).toEqual(['Alex','Beta']);
  } finally {model.db.close();}
});
test('A sponsored teacher must request the replacement plan and cannot preview its earlier history',async({page})=>{
  const model=school();
  try {
    const plan=(user,action,values={})=>model.request(user,'stapler',{date,action,...values});
    const ask=()=>plan(staff,'request',{sponsor:duty.email}).requests[0];
    const approve=request=>plan(duty,'decide',{id:request.id,decision:'approve'});
    const start=plan(duty,'acquire',{version:0,revision:0,copyLessons:true});
    const guard={version:0,revision:0,token:start.token};
    const saved=plan(duty,'save',{...guard,lessons:start.lessons.map(l=>({...l,subject:'Old programme'}))});
    plan(duty,'release',{token:start.token});
    approve(ask());
    const teacher=await open(page,model,staff);
    await expect(page.locator('main')).toContainText('Old programme');
    plan(duty,'resetPlan',{version:saved.version,previousName:''});
    await teacher.click('Refresh plan');
    const main=page.locator('main');
    await expect(main).toContainText('expired');
    await expect(main).not.toContainText('Old programme');
    await page.getByLabel('SMC sponsor').selectOption(duty.email);
    await teacher.click('Request planning access');
    await expect(main).toContainText('pending');
    approve(plan(duty,'read').requests.find(r=>r.status==='pending'));
    await teacher.click('Refresh plan');
    await teacher.click('History');
    const history=page.getByRole('table',{name:'Plan history'});
    await expect(history).toContainText('Reset');
    await expect(history.getByRole('row')).toHaveCount(2);
    await expect(main).not.toContainText('Old programme');
    await expect(history).not.toContainText('Day start');
    expect(model.errors).toEqual([]);
  } finally {model.db.close();}
});
for (const existing of [false,true]) test('Original STAPLER links classless Contacts support · '+existing,async({page})=>{
  const model=school([],true);
  const plan=(action,extra={})=>model.request(admin,'stapler',{action,date,...extra});
  const day=model.read().days[date];
  try {
    setupContactsSource(model.sql);
    model.sql.exec('INSERT INTO contact_profiles VALUES(?,?)',crypto.randomUUID(),JSON.stringify({
      directoryName:'Example support',directoryId:crypto.randomUUID(),directoryStatus:'Active',
    }));
    const {token}=plan('acquire',{version:0,revision:0,standalone:true,name:'Trial',blank:true});
    let alias;
    if(existing){
      alias=plan('configure',{version:0,token,teacher:'Visitor'}).staff[0].id;
      plan('save',{version:1,token,lessons:[
        {id:'support',className:'',subject:'Support',periods:'2',teachers:[alias]},
      ]});
    }
    plan('release',{token});
    const {click}=await open(page,model,admin,date,true);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const press=name=>frame.getByRole('button',{name,exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Plan staff',exact:true});
    if (existing) {
      await press('Plan staff');
      await dialog.getByLabel('Teacher source').selectOption('contactConvert');
      await dialog.getByLabel('Planning teacher',{exact:true}).selectOption({label:'Visitor'});
      await dialog.getByLabel('Contacts staff',{exact:true}).selectOption('Example support');
    } else {
      await press('Add teacher');
      const input=frame.locator('[data-add-teacher-picker] [data-teacher-search]');
      await input.fill('Example');
      await input.press('ArrowDown');
      await input.press('Enter');
      await expect(input).toHaveValue('Example support');
      await press('Review staff link');
      await expect(dialog.getByLabel('Contacts staff',{exact:true})).toHaveValue('Example support');
    }
    await expect(dialog).toContainText('No relief eligibility');
    await dialog.getByRole('button',{name:'Save staff revision'}).click();
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Example support');
    const linked=plan('read');
    expect(linked.staff).toHaveLength(1);
    if(existing) {
      expect(linked.staff[0].id).toBe(alias);
      expect(linked.lessons[0].teachers).toEqual([alias]);
      expect(linked.supportReview[0].name).toBe('Example support');
    }
    expect(model.read().days[date]).toEqual(day);
  } finally {model.db.close();}
});
test('Original STAPLER creates one inactive teacher after similar name review and lost reply',async({page})=>{
  const model=school([],true);
  const plan=(action,extra={})=>model.request(admin,'stapler',{action,date,...extra});
  try {
    setupContactsSource(model.sql);
    model.sql.exec('CREATE TABLE IF NOT EXISTS contact_receipts(id TEXT PRIMARY KEY,actor TEXT,action TEXT,at INTEGER,affected TEXT)');
    model.sql.exec('INSERT INTO contact_profiles VALUES(?,?)',crypto.randomUUID(),JSON.stringify({
      directoryName:'Example support',directoryId:crypto.randomUUID(),directoryStatus:'Active',
    }));
    // A full list must leave the separate creation and guest actions usable.
    for (let i=0;i<24;i++) model.sql.exec('INSERT INTO contact_profiles VALUES(?,?)',crypto.randomUUID(),JSON.stringify({
      directoryName:'Sample colleague '+i,directoryId:crypto.randomUUID(),directoryStatus:'Active',
    }));
    const {token}=plan('acquire',{version:0,revision:0,standalone:true,name:'Trial',blank:true});
    plan('release',{token});
    const {click}=await open(page,model,admin,date,true);
    await click('Open STAPLER');
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const press=name=>frame.getByRole('button',{name,exact:true}).click();
    await press('Add teacher');
    const picker=frame.getByRole('listbox',{name:'Teacher or staff member'});
    await expect(picker.getByRole('option',{name:'Sample colleague 23'})).toBeAttached();
    const options=await picker.boundingBox();
    const create=await frame.getByRole('button',{name:'Add new teacher…'}).boundingBox();
    expect(options.y+options.height).toBeLessThanOrEqual(create.y);
    await press('Add new teacher…');
    const d=page.getByRole('dialog',{name:'Create inactive teacher'});
    const submit=()=>d.getByRole('button',{name:'Create inactive teacher'}).click();
    await expect(d.getByLabel('Employment modifier')).toHaveValue('SRE');
    await d.getByLabel('Basic name').fill('Example support');
    await d.getByLabel('Mobile number').fill('+65 8111 1111');
    await submit();
    await expect(d.getByRole('alert')).toContainText('already in Contacts');
    await d.getByLabel('Basic name').fill('Example support two');
    await expect(d.getByRole('listitem')).toHaveText('Example support');
    await expect(d.getByRole('status')).toContainText('Example support two (SRE)');
    await submit();
    await expect(d.getByRole('alert')).toContainText('similar name');
    await d.getByRole('checkbox').check();
    model.interruptAfter='configure';
    await submit();
    await expect(d.getByLabel('Mobile number')).toBeDisabled();
    await d.getByRole('button',{name:'Retry same creation'}).click();
    await expect(frame.locator('[data-pane=teacher]')).toContainText('Example support two (SRE)');
    expect(plan('read').version).toBe(1);
    expect(JSON.stringify(plan('read'))).not.toContain('8111 1111');
    expect([...model.sql.exec('SELECT * FROM contact_receipts')]).toHaveLength(1);
  } finally {model.db.close();}
});
