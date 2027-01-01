import legacy from '../../shared/roster-stapler.js';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { nativePlan } from '../public/roster-stapler-native.js';
import { classicPlan } from '../public/roster-stapler-classic.js';

const context={date:'2027-01-04',staff:['One','Two','Three'].map((name,i)=>({id:'p'+i,name})),
  starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00')),
  lessons:[{id:'m',periods:'1-2',subject:'Math',className:'4A',venue:'Hall',teachers:['p0'],suspended:false}]};

async function open(page,file,options=context) {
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
  },options);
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
  expect(lessons.find(r=>r.periods==='1').coverFor).toEqual(['p0']);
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

test('Reassigned native cover preserves the original teacher and warns on export to Classic',async({page})=>{
  const {starts,date,staff}=context;
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({name,id:staffId})=>({name,staffId,cells:periods.map(()=>['','','',''])}));
  const base=legacy.create({date,id:'base',periods,teachers,formClasses:[],recesses:[]});
  const file=classicPlan(context);
  delete file.v2Groups;
  file.stateType='relief';
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private medical text',assignments:{1:'Two'}}];
  const plan=legacy.importLegacy(base,file,{people:staff});
  const tileId=plan.tiles.find(t=>t.importedRelief).id;
  const moved=legacy.apply(plan,{type:'edit',tileId,patch:{teacherId:'p2'}});
  const linked={...context,lessons:[{...context.lessons[0],teachers:['p2'],coverFor:['p0']}]};
  await open(page,moved,linked);
  await expect(page.getByText('Already converted · Cover · Three')).toBeVisible();
  await page.getByRole('combobox').selectOption({label:'Convert cover to a lesson for Three'});
  await page.getByText('Review incoming lessons').click();
  await expect(page.getByText(/Original team · One/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Private medical text');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const lessons=JSON.parse(await page.locator('output').textContent());
  expect(lessons.find(r=>r.periods==='1')).toMatchObject({teachers:['p2'],coverFor:['p0']});
  await page.getByRole('button',{name:'Export Classic 4.3 JSON'}).click();
  await expect(page.getByText(/Classic drops original teacher links/)).toBeVisible();
});
