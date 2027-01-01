import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { nativePlan } from '../public/roster-stapler-native.js';
import { classicPlan } from '../public/roster-stapler-classic.js';

const context={date:'2027-01-04',staff:['One','Two','Three'].map((name,i)=>({id:'p'+i,name})),
  starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00')),
  lessons:[{id:'m',periods:'1-2',subject:'Math',className:'4A',venue:'Hall',teachers:['p0'],suspended:false}]};

async function open(page,file) {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://local.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main><output></output>'});
    if (!/^\/[\w.-]+\.js$/.test(url.pathname)) return route.abort();
    return readFile(new URL('../public'+url.pathname,import.meta.url))
      .then(body=>route.fulfill({contentType:'text/javascript',body}));
  });
  await page.goto('https://local.test/');
  await page.evaluate(async options=>{
    const {interchange}=await import('/roster-stapler-interchange.js'), {modal}=await import('/ui.js');
    interchange(document.querySelector('main'),{...options,dialog:modal,editing:true,isCurrent:()=>true,
      edit:rows=>document.querySelector('output').textContent=JSON.stringify(rows)});
  },context);
  await page.getByRole('button',{name:'Import JSON'}).click();
  await page.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
}

test('Review relief locally, invalidate previous consent and reassign one period',async({page})=>{
  const file=classicPlan(context);
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private medical text',assignments:{1:'Two'}}];
  await open(page,file);
  const replace=page.getByRole('button',{name:'Replace draft'});
  const agree=page.getByRole('checkbox');
  await expect(page.getByText('Review existing relief',{exact:true})).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Private medical text');
  await expect(replace).toBeDisabled();
  const decision=page.getByRole('combobox').first();
  await decision.selectOption({label:'Remove cover and keep the original lesson'});
  await agree.check();
  await decision.selectOption({label:'Reassign'});
  await expect(agree).not.toBeChecked();
  await expect(replace).toBeDisabled();
  await page.getByRole('combobox').nth(1).selectOption({label:'Three'});
  await agree.check();
  await replace.click();
  const lessons=JSON.parse(await page.locator('output').textContent());
  expect(lessons.find(r=>r.periods==='1').teachers).toEqual(['p2']);
  expect(lessons.find(r=>r.periods==='2').teachers).toEqual(['p0']);
});

test('Changed groups cannot replace the draft before separate card review',async({page})=>{
  const file=nativePlan(context);
  file.tiles[0].period=6;
  await open(page,file);
  const replace=page.getByRole('button',{name:'Replace draft'});
  await expect(replace).toBeDisabled();
  await page.getByRole('button',{name:'Review as separate cards'}).click();
  await page.getByRole('checkbox').check();
  await replace.click();
  expect(JSON.parse(await page.locator('output').textContent()).map(row=>row.periods)).toEqual(['6','2']);
});
