import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const staff = {email:'teacher@gsps.edu.sg',role:'user'};
const duty = {email:'sponsor@gsps.edu.sg',role:'user'};
const admin = {email:'admin@gsps.edu.sg',role:'admin'};

// Use the real planning transactions. No network requests leave the fixture.
function school() {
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
  day.lessons = [{id:'m',className:'4A',subject:'Math',periods:'0',venue:'Room',teachers:['private_Alex']}];
  writeRoster(sql,{days:{[date]:day},onDuty:{[date]:[duty.email]},runs:[],published:{}});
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
  return {db,request,read:()=>readRoster(sql),errors:[],dropNextSave:false};
}

async function open(page,model,user) {
  page.on('pageerror',e=>model.errors.push(e.message));
  await page.route('**/*',async route=>{
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test') return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><link rel="stylesheet" href="/roster-classic.css"><main></main><output></output>'});
    if (pathname === '/api/stapler' || pathname === '/api/save') {
      const body = route.request().postDataJSON();
      try {
        const json = model.request(user,pathname.slice(5),body);
        if (body.action === 'save' && model.dropNextSave) {
          model.dropNextSave = false;
          return route.abort();
        }
        return route.fulfill({json});
      } catch (e) {
        return route.fulfill({status:e.status || 500,json:{error:e.message}});
      }
    }
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ({user,date})=>{
    const {sharedStapler} = await import('/roster-stapler.js');
    async function command(action,body) {
      const res = await fetch('/api/'+action,{method:'POST',body:JSON.stringify(body),
        headers:{'Content-Type':'application/json'}});
      const result = await res.json();
      if (!res.ok) throw Object.assign(Error(result.error),{status:res.status});
      return result;
    }
    const ctx = {user,revision:0,stapler:body=>command('stapler',body),
      status:text=>{document.querySelector('output').textContent=text;},
      save:async data=>{ctx.revision=(await command('save',{data,revision:ctx.revision})).revision;}};
    let stop;
    function render() {
      stop?.();
      const tools = document.createElement('div');
      document.querySelector('main').replaceChildren(tools);
      stop = sharedStapler({tools},ctx,date,render);
    }
    render();
  },{user,date});
  await expect(page.getByRole('button',{name:'Refresh plan'})).toBeVisible();
  const click = name=>page.locator('main').getByRole('button',{name,exact:true}).click();
  const accept = async name=>{
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button',{name,exact:true}).click();
    await expect(dialog).toHaveCount(0);
  };
  const edit = async value=>{
    await click('Math · 4A · Room');
    await page.getByRole('dialog').getByLabel('Subject').fill(value);
    await accept('Update draft');
  };
  return {click,accept,edit};
}

test('A sponsored planner confirms a draft. Only the duty officer applies it, with no publication',async ({page,context})=>{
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
    await officer.accept('Approve access');
    await expect(other.locator('main')).toContainText('approved');
    await teacher.click('Refresh plan');
    await teacher.click('Start editing');
    await teacher.edit('Art');
    await teacher.click('Undo');
    await expect(page.getByRole('button',{name:'Math · 4A · Room'})).toBeVisible();
    await teacher.click('Redo');
    await teacher.click('Preview draft');
    await expect(page.getByRole('table',{name:'Changes to the saved plan'})).toContainText('Art');
    await teacher.click('Save draft');
    await teacher.click('Confirm plan');
    await teacher.accept('Confirm plan');
    await expect(page.locator('main')).toContainText('Confirmed v2');
    await expect(page.getByRole('button',{name:'Apply to Roster'})).toHaveCount(0);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    await teacher.click('Finish editing');
    await expect(page.locator('main')).toContainText('Editing finished.');
    await officer.click('Refresh plan');
    await expect(other.locator('main')).toContainText('Confirmed v2');
    await officer.click('Start editing');
    await officer.click('Apply to Roster');
    await officer.accept('Apply to Roster');
    await expect(other.locator('main')).toContainText('Applied v2');
    expect(model.read().days[date].lessons[0].subject).toBe('Art');
    expect(model.read().published).toEqual({});
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});

test('One editor per date, stale token recovery, review of previous lessons and rollback as a draft',async ({page,context})=>{
  const model = school();
  try {
    const first = await open(page,model,admin);
    await first.click('Start editing');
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
    await editor.click('Start editing');
    await editor.edit('Music');
    await editor.click('Preview draft');
    model.dropNextSave = true;
    await editor.click('Save draft');
    await expect(page.getByRole('alert')).toContainText('Could not verify');
    await expect(page.locator('main')).not.toContainText('Saved draft');
    await editor.click('Refresh plan');
    await expect(page.locator('main')).toContainText('Version 1');
    expect(model.request(admin,'stapler',{date,action:'read'}).history).toHaveLength(1);
    expect(model.read().days[date].lessons[0].subject).toBe('Math');
    expect(model.errors).toEqual([]);
  } finally { model.db.close(); }
});
