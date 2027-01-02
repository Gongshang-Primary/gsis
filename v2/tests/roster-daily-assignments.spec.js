import {test,expect} from '@playwright/test';
import ExcelJS from 'exceljs';
import {fileURLToPath} from 'node:url';
import {display,emptyDay} from '../public/suite-roster-policy.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {schoolInterval} from '../public/roster-period-time.js';

const first='2099-01-05',second='2099-01-06',email='officer@gsps.edu.sg';
function fixture(date) {
  const day=emptyDay(date);
  day.staff=['Absent','Published','Draft'].map(id=>({
    id,name:id+' '+(date===first?'Monday':'Tuesday'),group:'EO',available:'1-8',quota:'4'}));
  day.lessons=[{id:'one',teachers:['Absent'],subject:'Art',className:'4A',venue:'Studio',periods:'2-4'}];
  day.absences=[{id:'away',staff:'Absent',periods:'2-4',note:'Private reason'}];
  const [a,,c]=display(day);
  day.assignments=[{staffId:'Published',demandId:a.id,origin:'manual'}];
  day.manualNoCover=[c.id];
  day.noCoverReasons={[c.id]:'Confidential choice'};
  const published=display(day);
  day.assignments[0].staffId='Draft';
  return {day,published};
}
const report=(alias,date,id,periods=[2])=>({
  id,email:alias+'@gsps.edu.sg',date,periods,at:'2099-01-02T10:00:00Z',by:email,
  generalNote:'Private note '+id,otherReason:'Private reason '+id,
});
const people=['One','Two'].map(name=>({name,email:name.toLowerCase()+'@gsps.edu.sg'}));
async function open(page,{role='admin',tab='School',absenceCalendar=[],groups=false,changedBell=false}={}) {
  const a=fixture(first),b=fixture(second);
  const starts={...defaultPeriodStarts};
  const issuedByDate={};
  if (changedBell) {
    issuedByDate[first]=Array.from({length:17},(_,i)=>schoolInterval(starts,i));
    a.day.assignments[0].staffId='Published';
    starts[3]='08:45';
  }
  if (groups) {
    a.published[0].groupOnly=true;
    a.published[1].members=[{className:'4A'},{className:'4A',groupOnly:true}];
  }
  const data={days:{[first]:a.day,[second]:b.day},published:{[first]:a.published,[second]:b.published},
    visibility:{[first]:true,[second]:false},onDuty:role==='user'?{[first]:[email]}:{},absenceCalendar};
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-operations.css"><link rel="stylesheet" href="/roster-absence.css"><main></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    const path=pathname==='/exceljs.min.js'?'../node_modules/exceljs/dist/exceljs.min.js':'../public'+pathname;
    return route.fulfill({path:fileURLToPath(new URL(path,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({data,role,tab,first,second,email,people,starts,issuedByDate})=>{
    const {absenceCalendar}=await import('/suite-absence-calendar.js');
    window.writes=[];
    const ctx={data,user:{role,email},periodStarts:starts,issuedByDate,revision:5,absenceContacts:people,
      status(){},save(data){window.writes.push(data);}};
    window.advanceRevision=()=>ctx.revision++;
    const ui={tools:document.querySelector('main')};
    const select=(date,draft)=>absenceCalendar(ctx,ui,date,select,tab,second,draft);
    select(first);
  },{data,role,tab,first,second,email,people,starts,issuedByDate});
}
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
const relief=page=>page.getByRole('tab',{name:'Relief Assignments'}).click();
async function workbook(page,action='Export Visible') {
  await click(page,'Download Excel');
  const [file]=await Promise.all([page.waitForEvent('download'),click(page,action)]);
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  const sheet=book.worksheets[0];
  const values=sheet.getSheetValues().slice(1);
  expect(JSON.stringify(values)).not.toMatch(/Confidential choice|Private reason|Private note|coverStaffId/);
  return {name:sheet.name,values};
}

test('review a selected date, switch draft and publication, then export the matching rows only',async({page})=>{
  await open(page);
  await relief(page);
  const output=page.locator('tbody');
  const source=page.getByLabel('Roster view',{exact:true});
  const link=page.getByRole('link',{name:'Assign Relief'});
  await expect(link).toHaveAttribute('href','?date='+first+'#assignRelief');
  await expect(page.locator('.roster-summary')).toContainText('1 unassigned');
  await expect(page.locator('.roster-summary')).toContainText('1 unpublished');
  await expect(page.locator('.roster-summary')).toContainText('1 no relief');
  await expect(output).toContainText('Draft Monday');
  await expect(output).not.toContainText('Published Monday');
  await source.selectOption('published');
  await expect(output).toContainText('Published Monday');
  await expect(output).not.toContainText('Draft Monday');
  await page.getByLabel('Relief date').fill(second);
  await expect(link).toHaveAttribute('href','?date='+second+'#assignRelief');
  await expect(output).toContainText('Published Tuesday');
  await expect(page.getByText('This publication is hidden from teachers.')).toBeVisible();
  await source.selectOption('draft');
  await expect(output).toContainText('Draft Tuesday');
  await expect(page.locator('.roster-summary')).toContainText('3 unpublished');
  await page.getByRole('searchbox').fill('P2');
  const {values,name}=await workbook(page);
  expect(name).toContain(second);
  expect(values).toHaveLength(2);
  expect(values[1]).toContain('Draft Tuesday');
  expect(values[1]).toContain('Unpublished');
  expect(JSON.stringify(values)).not.toMatch(/Monday|Published Tuesday|@gsps/);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('off duty Power sees only visible public fields, including in Excel',async({page})=>{
  await open(page,{role:'power'});
  await relief(page);
  await expect(page.locator('tbody')).toContainText('Published Monday');
  await expect(page.locator('main')).not.toContainText(/Draft Monday|Absent Monday|No relief|Unassigned|Current draft/);
  await expect(page.getByRole('link',{name:'Assign Relief'})).toHaveCount(0);
  const {values}=await workbook(page,'Export All');
  expect(JSON.stringify(values)).not.toMatch(/Absent Monday|Draft Monday|No relief|Unassigned|Tuesday|@gsps/);
  await page.getByLabel('Relief date').fill(second);
  await expect(page.locator('main')).toContainText('No relief assignments are available');
  await expect(page.getByRole('button',{name:'Download Excel'})).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/Draft Tuesday|Published Tuesday/);
});

test('duty authority expires across the selected range and cannot follow a date switch',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await open(page,{role:'user'});
  await relief(page);
  await expect(page.locator('tbody')).toContainText('Draft Monday');
  await page.getByLabel('Relief date').fill(second);
  await expect(page.locator('tbody')).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Assign Relief'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Download Excel'})).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/Draft Tuesday|Published Tuesday/);
});

test('filtered school selection and Excel span matching pages but exclude other duty dates and private notes',async({page})=>{
  const reports=Array.from({length:55},(_,i)=>report('group'+i,first,'r'+i));
  reports.push(report('single',first,'other'),report('groupprivate',second,'hidden'));
  await open(page,{role:'user',absenceCalendar:reports});
  const search=page.getByRole('searchbox');
  await search.fill('group');
  await expect(page.locator('.ops-pagination')).toContainText('of 55 entries');
  await click(page,'Select all matching entries');
  await expect(page.locator('.ops-selection-bar')).toContainText('55 selected');
  await click(page,'Next');
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await expect(page.locator('tbody input:checked')).toHaveCount(5);
  const {values}=await workbook(page);
  expect(values).toHaveLength(56);
  expect(JSON.stringify(values)).not.toMatch(/single@|groupprivate/);
  const all=await workbook(page,'Export All');
  expect(all.values).toHaveLength(57);
  expect(JSON.stringify(all.values)).not.toMatch(/groupprivate/);
  await search.fill('group54');
  await expect(page.locator('.ops-selection-bar')).toContainText('0 selected');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Delete selected'})).toBeDisabled();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('clash review rejects a stale selection and keeps both teachers',async({page})=>{
  await open(page,{tab:'Report',absenceCalendar:[report('one',first,'a')]});
  const input=page.getByPlaceholder('Search and add teachers');
  for(const name of ['one','two']) {await input.fill(name);await input.press('Enter');}
  await page.locator('[data-period="2"]').click();
  await click(page,"I'm not available during the above selected periods");
  await click(page,'Review remaining teachers');
  const dialog=page.getByRole('dialog');
  await page.evaluate(()=>window.advanceRevision());
  await click(dialog,'Keep 1 teacher');
  await expect(dialog.getByRole('alert')).toContainText('records changed');
  await click(dialog,'Cancel');
  await expect(page.getByRole('button',{name:/Remove .*@gsps/})).toHaveCount(2);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('all matching teachers and dates are listed without private reasons or an automatic merge',async({page})=>{
  const reports=[report('one',first,'a'),report('one',second,'b'),report('two',second,'c'),
    report('two',second,'d',[4]),report('other',first,'e')];
  await open(page,{tab:'Report',absenceCalendar:reports});
  const input=page.getByPlaceholder('Search and add teachers');
  for(const name of ['one','two']) {await input.fill(name);await input.press('Enter');}
  await page.getByLabel('End date',{exact:true}).fill(second);
  await page.locator('[data-period="2"]').click();
  await click(page,"I'm not available during the above selected periods");
  const list=page.getByRole('list',{name:'Conflicting reports'});
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('button',{name:'Review remaining teachers'})).toHaveCount(0);
  await expect(list).toContainText('two@gsps.edu.sg');
  await expect(list).not.toContainText(/Private|other@|P4/);
  await expect(page.getByRole('button',{name:'Merge into existing'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Submit absence'})).toHaveCount(0);
  const last=list.getByRole('listitem').last();
  await click(last,'View');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Private note c');
  await expect(dialog).toContainText('Relief required · Yes');
  await click(dialog,'Close');
  await click(last,'Edit existing');
  await expect(dialog.getByLabel(/School alias/)).toHaveValue('two');
  await expect(dialog.getByLabel('Absence date')).toHaveValue(second);
  await click(dialog,'Cancel');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('the school table and downloaded workbook distinguish a class from a group of the same name',async({page})=>{
  await open(page,{groups:true});
  await relief(page);
  await page.getByLabel('Roster view',{exact:true}).selectOption('published');
  for (const text of ['TG 4A','4A + TG 4A','4A'])
    await expect(page.locator('tbody').getByText(text,{exact:true}).first()).toBeVisible();
  const rows=(await workbook(page)).values.flat();
  for (const text of ['TG 4A','4A + TG 4A','4A']) expect(rows).toContain(text);
});

test('The manager can verify time only changes and missing earlier hours in the exported worksheets',async({page})=>{
  await open(page,{changedBell:true});
  await relief(page);
  const totals=page.locator('.roster-summary');
  await expect(totals).toContainText('2 unpublished');
  await expect(totals).toContainText('0 new or changed rows');
  await expect(totals).toContainText('2 periods with changed hours');
  const sheet=await workbook(page,'Export All');
  const [header,firstRow,secondRow,thirdRow]=sheet.values;
  const times=row=>['Last publication hours','Draft hours','Time change'].map(name=>row[header.indexOf(name)]);
  expect(times(firstRow)).toEqual(['08:00 to 08:30','08:00 to 08:45','Changed']);
  expect(times(secondRow)).toEqual(['08:30 to 09:00','08:45 to 09:00','Changed']);
  expect(times(thirdRow)).toEqual(['09:00 to 09:30','09:00 to 09:30','Unchanged']);
  await page.getByLabel('Roster view',{exact:true}).selectOption('published');
  const issued=await workbook(page);
  expect(issued.values[0]).not.toContain('Draft hours');
  expect(issued.values[1]).toContain('08:00 to 08:30');
  expect(JSON.stringify(issued.values)).not.toContain('08:45');
  await page.getByLabel('Relief date').fill(second);
  await page.getByLabel('Roster view',{exact:true}).selectOption('draft');
  await expect(page.getByText(/Earlier bell times were not recorded/)).toBeVisible();
  const hidden=await workbook(page);
  expect(times(hidden.values[1])).toEqual(['Not recorded','08:00 to 08:45','Unknown']);
});

test('A Power account outside duty cannot export manager hours even if stale evidence remains',async({page})=>{
  await open(page,{role:'power',changedBell:true});
  await relief(page);
  const {values}=await workbook(page);
  expect(JSON.stringify(values)).not.toMatch(/Draft hours|Last publication hours|Time change|08:45|08:30|Unpublished/);
});
