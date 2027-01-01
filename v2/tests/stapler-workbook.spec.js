import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { classicPlan } from '../public/roster-stapler-classic.js';

const staff=['One','Two','Three'].map((name,i)=>({id:'p'+i,name}));
const context={date:'2027-01-04',staff,canConfigure:true,
  starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00')),
  lessons:staff.map(({id},i)=>({id:'native_'+i,subject:['Art','PE','Science'][i],className:'4A',
    periods:String(i+1),teachers:[id],venue:'Hall',suspended:false}))};

async function fixture(sheets=['Odd Week','Even Week']) {
  const book=new ExcelJS.Workbook();
  for (const name of sheets) {
    const sheet=book.addWorksheet(name);
    for (const [i,day] of ['Monday','Tuesday','Wednesday','Thursday','Friday'].entries()) {
      sheet.getCell(3,2+i*17).value=day;
      for (let p=0;p<17;p++) sheet.getCell(4,2+i*17+p).value=p;
    }
    for (const [cell,value] of Object.entries({A5:'One',C5:'Math',C6:'4A',C7:'Hall',A9:'Two',
      T9:'Private lesson from another day',A13:'Unknown',C16:''})) sheet.getCell(cell).value=value;
  }
  const file=classicPlan({...context,lessons:[{...context.lessons[0],subject:'Math'}]});
  for (const key of ['teachers','v2Groups','periodsPerDay','dayFormat']) delete file[key];
  file.workbookBase64=Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
  file.selectedSheet=file.tiles[0].sheet=sheets[0];
  file.tiles.push({...file.tiles[0],day:'Tuesday',teacher:'Two',id:'other',subject:'Private lesson from another day'});
  return file;
}

async function mount(page) {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://local.test' || route.request().method()!=='GET') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main><output></output>'});
    if (!/^\/[\w.-]+\.js$/.test(url.pathname)) return route.abort();
    return readFile(new URL('../public'+url.pathname,import.meta.url))
      .then(body=>route.fulfill({contentType:'text/javascript',body}));
  });
  await page.goto('https://local.test/');
}
async function open(page,file,options=context) {
  await mount(page);
  await page.evaluate(async options=>{
    const {interchange}=await import('/roster-stapler-interchange.js'), {modal}=await import('/ui.js');
    interchange(document.querySelector('main'),{...options,dialog:modal,editing:true,isCurrent:()=>true,
      edit:rows=>document.querySelector('output').textContent=JSON.stringify(rows)});
  },options);
  await page.getByRole('button',{name:'Import JSON'}).click();
  await upload(page,file);
}
async function upload(page,file) {
  await page.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(file))});
}

test('Check paired worksheets locally, retain missing staff, park blank teachers and reset consent',async({page})=>{
  const requests=[];
  page.on('request',request=>requests.push(request.method()+' '+request.url()));
  await open(page,await fixture());
  const week=page.getByLabel('School week for'), scope=page.getByLabel('Current lessons');
  const agree=page.getByRole('checkbox'), replace=page.getByRole('button',{name:'Replace draft'});
  await expect(page.getByText('Review workbook teachers')).toBeVisible();
  for (const [summary,names] of [['Matched teachers','One, Two'],['No lesson cards','Two, Unknown'],
      ['In the plan only','Three'],['No match in Plan staff','Unknown']])
    await expect(page.locator('details').filter({hasText:summary})).toContainText(names);
  await expect(page.locator('body')).not.toContainText('Private lesson');
  await expect(agree).toBeDisabled();
  await scope.selectOption('keep');
  await expect(agree).toBeDisabled();
  await week.selectOption('even');
  await expect(page.getByText(/week does not match/)).toBeVisible();
  await expect(agree).toBeDisabled();
  await week.selectOption('odd');
  await agree.check();
  await scope.selectOption('replace');
  await expect(agree).not.toBeChecked();
  await expect(replace).toBeDisabled();
  await expect(page.getByText(/No matching teacher entry in this file for Three/)).toBeVisible();
  await scope.selectOption('keep');
  await agree.check();
  await replace.click();
  const rows=JSON.parse(await page.locator('output').textContent());
  expect(rows.filter(r=>r.pit).map(r=>r.subject)).toEqual(['Art','PE']);
  expect(rows.filter(r=>!r.pit).map(r=>r.subject)).toEqual(['Science','Math']);
  expect(JSON.stringify(rows)).not.toMatch(/Private lesson|workbookBase64|Unknown/);
  expect(requests.every(item=>/^GET https:\/\/local\.test\/(?:[\w.-]+\.js)?$/.test(item))).toBe(true);
});

test('Check single sheet, block invalid reloads and support explicit replacement',async({page})=>{
  const file=await fixture(['Term 1']);
  await open(page,file);
  const scope=page.getByLabel('Current lessons'), agree=page.getByRole('checkbox');
  await scope.selectOption('replace');
  await expect(page.getByLabel('School week for')).toHaveCount(0);
  await agree.check();
  await upload(page,{...file,selectedSheet:'Other'});
  await expect(page.getByText(/selected sheet or weekday does not match/)).toBeVisible();
  await expect(agree).toBeDisabled();
  await expect(agree).not.toBeChecked();
  await upload(page,{...file,workbookBase64:'UEsBAA=='});
  await expect(page.getByText(/embedded workbook could not be verified/)).toBeVisible();
  await expect(agree).toBeDisabled();
  await upload(page,file);
  await scope.selectOption('replace');
  await agree.check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  expect(JSON.parse(await page.locator('output').textContent()).map(r=>r.subject)).toEqual(['Math']);
});

test('Reject the wrong school week and unmatched active teachers without changing the draft',async({page})=>{
  const file=await fixture();
  await open(page,file,{...context,parity:'even'});
  await expect(page.getByText(/week does not match the Roster week/)).toBeVisible();
  const agree=page.getByRole('checkbox');
  await expect(agree).toBeDisabled();
  file.selectedSheet=file.tiles[0].sheet='Even Week';
  file.tiles[0].teacher='Unknown';
  await upload(page,file);
  await expect(page.getByText(/No unique current match for Unknown/)).toBeVisible();
  await expect(agree).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('output')).toHaveText('');
});

test('The shared plan honours an imported Even week with no manual switch to the Odd sheet',async({page})=>{
  await mount(page);
  await page.evaluate(async plan=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const user={email:'manager@gsps.edu.sg',role:'admin'};
    const ctx={user,status(){},stapler:async input=>({...plan,initialised:true,revision:1,version:1,
      canEdit:true,canApply:true,parity:'even',requests:[],history:[],startLessons:plan.lessons,
      operational:plan.lessons,...(input.action==='acquire' ?
        {token:'private',lock:{owner:user.email,expiresAt:Date.now()+120000}} : {})})};
    sharedStapler({tools:document.querySelector('main')},ctx,plan.date,()=>{});
  },context);
  await page.getByRole('button',{name:'Start editing'}).click();
  await page.getByText('Files',{exact:true}).click();
  await page.getByRole('button',{name:'Import JSON'}).click();
  await upload(page,await fixture());
  await expect(page.getByText(/week does not match the Roster week/)).toBeVisible();
  await expect(page.getByLabel('School week for')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Replace draft'})).toBeDisabled();
});
