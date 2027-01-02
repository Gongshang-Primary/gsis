import { test,expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const date='2099-01-05';
const action=(root,name)=>root.getByRole('button',{name,exact:true});

async function load(page,mode='empty') {
  const errors=[];
  await page.setViewportSize({width:390,height:800});
  await page.clock.setFixedTime(new Date(mode==='past'?'2099-01-05T16:00:00Z':'2099-01-04T23:00:00Z'));
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test' || route.request().method()!=='GET' || pathname.includes('/api/')) {
      errors.push('Unexpected external request');
      return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css">'+
        '<link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-operations.css"><main></main>'});
    if (pathname==='/favicon.ico') return route.fulfill({status:204});
    const body=await readFile(new URL('../public'+pathname,import.meta.url));
    return route.fulfill({body,contentType:pathname.endsWith('.js')?'text/javascript':
      pathname.endsWith('.css')?'text/css':'image/svg+xml'});
  });
  await page.goto('https://roster.test/?date='+date+'#Manage%20ad%20hoc%20relief');
  await page.evaluate(async ({date,mode,periodStarts})=>{
    const {mount}=await import('./suite-roster.js');
    const {emptyDay,schedule}=await import('./suite-roster-policy.js');
    const day=emptyDay(date), user={role:'user',email:'officer@gsps.edu.sg'};
    const data={days:{[date]:day},onDuty:{[date]:[user.email]}};
    const person={id:'linked',name:'Demo Person (SRE)'};
    if (mode!=='empty') {
      day.staff.push({...person,group:'Daily ad hoc',available:'0-16',quota:'',baseline:false});
      day.staff.push({id:'teacher',name:'Absent example',group:'EO',available:'0-16',quota:'2'});
      day.lessons.push({id:'l1',teachers:['teacher'],subject:'Art',className:'1A',periods:'0'});
      day.absences.push({id:'a1',staff:'teacher',periods:'0'});
      day.assignments.push({demandId:schedule(day).demands[0].id,staffId:person.id,origin:'manual'});
      const rows=[{coverStaffId:person.id,period:0}];
      data.published={[date]:rows};
      data.visibility={[date]:true};
      data.archive=[{id:'synthetic',date,rows}];
    }
    window.saves=[];
    window.calls=[];
    const ctx=window.ctx={revision:1,user,data,periodStarts,
      adHocContacts:[{...person,mobile:'PRIVATE'}],quotaInputs:{staff:[{id:'linked',employment:'SRE'}]},
      manageDutyLink:()=>window.calls.push('link'),
      save(next){ this.data=next;this.revision++;window.saves.push(next); },
      status(){}};
    mount(document.querySelector('main'),ctx);
  },{date,mode,periodStarts:defaultPeriodStarts});
  const dialog=page.locator('dialog[open]');
  const state=()=>page.evaluate(date=>({staff:window.ctx.data.days[date].staff,saves:window.saves.length,calls:window.calls}),date);
  return {dialog,state,errors};
}

test('One contact can be added, shortened and removed without copying its private fields',async({page})=>{
  const {dialog,state,errors}=await load(page);
  await action(page,'Add from Contacts').click();
  await dialog.locator('select').selectOption('linked');
  await expect(dialog).toContainText('Deploy employment · SRE');
  const availability=dialog.getByLabel('Available periods',{exact:true});
  const p0=action(dialog,'P0 at 07:00');
  await expect(availability).toHaveValue('0-16');
  await expect(p0).toHaveAttribute('aria-pressed','true');
  await action(dialog,'Clear periods').click();
  await action(dialog,'Add to this date').click();
  await expect(dialog.getByRole('alert')).toContainText('at least one');
  await action(dialog,'Whole day').click();
  await action(dialog,'P1 at 07:30').click();
  await expect(availability).toHaveValue('0,2-16');
  await availability.fill('0,2,16');
  await expect(action(dialog,'P3 at 08:30')).toHaveAttribute('aria-pressed','false');
  await action(dialog,'Add to this date').click();
  await expect(dialog).toHaveCount(0);
  expect(await state()).toEqual({staff:[{id:'linked',name:'Demo Person (SRE)',available:'0,2,16',
    group:'Daily ad hoc',quota:'',annual:'',baseline:false}],saves:1,calls:[]});
  await action(page,'Edit').click();
  await expect(dialog.getByLabel('TTb Name')).toHaveAttribute('readonly','');
  await p0.click();
  await action(dialog,'Save changes').click();
  await expect(dialog).toHaveCount(0);
  expect((await state()).staff[0].available).toBe('2,16');
  await action(page,'Delete').click();
  await action(dialog,'Delete').click();
  await expect(dialog).toHaveCount(0);
  expect(await state()).toEqual({staff:[],saves:3,calls:[]});
  expect(errors).toEqual([]);
});

test('New contact review routes exact matches to existing rows and similar matches to Contacts only after confirmation',async({page})=>{
  const {dialog,state,errors}=await load(page);
  await action(page,'Add new contact').click();
  const name=dialog.getByLabel('Basic name'), link=dialog.getByRole('link',{name:'Open Contacts'});
  await name.fill('Demo Persons');
  await expect(link).toBeHidden();
  await dialog.getByLabel('These are different people.').check();
  await expect(link).toHaveAttribute('href','/contacts/');
  await name.fill('Demo Person');
  await expect(link).toBeHidden();
  await expect(dialog.getByLabel('These are different people.')).toBeHidden();
  await action(dialog,'Use existing contact').click();
  await expect(dialog.locator('select')).toHaveValue('linked');
  await action(dialog,'Add to this date').click();
  await expect(dialog).toHaveCount(0);
  await action(page,'Add new contact').click();
  await name.fill('Demo Person');
  await action(dialog,'Edit availability').click();
  await expect(dialog.getByLabel('TTb Name')).toHaveValue('Demo Person (SRE)');
  await action(dialog,'Cancel').click();
  await expect(page.locator('body')).not.toContainText('PRIVATE');
  expect(await state()).toMatchObject({saves:1,calls:[]});
  expect(errors).toEqual([]);
});

test('Manual rows cannot duplicate a Contacts identity and stale contact choices cannot save',async({page})=>{
  const {dialog,state,errors}=await load(page);
  await action(page,'Add row').click();
  await dialog.getByLabel('TTb Name').fill('Demo   Person (sre)');
  await action(dialog,'Save changes').click();
  await expect(dialog.getByRole('alert')).toContainText('Add from Contacts');
  await action(dialog,'Cancel').click();
  await action(page,'Add from Contacts').click();
  await dialog.locator('select').selectOption('linked');
  await page.evaluate(()=>window.ctx.adHocContacts=[]);
  await action(dialog,'Add to this date').click();
  await expect(dialog.getByRole('alert')).toContainText('Contacts changed');
  expect(await state()).toEqual({staff:[],saves:0,calls:[]});
  expect(errors).toEqual([]);
});

test('Assigned cover must be resolved before removal or a partial day edit',async({page})=>{
  const {dialog,state,errors}=await load(page,'assigned');
  const before=await state();
  await expect(action(page,'Private duties')).toBeVisible();
  await action(page,'Edit').click();
  await action(dialog,'P0 at 07:00').click();
  await action(dialog,'Save changes').click();
  await expect(dialog.getByRole('alert')).toContainText('P0 is assigned');
  await action(dialog,'Cancel').click();
  await action(page,'Delete').click();
  await action(dialog,'Delete').click();
  await expect(dialog.getByRole('alert')).toContainText('Assign Relief');
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});

test('A past activation has no add, edit, import, remove or link actions',async({page})=>{
  const {state,errors}=await load(page,'past');
  await expect(page.locator('main')).toContainText('Private duties links have expired.');
  for (const name of ['Add row','Add from Contacts','Add new contact','Edit','Delete','Import','Private duties'])
    await expect(action(page,name)).toHaveCount(0);
  expect(await state()).toMatchObject({saves:0,calls:[]});
  expect(errors).toEqual([]);
});
test('Creating a teacher is separate from dated activation and a lost reply uses the same receipt',async({page})=>{
  const {dialog,state,errors}=await load(page);
  await page.evaluate(()=>{
    const contact={id:'fresh',name:'River Vale (SRE)',status:'Inactive'};
    let original;
    window.ctx.adHocContact=async input=>{
      const source={epoch:'synthetic',revision:4};
      window.calls.push(input.operation);
      if(input.operation==='choices')
        return {source,edition:1,people:[]};
      if (!original) {
        original=JSON.stringify(input);
        throw Error('Lost reply');
      }
      if (JSON.stringify(input)!==original) throw Error('Changed request');
      return {source:{...source,revision:5},edition:1,people:[contact],created:contact};
    };
    const save=window.ctx.save;
    window.ctx.save=function(...args) {
      window.activation=args[5];
      return save.apply(this,args);
    };
  });
  await action(page,'Add new contact').click();
  await dialog.getByLabel('Basic name').fill('River Vale');
  await dialog.getByLabel('Singapore mobile number').fill('8102 3456');
  await action(dialog,'Create inactive teacher').click();
  await expect(dialog.getByLabel('Basic name')).toBeDisabled();
  await action(dialog,'Retry same creation').click();
  await expect(dialog.locator('select')).toHaveValue('fresh');
  await expect(dialog).toContainText('Inactive Contact');
  const pending=await state();
  expect(pending.calls).toEqual(['choices','create','create']);
  expect(pending.saves).toBe(0);
  expect(pending.staff).toEqual([]);
  await dialog.getByLabel('Available periods',{exact:true}).fill('2,3');
  await action(dialog,'Add to this date').click();
  await expect(dialog).toHaveCount(0);
  expect((await state()).staff[0]).toMatchObject({id:'fresh',name:'River Vale (SRE)',group:'Daily ad hoc'});
  expect(await page.evaluate(()=>window.activation)).toEqual({id:'fresh',date,source:{epoch:'synthetic',revision:5},edition:1});
  expect(await page.evaluate(()=>JSON.stringify(window.saves))).not.toContain('8102');
  expect(errors).toEqual([]);
});
