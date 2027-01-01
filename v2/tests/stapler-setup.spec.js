import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { nativePlan } from '../public/roster-stapler-native.js';
import { emptyDay } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { Suite } from '../server/suite.mjs';

const date='2099-01-05', user={email:'admin@gsps.edu.sg',role:'admin'};
const starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'35':'05'));
const staff=['Alex','Beta','Extra'].map(name=>({name,id:name}));
const file=(subject='Art',customClasses=[])=>nativePlan({date,staff,starts,customClasses,
  lessons:[{id:'one',teachers:['Extra'],periods:'1',subject,className:'4A',venue:'Hall',suspended:false}]});

// Real STAPLER transactions with a private in-memory school. No browser traffic
// leaves the fixture. Reloading the tab keeps its session recovery key.
async function school(page,actor=user) {
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:user.email+',other@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['Alex','Beta'].map(name=>({id:'private_'+name,name,group:'EO',quota:'5',available:'0-16'}));
  day.lessons=[{id:'base',teachers:['private_Alex'],periods:'0',subject:'Math',className:'4A',venue:'Room'}];
  writeRoster(sql,{days:{[date]:day},runs:[],published:{},
    ...(actor.role==='user' ? {onDuty:{[date]:[actor.email]}} : {})});
  const secret=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const commands=[], errors=[];
  function request(body) {
    db.exec('BEGIN');
    try {
      const result=suite.run('roster','stapler',actor,{expectedActor:actor.email,...body});
      db.exec('COMMIT');
      if (body.tabRecovery && result.initialised && result.canEdit) result.tabKey=secret;
      return result;
    } catch(error) { db.exec('ROLLBACK'); throw error; }
  }
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('planRequest',body=>{ commands.push(body); return request(body); });
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://setup.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  const dialog=page.getByRole('dialog');
  const click=(name,host=page.locator('main'))=>host.getByRole('button',{name,exact:true}).click();
  async function enter() {
    await page.goto('https://setup.test/');
    await page.evaluate(async ({date,user})=>{
      const {sharedStapler}=await import('/roster-stapler.js');
      sharedStapler({tools:document.querySelector('main div')},{user,revision:0,
        stapler:window.planRequest,status(){}},date,()=>{});
    },{date,user:actor});
    await expect(page.getByRole('button',{name:'Refresh plan'})).toBeVisible();
  }
  async function review(payload,setup=true) {
    if (!await page.getByRole('button',{name:'Import JSON'}).isVisible())
      await page.getByText('Files',{exact:true}).click();
    await click('Import JSON');
    await dialog.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(payload))});
    if (setup) await dialog.getByLabel('Import scope').selectOption('setup');
    await dialog.getByRole('checkbox').check();
  }
  await enter();
  await click('Copy these lessons once');
  const start=page.getByRole('dialog',{name:'Start from working day'});
  await start.getByLabel('After starting').selectOption('management');
  await start.getByRole('button',{name:'Start from working day'}).click();
  await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
  return {db,commands,errors,click,enter,review,dialog,request,read:()=>request({action:'read',date}),
    revoke:()=>writeRoster(sql,{...readRoster(sql),onDuty:{}}),
    baseline:()=>readRoster(sql).days[date],day};
}

test('Download the selected local copy with its own guest and clock without taking the online lock',async({page})=>{
  const {db,commands,errors,click,enter,review,dialog,request,read}=await school(page);
  try {
    const retained=()=>page.evaluate(()=>JSON.stringify(sessionStorage));
    await review(file('Art',['Club']));
    await click('Replace draft',dialog);
    await expect.poll(retained).toContain('gsis.stapler.recovery');
    const earlier=await retained();
    await review(file('English',['Band']),false);
    await click('Replace draft',dialog);
    await expect.poll(retained).not.toBe(earlier);
    const both=await retained();
    await click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    const {token}=request({action:'acquire',date,version:0,revision:0});
    request({action:'configure',date,version:0,revision:0,token,teacher:'Later'});
    const online=read();
    page.once('dialog',d=>d.accept());
    await enter();
    const selection=page.getByLabel('Local draft',{exact:true});
    await expect(selection).toBeVisible();
    await expect(page.getByRole('button',{name:'Use my draft'})).toHaveCount(0);
    async function download(button,detail,filename) {
      await click(button);
      await expect(dialog).toContainText(detail);
      const [download]=await Promise.all([page.waitForEvent('download'),click('Download JSON',dialog)]);
      expect(download.suggestedFilename()).toContain(filename);
      const content=await readFile(await download.path(),'utf8');
      expect(content).not.toMatch(/private_|guest_|@gsps|token|tabKey|pending|requests/);
      return JSON.parse(content);
    }
    const local='Download local draft JSON';
    const latest=await download(local,'Latest copy','Local_v0_latest');
    expect(latest.tiles[0].subject).toBe('English');
    expect(latest.classes.map(c=>c.name)).toContain('Band');
    await selection.selectOption({index:1});
    const first=await download(local,'Earlier copy 1','Local_v0_earlier_1');
    expect(first.tiles[0].subject).toBe('Art');
    expect(first.classes.map(c=>c.name)).not.toContain('Band');
    for (const plan of [latest,first]) {
      expect(plan.teachers.map(p=>p.name)).toEqual(['Alex','Beta','Extra']);
      expect(plan.periods[1].startMinutes).toBe(455);
    }
    await page.getByText('Files',{exact:true}).click();
    const saved=await download('Download online recovery JSON','Online version 1','Online_v1');
    expect(saved.tiles[0].subject).toBe('Math');
    expect(saved.teachers.map(p=>p.name)).toEqual(['Alex','Beta','Later']);
    expect(saved.periods[1].startMinutes).toBe(450);
    expect(read().history).toEqual(online.history);
    expect(read().lock).toEqual(online.lock);
    expect(commands.filter(c=>c.action==='acquire')).toHaveLength(1);
    expect(await retained()).toBe(both);
    expect(errors).toEqual([]);
  } finally {db.close();}
});

test('Loss of planning access stops a local draft download already open for review',async({page})=>{
  const {db,click,enter,review,dialog,revoke,errors}=await school(page,{email:'duty@gsps.edu.sg',role:'user'});
  try {
    const downloads=[];
    page.on('download',file=>downloads.push(file.suggestedFilename()));
    await review(file());
    await click('Replace draft',dialog);
    await expect.poll(()=>page.evaluate(()=>JSON.stringify(sessionStorage))).toContain('gsis.stapler.recovery');
    await click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    page.once('dialog',d=>d.accept());
    await enter();
    const local='Download local draft JSON';
    await click(local);
    revoke();
    await click('Download JSON',dialog);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button',{name:local})).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Extra');
    expect(downloads).toEqual([]);
    expect(errors).toEqual([]);
  } finally {db.close();}
});

test('manager import previews local teachers and times, undo and nested imports keep the right setup',async({page})=>{
  const {db,commands,errors,click,review,dialog,read,baseline,day}=await school(page);
  try {
    const online=read(), teachers=page.getByRole('table',{name:'Teachers timetable'});
    const visitor=teachers.getByRole('cell',{name:'Extra P1',exact:true});
    const period=teachers.locator('thead th').nth(2);
    await review(file());
    await click('Cancel',dialog);
    await expect(visitor).toHaveCount(0);
    await expect(period).toContainText('07:30');
    await expect(page.getByText(/Unsaved edits/)).toHaveCount(0);
    await review(file());
    await click('Replace draft',dialog);
    await expect(visitor).toContainText('Art');
    await expect(period).toContainText('07:35');
    await click('Undo');
    await expect(visitor).toHaveCount(0);
    await expect(period).toContainText('07:30');
    await expect(page.getByText(/Unsaved edits/)).toHaveCount(0);
    await click('Redo');
    await expect(visitor).toContainText('Art');
    await review(file('Music',['Band']),false);
    await click('Replace draft',dialog);
    await expect(visitor).toContainText('Music');
    await expect(period).toContainText('07:35');
    await click('Preview draft');
    await expect(page.locator('main')).toContainText('New teachers for planning only · Extra');
    await expect(page.locator('main')).toContainText('P1 07:35');
    await expect(page.locator('main')).toContainText('Restored custom classes · Band');
    await expect(page.locator('main')).not.toContainText('Unknown teacher');
    expect(read().staff).toEqual(online.staff);
    expect(read().starts).toBeUndefined();
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const saved=read(), setup=commands.find(c=>c.action==='validate').classImport;
    expect(setup.guests).toEqual([{id:expect.stringMatching(/^guest_/),name:'Extra'}]);
    expect(commands.find(c=>c.action==='save').classImport).toEqual(setup);
    expect(saved.staff).toEqual([...online.staff,{...setup.guests[0],guest:true}]);
    expect(saved.lessons[0].teachers).toEqual([setup.guests[0].id]);
    expect(saved.starts).toEqual(starts);
    expect(saved.customClasses).toEqual(['Band']);
    expect(baseline()).toEqual(day);
    expect(errors).toEqual([]);
  } finally {db.close();}
});

test('a recovered setup stays separate from the online plan until the manager resumes or discards it',async({page})=>{
  const {db,commands,errors,click,review,dialog,read,enter}=await school(page);
  try {
    const online=read(), retained=()=>page.evaluate(()=>JSON.stringify(sessionStorage));
    await review(file());
    await click('Replace draft',dialog);
    await expect.poll(retained).toContain('gsis.stapler.recovery');
    expect(await retained()).not.toMatch(/Extra|07:35|guest_/);
    await click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    page.once('dialog',d=>d.accept());
    await enter();
    const visitor=page.getByRole('cell',{name:'Extra P1',exact:true});
    await expect(page.getByRole('table',{name:'Online versus your draft'})).toContainText('Extra');
    await expect(page.locator('main')).toContainText('P1 07:35');
    await expect(visitor).toHaveCount(0);
    await click('Start editing');
    await click('Use my draft');
    await click('Cancel',dialog);
    await expect(visitor).toHaveCount(0);
    await click('Use my draft');
    await click('Use my draft',dialog);
    await expect(visitor).toContainText('Art');
    await click('Preview draft');
    await expect(page.getByRole('button',{name:'Save draft'})).toBeVisible();
    await click('Discard edits');
    await click('Discard edits',dialog);
    await click('Both');
    await expect(visitor).toHaveCount(0);
    await expect(page.getByRole('table',{name:'Teachers timetable'})).toContainText('07:30');
    await expect.poll(retained).not.toContain('gsis.stapler.recovery');
    expect(commands.some(c=>c.action==='save')).toBe(false);
    expect(read().staff).toEqual(online.staff);
    expect(read().starts).toBeUndefined();
    expect(errors).toEqual([]);
  } finally {db.close();}
});
