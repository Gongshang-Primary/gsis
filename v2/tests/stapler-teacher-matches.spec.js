import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {classicPlan} from '../public/roster-stapler-classic.js';
import {nativePlan} from '../public/roster-stapler-native.js';

const date='2099-01-05';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const source={date,starts,staff:[{id:'raw1',name:'Dr Alpa'},{id:'raw2',name:'Beta'}],
  lessons:[{id:'one',teachers:['raw1'],periods:'1',className:'4A',subject:'Math',venue:'Room',suspended:false}]};
const admin={date,starts,staff:['Alpha','Beta','Dana'].map((name,i)=>({id:'local'+i,name})),
  lessons:[],canConfigure:true,canMapTeachers:true};

async function open(page,file,options=admin) {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://local.test' || route.request().method()!=='GET') {
      errors.push('Unexpected network request');
      return route.abort();
    }
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><main></main><output></output>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({contentType:url.pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://local.test/');
  await page.evaluate(async opts=>{
    const {interchange}=await import('/roster-stapler-interchange.js');
    const {modal}=await import('/ui.js');
    window.actions=[];
    interchange(document.querySelector('main'),{...opts,editing:true,dialog:modal,isCurrent:()=>!window.stale,
      edit(lessons,setup){window.actions.push({lessons,...(setup?{setup}:{})});return true;}});
  },options);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const upload=json=>page.getByLabel('Recovery JSON').setInputFiles({name:'test.json',
    mimeType:'application/json',buffer:Buffer.from(JSON.stringify(json))});
  const plan=page.getByLabel('Teacher in this plan'), incoming=page.getByLabel('Teacher in file');
  const consent=page.getByRole('checkbox');
  await click('Import JSON');
  await upload(file);
  return {errors,click,upload,plan,incoming,consent,actions:()=>page.evaluate(()=>window.actions)};
}

test('Classic suggestions require a choice. A change invalidates consent and the relief decision.',async({page})=>{
  await page.setViewportSize({width:375,height:760});
  const file=classicPlan(source);
  file.reliefAbsences=[{teacher:'Dr Alpa',periods:[1],assignments:{1:'Beta'},reason:'Secret reply'}];
  const {plan,errors,consent,click,actions}=await open(page,file);
  await expect(plan).toHaveValue('');
  await expect(consent).toBeDisabled();
  await expect(page.locator('body')).not.toContainText('Secret reply');
  await plan.click();
  await page.getByRole('combobox',{name:'Search staff'}).fill('Alpha');
  await page.locator('[data-staff-search]').getByRole('option',{name:/Alpha .* Possible match/}).click();
  const decision=page.getByLabel(/Relief decision/);
  await expect(decision).toBeVisible();
  await decision.selectOption('convert');
  await consent.check();
  await plan.selectOption('1');
  await expect(page.getByRole('alert')).toContainText('cannot share');
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await plan.selectOption('2');
  await expect(decision).toHaveValue('');
  await expect(consent).toBeDisabled();
  await decision.selectOption('convert');
  await consent.check();
  expect(await actions()).toEqual([]);
  await click('Replace draft');
  const [draft]=await actions();
  expect(draft.lessons[0]).toMatchObject({teachers:['local1'],coverFor:['local2']});
  expect(JSON.stringify(draft)).not.toMatch(/raw1|Dr Alpa|teacherMapping|Secret reply/);
  expect(errors).toEqual([]);
});

test('Native alias review resets on another upload. A stale or cancelled draft stays unchanged.',async({page})=>{
  const file=nativePlan(source);
  Object.assign(file.teachers[0],{name:'Alpha',timetableName:'Dana'});
  const {plan,errors,consent,click,actions,upload}=await open(page,file);
  await expect(plan).toHaveValue('');
  await expect(page.getByRole('alert')).toContainText('No unique current match');
  await plan.selectOption('0');
  await expect(page.getByText(/File row 1 · Dana \(Alpha\) → Alpha/)).toBeVisible();
  await consent.check();
  await upload(file);
  await expect(plan).toHaveValue('');
  await expect(consent).toBeDisabled();
  await plan.selectOption('2');
  await consent.check();
  await page.evaluate(()=>window.stale=true);
  await click('Replace draft');
  await expect(page.getByRole('alert')).toContainText('no longer current');
  await click('Cancel');
  expect(await actions()).toEqual([]);
  expect(errors).toEqual([]);
});

test('A file cannot grant an editor authority to match names or transfer a school identity',async({page})=>{
  const file={...classicPlan(source),canMapTeachers:true,canConfigure:true,teacherMapping:{'classic:0':'local0'}};
  const {plan,errors,consent,click,actions}=await open(page,file,{...admin,canMapTeachers:false});
  await expect(page.getByRole('alert')).toContainText('No unique current match');
  await expect(plan).toHaveCount(0);
  await expect(consent).toBeDisabled();
  await click('Cancel');
  expect(await actions()).toEqual([]);
  expect(errors).toEqual([]);
});

test('A reviewed missing native teacher no longer creates a guest. Original plan ids remain local.',async({page})=>{
  const file=nativePlan(source);
  const {plan,errors,consent,click,actions}=await open(page,file);
  const scope=page.getByLabel('Import scope');
  await scope.selectOption('setup');
  await consent.check();
  await plan.selectOption('0');
  await expect(scope).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await consent.check();
  await click('Replace draft');
  expect(await actions()).toEqual([{lessons:[{...source.lessons[0],teachers:['local0']}]}]);
  expect(errors).toEqual([]);
});

test('A setup with fewer periods cannot strand existing cards outside the new grid',async({page})=>{
  const sourceTiming={starts:['07:00','07:30'],ends:['07:30','08:00'],endOfDayMinutes:480};
  const file=nativePlan({date,...sourceTiming,staff:[],lessons:[]});
  const {consent,actions,click}=await open(page,file,{...admin,lessons:[
    {...source.lessons[0],periods:'5',teachers:['local0']},
  ]});
  await page.getByLabel('Import scope').selectOption('setup');
  await expect(page.getByRole('alert')).toContainText('outside this plan');
  await expect(consent).toBeDisabled();
  await click('Cancel');
  expect(await actions()).toEqual([]);
});

test('Two file rows sharing an alias require separate reviews and cannot merge onto one teacher',async({page})=>{
  const file=nativePlan({...source,lessons:[{...source.lessons[0],teachers:['raw1','raw2']}]});
  file.teachers[0].name='Shared alias';
  file.teachers[1].name='Shared alias';
  const {plan,incoming,errors,consent,click,actions}=await open(page,file);
  await plan.selectOption('0');
  await expect(consent).toBeDisabled();
  await click('Next name to review');
  await expect(incoming).toHaveValue('1');
  await expect(plan).toHaveValue('');
  await plan.selectOption('0');
  await expect(page.getByRole('alert')).toContainText('cannot share');
  await expect(consent).toBeDisabled();
  await plan.selectOption('1');
  await consent.check();
  await click('Replace draft');
  expect((await actions())[0].lessons[0].teachers).toEqual(['local0','local1']);
  expect(errors).toEqual([]);
});
for (const [kind,exporter] of [['Native',nativePlan],['Classic',classicPlan]]) test(kind+' added teacher needs review even for an exact school name',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const file=exporter({...source,staff:[{...source.staff[0],guest:true,name:'Alpha'},source.staff[1]]});
  const {plan,errors,consent,click,upload,actions}=await open(page,file);
  await expect(page.getByText(/The file marks this as an added teacher/)).toBeVisible();
  await expect(consent).toBeDisabled();
  await plan.selectOption('0');
  await expect(consent).toBeEnabled();
  await consent.check();
  await upload(file);
  await expect(consent).toBeDisabled();
  await expect(plan).toHaveValue('');
  await plan.selectOption('0');
  await consent.check();
  await click('Replace draft');
  expect((await actions())[0].lessons[0].teachers).toEqual(['local0']);
  expect(errors).toEqual([]);
});
