import {test,expect} from '@playwright/test';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {dailyReport,captureDailyReport,claimDailyMail,acknowledgeDailyMail} from '../server/roster-daily-report.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';

const date='2099-01-05', now=Date.parse(date+'T08:00:00+08:00');
const admin={email:'fixture-admin@gsps.edu.sg',role:'admin'};
const duty={email:'fixture-duty@gsps.edu.sg',role:'user'};
const people=['north','south'].map(id=>({id,email:id+'@gsps.edu.sg'}));
function fixture() {
  const db=new DatabaseSync(':memory:');
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  for (const person of people) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',person.id,
    JSON.stringify({...person,directoryName:'Example '+person.id}));
  const rows=[{id:'lesson',period:2,absent:'Absent',cover:'Relief',coverStaffId:'cover'}];
  const data={days:{[date]:{date,staff:[]}},visibility:{[date]:true},published:{[date]:rows},
    onDuty:{[date]:[duty.email]},archive:[{date,id:crypto.randomUUID(),rows,at:new Date(now).toISOString()}]};
  captureDailyReport(sql,{},data,admin,now);
  writeRoster(sql,data);
  const request=(input,user=admin,connected=true)=>dailyReport(sql,user,
    {date,expectedActor:user.email,revision:1,...input},1,now,connected);
  const read=()=>request({action:'read'});
  const school=(person=people[0])=>request({action:'save',scope:'school',version:read().school.version,
    settings:{subject:'Duty cover',automatic:true,time:'07:35',recipients:[person]}});
  return {db,sql,request,school,read};
}

async function open(page,model,user=admin,connected=true) {
  await page.setViewportSize({width:375,height:780});
  await page.exposeFunction('daily',input=>model.request(input,user,connected));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-operations.css"><main></main>'});
    if (!['/roster-daily-report.js','/ui.js','/table.js','/table.css','/base.css','/roster-operations.css'].includes(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async date=>{
    const {dailyReportPanel}=await import('/roster-daily-report.js');
    const tools=document.querySelector('main');
    const draw=()=>{
      tools.replaceChildren();
      return dailyReportPanel({tools},{dailyReport:input=>window.daily(input)},date,draw);
    };
    await draw();
  },date);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Recipients and report settings');
  return click;
}

test('Admin reviews exact recipients, subject and Singapore time before enabling date mail on a phone',async ({page})=>{
  const model=fixture();
  try {
    const click=await open(page,model);
    const enabled=page.getByRole('checkbox',{name:'Send automatically'});
    await expect(enabled).not.toBeChecked();
    await enabled.check();
    await expect(page.getByRole('button',{name:'Save report settings'})).toBeDisabled();
    await page.getByLabel('Automatic send time (SGT)').fill('07:35');
    await page.getByRole('checkbox',{name:/Example south/}).check();
    await click('Save report settings');
    const review=page.getByRole('dialog',{name:'Review automatic mail'});
    await expect(review).toContainText(date);
    await expect(review).toContainText('07:35 SGT');
    await expect(review).toContainText('Daily Updates');
    await expect(review).toContainText('south@gsps.edu.sg');
    await expect(review).not.toContainText('north@gsps.edu.sg');
    await expect(review).toContainText('school sending mailbox');
    expect(await review.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
    await click('Cancel');
    expect(model.read().settings.automatic).toBeUndefined();
    await click('Save report settings');
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('Report settings saved');
    expect(model.read().settings.automatic).toBe(true);
    expect(model.read().school.automatic).toBeUndefined();
    const job=claimDailyMail(model.sql,()=> 'admin',now);
    await click('Refresh report');
    await expect(page.locator('main')).toContainText('Claimed');
    await expect(page.locator('main')).toContainText('No automatic retry');
    acknowledgeDailyMail(model.sql,{id:job.id,status:'uncertain'},now+1);
    await click('Refresh report');
    await expect(page.locator('main')).toContainText('Delivery uncertain');
    await click('Report preview');
    await expect(page.locator('main')).toContainText('Check the school sending mailbox');
  } finally {model.db.close();}
});

test('Changing school defaults invalidates an open automatic review',async ({page})=>{
  const model=fixture();
  try {
    const click=await open(page,model);
    await page.getByLabel('Apply settings to').selectOption('school');
    await page.getByRole('checkbox',{name:'Send automatically'}).check();
    await page.getByRole('checkbox',{name:/Example north/}).check();
    await click('Save report settings');
    await expect(page.getByRole('dialog')).toContainText('School defaults');
    model.school(people[1]);
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('report changed');
    expect(model.read().school.recipients[0].id).toBe('south');
    page.once('dialog',d=>d.accept());
    await click('Refresh report');
    await click('Recipients and report settings');
    await page.getByLabel('Apply settings to').selectOption('school');
    await page.getByLabel('Automatic send time (SGT)').fill('07:40');
    await click('Save report settings');
    await expect(page.getByRole('dialog')).toContainText('south@gsps.edu.sg');
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('Report settings saved');
    expect(model.read().school.time).toBe('07:40');
  } finally {model.db.close();}
});

test('A duty officer can save a manual date override but cannot restore automatic school defaults',async ({page})=>{
  const model=fixture();
  try {
    model.school();
    const click=await open(page,model,duty);
    await expect(page.getByRole('checkbox',{name:'Send automatically'})).toHaveCount(0);
    await expect(page.locator('main')).toContainText('manual only');
    await page.getByLabel('Email subject').fill('Manual review');
    page.once('dialog',d=>d.accept());
    await click('Save report settings');
    await expect(page.getByRole('status')).toContainText('Report settings saved');
    expect(model.read().settings.automatic).toBeUndefined();
    expect(model.read().school.automatic).toBe(true);
    await expect(page.getByRole('button',{name:'Restore school defaults'})).toBeDisabled();
  } finally {model.db.close();}
});

test('Unconfigured relay disables automatic delivery for Admins',async ({page})=>{
  const model=fixture();
  try {
    await open(page,model,admin,false);
    await expect(page.getByRole('checkbox',{name:'Send automatically'})).toBeDisabled();
    await expect(page.locator('main')).toContainText('Automatic delivery is not connected');
  } finally {model.db.close();}
});

test('Restoring automatic defaults requires a fresh review when the recipients change',async ({page})=>{
  const model=fixture();
  try {
    model.school(people[0]);
    model.request({action:'save',scope:'date',version:model.read().settings.version,
      settings:{subject:'Manual',time:'07:20',recipients:[people[0]]}});
    const click=await open(page,model);
    await click('Restore school defaults');
    const review=page.getByRole('dialog',{name:'Review automatic mail'});
    await expect(review).toContainText('north@gsps.edu.sg');
    await expect(review).toContainText(date+' only');
    model.school(people[1]);
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('report changed');
    expect(model.read().custom).toBe(true);
    expect(model.read().settings.automatic).toBeUndefined();
    await click('Refresh report');
    await click('Recipients and report settings');
    await click('Restore school defaults');
    await expect(review).toContainText('south@gsps.edu.sg');
    await expect(review).not.toContainText('north@gsps.edu.sg');
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('Report settings saved');
    expect(model.read().custom).toBe(false);
    expect(model.read().settings.automatic).toBe(true);
    expect(model.read().settings.recipients.map(p=>p.id)).toEqual(['south']);
  } finally {model.db.close();}
});

for (const [status,message] of [['accepted','Verify inbox delivery separately'],['blocked','Blocked before submission']])
  test('The receipt shows '+status+' without offering an automatic retry',async ({page})=>{
    const model=fixture();
    try {
      model.school();
      const job=claimDailyMail(model.sql,()=> 'admin',now);
      acknowledgeDailyMail(model.sql,{id:job.id,status},now+1);
      await open(page,model);
      await expect(page.locator('main')).toContainText(message);
      await expect(page.locator('main')).toContainText('No automatic retry');
      expect(claimDailyMail(model.sql,()=> 'admin',now+2)).toBeNull();
    } finally {model.db.close();}
  });

test('Long subjects fit the phone review. A changed school address invalidates approval',async ({page})=>{
  const model=fixture();
  try {
    const click=await open(page,model);
    const subject='S'.repeat(180);
    await page.getByLabel('Email subject').fill(subject);
    await page.getByRole('checkbox',{name:'Send automatically'}).check();
    await page.getByRole('checkbox',{name:/Example north/}).check();
    await click('Save report settings');
    const review=page.getByRole('dialog',{name:'Review automatic mail'});
    await expect(review).toContainText(subject);
    expect(await review.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
    model.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='north'");
    await click('Confirm automatic mail');
    await expect(page.getByRole('status')).toContainText('Check changed addresses');
    expect(model.read().settings.automatic).toBeUndefined();
    expect(claimDailyMail(model.sql,()=> 'admin',now)).toBeNull();
  } finally {model.db.close();}
});
