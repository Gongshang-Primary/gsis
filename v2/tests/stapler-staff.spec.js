import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {Suite} from '../server/suite.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {writeRoster,readRoster} from '../server/suite-roster-storage.mjs';

async function fixture(page) {
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:320,height:680});
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://staff.test' || route.request().method()!=='GET') {
      errors.push('Unexpected request');
      return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'+
        '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (pathname==='/favicon.ico') return route.fulfill({status:204});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://staff.test/');
  return {errors,click:name=>page.getByRole('button',{name,exact:true}).click(),
    d:page.getByRole('dialog',{name:'Plan staff'})};
}

test('Phone planner converts the selected guest through a suffix search, preserving the plan and the operational day',async({page})=>{
  const {errors,click,d}=await fixture(page);
  const db=new DatabaseSync(':memory:');
  try {
    const sql={exec(q,...args) {
      const rows=db.prepare(q).all(...args);
      rows.toArray=()=>rows.slice();
      return rows;
    }};
    const date='2099-01-05',user={role:'admin',email:'admin@gsps.edu.sg'};
    const suite=new Suite(sql,{ADMIN_EMAILS:user.email+',other@gsps.edu.sg'});
    db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
    const day=emptyDay(date);
    writeRoster(sql,{days:{[date]:day},runs:[],published:{}});
    const teachers=['Alex (SRE)','Alex (MK)','Fran'].map((ttbName,i)=>({
      id:'row_'+i,staffId:'private_'+i,ttbName,status:'Deploy',appointmentId:i===1?'mk':'',
    }));
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers,appointments:[{id:'mk',name:'MK Teacher'}]}));
    const request=body=>suite.run('roster','stapler',user,{...body,date,expectedActor:user.email});
    const read=()=>request({action:'read'});
    const {token}=request({action:'acquire',version:0,revision:0,standalone:true,name:'Trial',blank:true});
    const guest=request({action:'configure',token,version:0,teacher:'Visiting artist'}).staff[0].id;
    const saved=request({action:'save',token,version:1,lessons:[
      {id:'lesson',className:'4A',subject:'Art',teachers:[guest],periods:'1'},
      {id:'parked',className:'4B',subject:'Art',teachers:[guest],periods:'',pit:true},
    ]});
    request({action:'release',token});
    await page.exposeFunction('staffRequest',request);
    await page.evaluate(async({date,user})=>{
      const {sharedStapler}=await import('./roster-stapler.js');
      sharedStapler({tools:document.querySelector('main div')},{user,revision:0,
        stapler:window.staffRequest,status(){}},date,()=>{});
    },{date,user});
    await click('Start editing');
    const tools=page.getByText('Plan tools',{exact:true});
    await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
    if (await tools.isVisible()) await tools.click();
    await page.getByText('Plan settings',{exact:true}).click();
    await click('Plan staff');
    await expect(d).not.toContainText('Alex (MK)');
    await expect(d.getByLabel('Teacher source')).toHaveValue('convert');
    await d.getByLabel('Planning teacher',{exact:true}).selectOption({label:'Visiting artist'});
    const target=d.getByLabel('Published Deploy teacher',{exact:true});
    await target.click();
    const search=page.getByRole('combobox',{name:'Search staff'});
    await search.fill('sre');
    await expect(page.getByRole('listbox').getByRole('option',{name:'Alex (SRE)'})).toHaveCount(1);
    await search.press('Enter');
    await expect(d).toContainText('Visiting artist → Alex (SRE)');
    await expect(d).toContainText('Keep all 2 related cards, including 1 in the Card Pit');
    expect(await d.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await click('Save staff revision');
    await expect(d).toHaveCount(0);
    const linked=read();
    expect(linked.staff).toEqual([{id:guest,name:'Alex (SRE)'}]);
    expect(linked.lessons).toEqual(saved.lessons);
    expect(linked.confirmedVersion).toBeNull();
    expect(readRoster(sql).days[date]).toEqual(day);
    expect(errors).toEqual([]);
  } finally {db.close();}
});

test('Adding a guest is explicit, changes of mode reset choices and a same name conversion requires checking the source',async({page})=>{
  const {errors,click,d}=await fixture(page);
  await page.evaluate(async()=>{
    const {setupControls}=await import('./roster-stapler-cards.js');
    const {modal}=await import('./ui.js');
    window.commands=[];
    setupControls(document.querySelector('main'),modal,{
      lessons:[],staff:[{id:'a',name:'Alex',guest:true}],staffChoices:{edition:3,names:['Alex','Fran']},
    },[],command=>window.commands.push(command));
  });
  await click('Plan staff');
  const action=d.getByLabel('Teacher source');
  const target=d.getByLabel('Published Deploy teacher');
  await action.selectOption('link');
  await target.selectOption({label:'Alex'});
  await click('Save staff revision');
  await expect(d.getByRole('alert')).toContainText('select Alex');
  await action.selectOption('convert');
  await expect(target).toHaveValue('');
  await action.selectOption('guest');
  await expect(target).toBeHidden();
  await d.getByLabel('Teacher name').fill('Visitor');
  await click('Save staff revision');
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(()=>window.commands)).toEqual([{teacher:'Visitor',link:false}]);
  expect(errors).toEqual([]);
});

test('An empty published list permits only a local planning name and sends no identity fields',async({page})=>{
  const {errors,click,d}=await fixture(page);
  await page.evaluate(async()=>{
    const {setupControls}=await import('./roster-stapler-cards.js');
    const {modal}=await import('./ui.js');
    window.commands=[];
    setupControls(document.querySelector('main'),modal,{lessons:[],staff:[]},[],
      command=>window.commands.push(command));
  });
  await click('Plan staff');
  await expect(d).toContainText('No additional eligible published teachers');
  await expect(d.getByLabel('Teacher source')).toHaveValue('guest');
  await expect(d.getByLabel('Published Deploy teacher')).toBeHidden();
  await d.getByLabel('Teacher name').fill('   ');
  await click('Save staff revision');
  await expect(d.getByRole('alert')).toContainText('Enter a teacher name');
  await d.getByLabel('Teacher name').fill(' Visiting artist ');
  await click('Save staff revision');
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(()=>window.commands)).toEqual([{teacher:'Visiting artist',link:false}]);
  expect(errors).toEqual([]);
});
