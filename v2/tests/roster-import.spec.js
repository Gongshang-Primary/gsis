import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { buildBaselines } from '../public/roster-import.js';

const require = createRequire(import.meta.url);
const JSZip = require('../../roster-update/public/jszip.min.js');
const date = '2099-01-05';
const staff = [
  {id:'id1', name:'One', employment:'Full time'},
  {id:'id2', name:'Two', employment:'CAJT'},
];
const days = ['Monday','Tuesday','Wednesday','Thursday','Friday'];
const html = Buffer.from('<table><tr><th></th>' + days.map(day => '<th colspan="2">' + day + '</th>').join('') +
  '</tr><tr><th>Teacher</th>' + '<td>0</td><td>1</td>'.repeat(5) +
  '</tr><tr><td rowspan="2">One</td><td>Art<br>4A<br>Hall</td>' + '<td></td>'.repeat(9) +
  '</tr><tr><td>Music<br>4A<br>Room</td>' + '<td></td>'.repeat(9) +
  '</tr><tr><td>Old Name</td><td>Math<br>5A<br>Lab<br>G1</td>' + '<td></td>'.repeat(9) + '</tr></table>');

// The original EduPage .xls is quoted printable HTML. Each lesson is one
// cell, with breaks even for empty fields. Odd and Even share a single table.
function teachersSummary(rows, alternate, time = '07:00–08:00') {
  const headings = alternate ? ['Odd','Even'].flatMap(week => days.map(day => week + ' - ' + day)) : days;
  const periods = Array.from({length:17}, (_,p) => '<td>' + p + '</td>').join('');
  const lesson = fields => [...fields,...(rows === 5 ? [time] : [])].join('<br>');
  const first = headings.map(day => '<td colspan="2">' +
    lesson([day.startsWith('Even') ? 'Science' : 'Music','4A','Hall','G1']) + '</td>' + '<td></td>'.repeat(15));
  const last = headings.map(() => '<td></td>'.repeat(16) + '<td>' + lesson(['Art','5A','','G2']) + '</td>');
  const content = '<table><tr><th></th>' + headings.map(day => '<th colspan="17">' + day + '</th>').join('') +
    '</tr><tr><th>Teacher</th>' + periods.repeat(headings.length) +
    '</tr><tr><td>One</td>' + first.join('') + '</tr><tr><td>Two</td>' + last.join('') + '</tr></table>';
  const body = content.replaceAll('=', '=3D').replaceAll('–', '=E2=80=93').replaceAll('Music', 'Mu=\r\nsic');
  return {name:'Teachers.xls',mimeType:'application/vnd.ms-excel',buffer:Buffer.from(
    'Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n' + body)};
}

async function workbook(rows) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="Odd Week" r:id="odd"/>' +
    '<sheet name="Even Week" r:id="even"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="odd" Target="odd.xml"/>' +
    '<Relationship Id="even" Target="even.xml"/></Relationships>');
  const cell = (ref, text) => '<c r="' + ref + '" t="inlineStr"><is><t>' + text + '</t></is></c>';
  for (const [week, lesson] of [['odd', 'Music'], ['even','Art']]) {
    const row = (n, values) => '<row>' + values.map((value, i) => cell('ABCDEF'[i] + n, value)).join('') + '</row>';
    const fields = [lesson,'4A','Hall','G1','7:00 am - 7:30 am'];
    const teacher = rows ? fields.slice(0,rows).map((field,i) => row(i+3,[i ? '' : 'One',field])).join('') :
      row(3,['One',lesson + '\n4A\nHall']);
    const merge = rows ? '<mergeCells><mergeCell ref="A3:A' + (2+rows) + '"/></mergeCells>' : '';
    zip.file('xl/' + week + '.xml', '<worksheet><sheetData>' +
      row(1,['Teacher', ...days]) + row(2,['Teacher',0,0,0,0,0]) +
      teacher + '</sheetData>' + merge + '</worksheet>');
  }
  return zip.generateAsync({type:'nodebuffer'});
}

async function baseline(page, publication = 'edition:7', holidays = {}) {
  const errors = [];
  const saves = [];
  const data = {days:{}};
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('store', command => {
    saves.push(command);
    if (command.reuseBaseline) return data;
    const batch = buildBaselines(command.importBaseline, staff, data);
    for (const day of batch) data.days[day.date] = day;
    return data;
  });
  // Intercept all traffic, including the dynamically loaded classic readers.
  await page.route('**/*', async route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test' || route.request().method() !== 'GET' || pathname.includes('/api/')) {
      errors.push('Unexpected request');
      return route.abort();
    }
    if (pathname === '/') return route.fulfill({
      contentType:'text/html; charset=utf-8',
      body:'<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css"><link rel="stylesheet" href="/roster-operations.css"><link rel="stylesheet" href="/suite-roster.css"><main></main>' +
        '<script type="module">import {mount} from "./suite-roster.js";' +
        'const ctx={revision:1,rosterHolidays:' + JSON.stringify(holidays) + ',user:{role:"admin",email:"admin@gsps.edu.sg"},data:{},quotaInputs:{revision:' + JSON.stringify(publication) + ',staff:' +
        JSON.stringify(staff) + '},status:msg=>{document.title=msg},save:async command=>{' +
        'ctx.data=await window.store(command);ctx.revision++}};' +
        'ctx.savedBaselines=async()=>({items:[{id:"pattern",name:"January",start:"2098-12-22",finish:"2098-12-29",' +
        'week:"odd",sources:[{date:"2098-12-22",week:"odd",count:8},{date:"2098-12-29",week:"even",count:5}]}]});' +
        'ctx.dailyReport=async({date})=>({date,revision:1,settings:{subject:"Cover",time:"08:00",version:"initial",recipients:[]},contacts:[]});' +
        'mount(document.querySelector("main"),ctx);</script>',
    });
    if (pathname === '/favicon.ico') return route.fulfill({status:204});
    const file = /^\/roster-asc-(?:jszip\.min|converter|roster-model)\.js$/.test(pathname)
      ? '../../roster-update/public/' + pathname.slice('/roster-asc-'.length) : '../public' + pathname;
    const body = await readFile(new URL(file, import.meta.url));
    return route.fulfill({body, contentType: pathname.endsWith('.js') ? 'text/javascript' :
      pathname.endsWith('.css') ? 'text/css' : 'image/svg+xml'});
  });
  await page.goto('https://roster.test/?date=' + date + '#baseline');
  const click = name => page.getByRole('button', {name, exact:true}).click();
  await click('Baseline upload');
  const dialog = page.getByRole('dialog', {name:'Import aSc timetable'});
  return {dialog, click, saves, errors, file:dialog.getByLabel('Teachers Summary')};
}

test('The aSc guide shows the school export settings and the legacy four row option before upload', async ({page}) => {
  const {dialog,saves,errors} = await baseline(page);
  const guide = dialog.locator('details.asc-guide');
  await guide.getByText('How to export from aSc / EduPage').click();
  await expect(guide.locator('ol ol > li')).toHaveText(['Subject','Class','Classroom','Group','Time']);
  await expect(guide).toContainText(/gsps\.edupage\.org.*Timetable online.*Export.*XLS.*Summary timetable of teachers.*Change.*Background Color.*dash.*\.xls/s);
  await expect(guide.locator('p')).toContainText(/four row.*omit Time.*period numbers/);
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

for (const rows of [4,5]) {
  for (const week of ['single','odd','even']) {
    test('Native aSc .xls imports ' + rows + ' rows for the ' + week + ' week', async ({page}) => {
      const {dialog,click,saves,errors,file} = await baseline(page);
      await file.setInputFiles(teachersSummary(rows,week !== 'single'));
      await expect(dialog.getByRole('status').filter({hasText:'P0 to P16'})).toContainText(
        rows === 5 ? '5 rows with Time' : '4 rows');
      const which = dialog.getByLabel('Timetable week');
      if (week !== 'single') {
        await expect(which).toHaveValue('');
        await which.selectOption(week);
      }
      await expect(which).toHaveValue(week);
      await click('Match identical names');
      await click('Preview lessons');
      const subject = week === 'even' ? 'Science' : 'Music';
      await expect(dialog.getByRole('cell',{name:subject,exact:true})).toBeVisible();
      await expect(dialog.getByRole('cell',{name:'5A · G2'})).toBeVisible();
      expect(saves).toEqual([]);
      await expect(dialog.getByRole('checkbox')).toHaveCount(1); // The selected weekday only.
    await expect(dialog.getByText(/can cancel confirmed venue bookings/)).toBeVisible();
      await click('Save timetable');
      await expect(dialog).toHaveCount(0);
      expect(saves).toHaveLength(1);
      const command = saves[0].importBaseline;
      expect(command).toMatchObject({date,week,staffIds:['id1','id2']});
      expect(command.lessons).toEqual([
        {id:expect.any(String),subject,className:'4A · G1',venue:'Hall',periods:'0-1',teachers:['id1']},
        {id:expect.any(String),subject:'Art',className:'5A · G2',venue:'',periods:'16',teachers:['id2']},
      ]);
      expect(errors).toEqual([]);
    });
  }

  test('Excel accepts a ' + rows + ' row teacher block with a merged name on both week sheets', async ({page}) => {
    const {dialog,click,saves,errors,file} = await baseline(page);
    await file.setInputFiles({name:'Teachers.xlsx',mimeType:'application/octet-stream',buffer:await workbook(rows)});
    await dialog.getByLabel('Timetable week').selectOption('even');
    await click('Match identical names');
    await click('Preview lessons');
    await click('Save timetable');
    await expect(dialog).toHaveCount(0);
    expect(saves).toHaveLength(1);
    expect(saves[0].importBaseline.lessons).toEqual([
      {id:expect.any(String),subject:'Art',className:'4A · G1',venue:'Hall',periods:'0',teachers:['id1']},
    ]);
    expect(errors).toEqual([]);
  });
}

test('An unexpected fifth field blocks import and clears the previous preview', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  await file.setInputFiles(teachersSummary(4,false));
  await click('Match identical names');
  await click('Preview lessons');
  await file.setInputFiles(teachersSummary(5,false,'Extra group'));
  await expect(dialog.getByRole('alert')).toContainText(/ambiguous lesson rows/i);
  await expect(dialog.getByRole('columnheader',{name:'Deploy teacher',exact:true})).toHaveCount(0);
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('Choose a Teachers Summary file');
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('aSc direct Save requires resolved clashes and explicit teacher links', async ({page}) => {
  const {dialog, click, saves, errors, file} = await baseline(page);
  await file.setInputFiles({name:'summary.xls', mimeType:'application/vnd.ms-excel', buffer:html});
  await expect(dialog.getByText('1 choice left')).toBeVisible();
  await click('Save timetable');
  expect(saves).toEqual([]);
  await dialog.getByRole('radio',{name:/Music/}).check();
  await click('Match identical names');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toHaveText(/Link every source teacher/);
  await dialog.getByLabel('Link Old Name').click();
  await page.getByRole('combobox', {name:'Search staff'}).fill('wo');
  await page.locator('[data-staff-search]').getByRole('option', {name:'Two'}).click();
  await expect(dialog.getByLabel('Link Old Name')).toHaveValue('id2');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].deployRevision).toBe('edition:7');
  expect(saves[0].importBaseline.lessons.map(row => [row.subject,row.className,row.teachers[0]])).toEqual([
    ['Music','4A','id1'], ['Math','5A · G1','id2'],
  ]);
  expect(JSON.stringify(saves)).not.toContain('Old Name');
  await click('Baseline upload');
  await expect(dialog.getByRole('alert')).toHaveText(/unused date/);
  expect(errors).toEqual([]);
});

test('aSc Excel odd/even import invalidates the preview if the week changes', async ({page}) => {
  const {dialog, click, saves, errors, file} = await baseline(page);
  await file.setInputFiles({name:'summary.xlsx', mimeType:'application/octet-stream', buffer:await workbook()});
  await click('Match identical names');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toHaveText(/Choose the timetable week/);
  const week = dialog.getByLabel('Timetable week');
  await week.selectOption('odd');
  await click('Preview lessons');
  await expect(dialog.locator('details').getByRole('cell',{name:'Music',exact:true})).toBeVisible();
  await week.selectOption('even');
  await expect(dialog.getByText('Music', {exact:true})).toHaveCount(0);
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].importBaseline.week).toBe('even');
  expect(saves[0].importBaseline.lessons[0].subject).toBe('Art');
  expect(errors).toEqual([]);
});

test('aSc range can skip a used start and a whole week. Save validates the current selection', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  const book = {name:'summary.xlsx',mimeType:'application/octet-stream',buffer:await workbook()};
  const load = async () => {
    await file.setInputFiles(book);
    await click('Match identical names');
    await dialog.getByLabel('Timetable week').selectOption('odd');
  };
  await load();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  await click('Baseline upload');
  await load();
  await dialog.getByLabel('Valid till').fill('2099-01-12');
  const included = dialog.getByRole('group',{name:'Weekdays to import'}).getByRole('checkbox');
  await expect(included).toHaveCount(6);
  for (const box of await included.all()) await expect(box).toBeChecked();
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toHaveText(/unused date/);
  const skipped = ['05','06','07','08','09'].map(n=>'2099-01-'+n);
  for (const d of skipped) await dialog.getByRole('checkbox',{name:new RegExp('Include .*'+d)}).uncheck();
  await click('Preview lessons');
  await expect(dialog.locator('details').getByRole('cell',{name:'Art',exact:true})).toBeVisible();
  await expect(dialog.getByText('Skipped · '+skipped.join(', '))).toBeVisible();
  await included.last().uncheck();
  await expect(dialog.getByText('Art',{exact:true})).toHaveCount(0);
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toHaveText(/at least one weekday/);
  await included.last().check();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(2);
  const command = saves[1].importBaseline;
  expect(command.skipped).toEqual(skipped);
  expect(command.date).toBe(date);
  expect(command.week).toBe('odd');
  expect(command.days.map(d=>[d.date,d.week,d.lessons[0].subject])).toEqual([['2099-01-12','even','Art']]);
  expect(errors).toEqual([]);
});

test('Reuse suggests matching weekday and week, and requires review after a date change',async ({page})=>{
  const {dialog,click,saves,errors}=await baseline(page);
  await dialog.getByRole('button',{name:/Close|Cancel/}).click();
  await click('Reuse saved timetable');
  const review=page.getByRole('dialog',{name:'Reuse saved timetable'});
  await expect(review.getByLabel('First week')).toHaveValue('odd');
  await expect(review.getByLabel(/Mon 2099-01-05/)).toHaveValue('2098-12-22');
  await review.getByRole('checkbox').check();
  await review.getByLabel('Through date').fill('2099-01-12');
  await review.getByLabel('Through date').blur();
  await expect(review.getByRole('checkbox')).not.toBeChecked();
  await expect(review.getByLabel(/Tue 2099-01-06/)).toBeDisabled();
  await expect(review.getByLabel(/Mon 2099-01-12/)).toHaveValue('2098-12-29');
  await review.getByLabel(/Mon 2099-01-05/).selectOption('');
  await review.getByLabel('Through date').fill('2099-01-13');
  await review.getByLabel('Through date').blur();
  await expect(review.getByLabel(/Mon 2099-01-05/)).toHaveValue('');
  await review.getByLabel('Through date').fill('2099-01-12');
  await review.getByLabel('Through date').blur();
  await review.getByLabel(/Mon 2099-01-05/).selectOption('2098-12-22');
  await click('Add timetable days');
  await expect(review.getByRole('alert')).toContainText('Review');
  expect(saves).toEqual([]);
  await review.getByRole('checkbox').check();
  await click('Add timetable days');
  await expect(review).toHaveCount(0);
  expect(saves).toEqual([{deployRevision:'edition:7',reuseBaseline:{requestId:expect.any(String),id:'pattern',week:'odd',date,through:'2099-01-12',
    links:[{date,source:'2098-12-22'},{date:'2099-01-12',source:'2098-12-29'}]}}]);
  expect(errors).toEqual([]);
});

test('Roster navigation and date changes preserve an unsaved Daily Updates form when discard is declined',async ({page})=>{
  const {dialog,click,saves,errors}=await baseline(page);
  await dialog.getByRole('button',{name:/Close|Cancel/}).click();
  await page.evaluate(()=>{ location.hash='dailyUpdates'; });
  await click('Recipients and report settings');
  const field=page.getByLabel('Email subject');
  await field.fill('Edited locally');
  page.once('dialog',d=>d.dismiss());
  await page.getByLabel('Roster date',{exact:true}).fill('2099-01-12');
  await page.getByLabel('Roster date',{exact:true}).blur();
  await expect(page.getByLabel('Roster date',{exact:true})).toHaveValue(date);
  page.once('dialog',d=>d.dismiss());
  await click('Home');
  await expect(field).toHaveValue('Edited locally');
  page.once('dialog',d=>d.accept());
  await click('Home');
  await expect(field).toHaveCount(0);
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('Editable validity includes holidays, skips weekends and checks exact names without a separate click',async ({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const start=dialog.getByLabel('Valid from'), finish=dialog.getByLabel('Valid till');
  const week=dialog.getByLabel('Timetable week');
  const group=dialog.getByRole('group',{name:'Weekdays to import'});
  await start.fill('2026-12-31');
  await expect(finish).toHaveValue('2026-12-31');
  await finish.fill('2027-01-01');
  await file.setInputFiles(teachersSummary(5,true));
  await week.selectOption('even');
  await expect(group.getByRole('checkbox')).toHaveCount(2);
  await expect(group.getByRole('checkbox').last()).toBeChecked();
  await expect(dialog.getByText(/2 of 2 linked/)).toBeVisible();
  await click('Clear all');
  await click('Preview lessons');
  await expect(group.getByRole('checkbox').first()).toBeFocused();
  await expect(dialog.getByRole('alert')).toContainText('Choose at least one weekday');
  await click('Select all');
  await click('Preview lessons');
  await finish.fill('2027-01-03');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('Monday to Friday');
  expect(saves).toEqual([]);
  await finish.fill('2027-01-04');
  await expect(dialog.getByRole('columnheader',{name:'Deploy teacher',exact:true})).toHaveCount(0);
  await expect(group.getByRole('checkbox')).toHaveCount(3);
  await expect(group).toContainText('4 Jan 2027 · odd');
  await group.getByRole('checkbox').first().uncheck();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].importBaseline.days.map(d=>[d.date,d.week])).toEqual([['2027-01-01','even'],['2027-01-04','odd']]);
  await expect(page.getByLabel('Roster date',{exact:true})).toHaveValue('2027-01-01');
  expect(errors).toEqual([]);
});

test('A full term fits a phone and saves all sixty selected weekdays',async ({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  await dialog.getByLabel('Valid from').fill('2027-01-04');
  await dialog.getByLabel('Valid till').fill('2027-03-26');
  await file.setInputFiles(teachersSummary(5,true));
  await dialog.getByLabel('Timetable week').selectOption('odd');
  await expect(dialog.getByRole('group',{name:'Weekdays to import'}).getByRole('checkbox')).toHaveCount(60);
  for(const width of [1200,360,320]){
    await page.setViewportSize({width,height:800});
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.days).toHaveLength(60);
  expect(saves[0].importBaseline.days.at(-1)).toMatchObject({date:'2027-03-26',week:'even'});
  expect(errors).toEqual([]);
});


test('Missing publication blocks import and reuse even with a cached staff list', async ({page}) => {
  const {dialog,click,saves,errors} = await baseline(page,null);
  await expect(dialog.getByRole('alert')).toContainText('Publish a Deploy plan');
  await expect(dialog.getByRole('button',{name:'Save timetable'})).toHaveCount(0);
  await click('Close');
  await click('Reuse saved timetable');
  const review=page.getByRole('dialog',{name:'Reuse saved timetable'});
  await expect(review.getByRole('alert')).toContainText('Publish a Deploy plan');
  await expect(review.getByRole('button',{name:'Add timetable days'})).toHaveCount(0);
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('Revisiting a clash retains manual staff choices and invalidates the old lesson review', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  const upload={name:'summary.xls',mimeType:'application/vnd.ms-excel',buffer:html};
  await file.setInputFiles(upload);
  const clash=dialog.getByRole('radio');
  await clash.nth(1).check();
  const link=dialog.getByLabel('Link Old Name');
  await link.focus();
  await link.selectOption('id2');
  await click('Preview lessons');
  await clash.nth(0).check();
  await expect(dialog.getByRole('cell',{name:'Music',exact:true})).toHaveCount(0);
  await expect(link).toHaveValue('id2');
  await expect(dialog.getByText('Names differ. Check this link.')).toBeVisible();
  await click('Preview lessons');
  await expect(dialog.getByRole('cell',{name:'Art',exact:true})).toBeVisible();
  await expect(dialog.getByRole('checkbox',{name:/I checked/})).toHaveCount(0);
  await file.setInputFiles(upload);
  await expect(dialog.getByText('1 choice left')).toBeVisible();
  await clash.nth(1).check();
  await expect(link).toHaveValue('');
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('Date changes keep reviewed lesson corrections isolated by upload, day and week',async ({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const source=teachersSummary(4,true);
  const tooLong='T'.repeat(130);
  source.buffer=Buffer.from(source.buffer.toString().replaceAll('4A',tooLong));
  const week=dialog.getByLabel('Timetable week');
  const finish=dialog.getByLabel('Valid till');
  const correction=dialog.getByLabel('2099-01-05 One P0-1 className');
  await file.setInputFiles(source);
  await week.selectOption('odd');
  await correction.fill('4A');
  await click('Preview lessons');
  await finish.fill('2099-01-06');
  await expect(dialog.getByRole('columnheader',{name:'Deploy teacher',exact:true})).toHaveCount(0);
  await expect(correction).toHaveValue('4A');
  await expect(dialog.getByLabel('2099-01-06 One P0-1 className')).toHaveValue(tooLong+' · G1');
  await finish.fill('2099-01-05');
  await week.selectOption('even');
  await expect(correction).toHaveValue(tooLong+' · G1');
  await correction.fill('4B');
  await week.selectOption('odd');
  await expect(correction).toHaveValue('4A');
  await click('Preview lessons');
  await expect(dialog.locator('details').getByRole('cell',{name:'4A',exact:true})).toBeVisible();
  await expect(dialog.locator('.roster-weekly').getByText('4A',{exact:true})).toHaveCount(2);
  await file.setInputFiles({...source,name:'updated.xls'});
  await week.selectOption('odd');
  await expect(correction).toHaveValue(tooLong+' · G1');
  await correction.fill('4C');
  await finish.fill('2099-01-06');
  const next = dialog.getByLabel('2099-01-06 One P0-1 className');
  await next.fill('4A');
  await click('Preview lessons');
  await expect(dialog.locator('details').getByRole('cell',{name:'4C',exact:true})).toBeVisible();
  await expect(dialog.locator('.roster-weekly').getByText('4C',{exact:true})).toHaveCount(2);
  await next.fill('4D');
  await expect(dialog.getByText('4C',{exact:true})).toHaveCount(0);
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.days.map(day=>day.lessons[0].className)).toEqual(['4C','4D']);
  expect(saves[0].importBaseline.formClasses.map(row=>row.name)).toEqual(['4C','4D','5A']);
  expect(errors).toEqual([]);
});

test('A correction follows its original lesson when resolving another clash in the same slot',async ({page})=>{
  const {dialog,errors,file,saves}=await baseline(page);
  const longClass='X'.repeat(125);
  await file.setInputFiles({name:'clash.xls',mimeType:'application/vnd.ms-excel',
    buffer:Buffer.from(html.toString().replaceAll('4A',longClass))});
  const clash=dialog.getByRole('radio');
  const correction=dialog.getByLabel('2099-01-05 One P0 className');
  await clash.nth(1).check();
  await correction.fill('4A');
  await clash.nth(0).check();
  await expect(correction).toHaveValue(longClass);
  await clash.nth(1).check();
  await expect(correction).toHaveValue('4A');
  expect(errors).toEqual([]);
  expect(saves).toEqual([]);
});

test('Monday to Sunday rows retain individual holiday opt ins and week overrides through save',async ({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page,'edition:7',{
    '2027-01-01':'Public holiday','2027-01-05':'School holiday',
  });
  await dialog.getByLabel('Valid from').fill('2027-01-01');
  await dialog.getByLabel('Valid till').fill('2027-01-12');
  await file.setInputFiles(teachersSummary(5,true));
  const table=dialog.getByRole('table',{name:'Timetable dates'});
  await expect(table.getByRole('columnheader')).toHaveText(['Week',...days,'Saturday','Sunday']);
  await dialog.getByLabel('Timetable week').selectOption('odd');
  const friday=table.getByRole('checkbox',{name:/Friday 2027-01-01.*Public holiday.*Active/});
  const tuesday=table.getByRole('checkbox',{name:/Tuesday 2027-01-05.*School holiday.*Active/});
  await expect(friday).not.toBeChecked();
  await expect(tuesday).not.toBeChecked();
  await expect(table.getByRole('row').nth(1).locator('td').nth(4).getByRole('checkbox')).toHaveCount(1);
  await expect(table.getByRole('checkbox')).toHaveCount(8);
  await click('Select all');
  await expect(friday).not.toBeChecked();
  await friday.check();
  await click('Preview lessons');
  const second=table.getByLabel('Week beginning 2027-01-04');
  await expect(second).toHaveValue('even');
  await second.selectOption('odd');
  await expect(dialog.getByRole('columnheader',{name:'Deploy teacher',exact:true})).toHaveCount(0);
  await expect(friday).toBeChecked();
  await expect(tuesday).not.toBeChecked();
  await expect(table.getByLabel('Week beginning 2027-01-11')).toHaveValue('odd');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.weekParity).toEqual({'2027-01-04':'odd'});
  expect(saves[0].importBaseline.skipped).toEqual(['2027-01-05']);
  expect(saves[0].importBaseline.days.map(d=>d.week)).toEqual(Array(7).fill('odd'));
  expect(errors).toEqual([]);
});

test('Explicit week choices stay with their Mondays when the first row changes',async ({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const from=dialog.getByLabel('Valid from');
  await from.fill('2027-01-04');
  await dialog.getByLabel('Valid till').fill('2027-01-22');
  await file.setInputFiles(teachersSummary(5,true));
  const first=dialog.getByLabel('Timetable week');
  const third=dialog.getByLabel('Week beginning 2027-01-18');
  await first.selectOption('odd');
  await third.selectOption('even');
  await from.fill('2027-01-11');
  await expect(first).toHaveValue('even');
  await from.fill('2027-01-19');
  await expect(first).toHaveValue('even');
  await from.fill('2027-01-04');
  await expect(first).toHaveValue('odd');
  await expect(third).toHaveValue('even');
  await from.fill('2027-01-18');
  await click('Preview lessons');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.days.map(d=>d.week)).toEqual(Array(5).fill('even'));
  expect(errors).toEqual([]);
});

for (const preview of [false, true]) {
  test('Blank lesson labels preserve occupied periods ' + (preview ? 'with optional preview' : 'on direct Save'), async ({page}) => {
    const {dialog,click,saves,errors,file} = await baseline(page);
    const source = teachersSummary(5,false);
    source.buffer = Buffer.from(source.buffer.toString()
      .replace('Mu=\r\nsic<br>4A<br>Hall<br>G1', '<br><br>Hall<br>')
      .replace('Art<br>5A<br><br>G2', 'Art<br><br><br>'));
    await file.setInputFiles(source);
    await expect(dialog.getByText(/2 of 2 linked/)).toBeVisible();
    if (preview) {
      await click('Preview lessons');
      const previewTable = dialog.getByRole('table').filter({
        has:page.getByRole('columnheader',{name:'Deploy teacher',exact:true}),
      });
      await expect(previewTable.getByRole('cell',{name:'Hall',exact:true})).toBeVisible();
      await expect(previewTable.getByRole('cell',{name:'Art',exact:true})).toBeVisible();
      await expect(dialog.getByRole('checkbox')).toHaveCount(1); // The selected weekday only.
      expect(saves).toEqual([]);
    }
    await click('Save timetable');
    await expect(dialog).toHaveCount(0);
    expect(saves).toHaveLength(1);
    expect(saves[0].importBaseline.lessons).toEqual([
      {id:expect.any(String),subject:'',className:'',venue:'Hall',periods:'0-1',teachers:['id1']},
      {id:expect.any(String),subject:'Art',className:'',venue:'',periods:'16',teachers:['id2']},
    ]);
    expect(errors).toEqual([]);
  });
}

test('Save uses current teacher links even if an earlier preview was valid', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  await file.setInputFiles(teachersSummary(4,false));
  await click('Preview lessons');
  await expect(dialog.getByRole('cell',{name:'Music',exact:true})).toBeVisible();
  const links = dialog.locator('details').filter({hasText:'Link teachers ·'});
  if (!await links.evaluate(node => node.open)) await links.locator('summary').click();
  const one = dialog.getByLabel('Link One',{exact:true});
  const two = dialog.getByLabel('Link Two',{exact:true});
  await one.focus();
  await one.selectOption('');
  await expect(dialog.getByRole('cell',{name:'Music',exact:true})).toHaveCount(0);
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toHaveText(/Link every source teacher/);
  expect(saves).toEqual([]);
  await two.focus();
  await two.selectOption('id1');
  await one.selectOption('id2');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].importBaseline.staffIds).toEqual(['id2','id1']);
  expect(saves[0].importBaseline.lessons.map(row=>row.teachers)).toEqual([['id2'],['id1']]);
  expect(errors).toEqual([]);
});

test('Clash cards show slot times, support one click and keyboard selection, and stack on phones', async ({page})=>{
  const {dialog,errors,file}=await baseline(page);
  await file.setInputFiles({name:'clash.xls',mimeType:'application/vnd.ms-excel',buffer:html});
  const slot=dialog.getByRole('group',{name:'One · Single week · Monday · P0 (07:00 to 07:30)'});
  await expect(slot).toBeVisible();
  await expect(dialog.getByText(/only to this import.*EduPage/)).toBeVisible();
  const cards=slot.locator('label');
  const radios=slot.getByRole('radio');
  await expect(radios).toHaveCount(2);
  await expect(slot.getByRole('radio',{checked:true})).toHaveCount(0);
  const positions=()=>cards.evaluateAll(items=>items.map(el=>el.getBoundingClientRect().top));
  const [left,right]=await positions();
  expect(left).toBe(right);
  await cards.first().getByText('Hall').click();
  await expect(radios.first()).toBeChecked();
  await expect(cards.first()).toHaveCSS('border-top-color','rgb(7, 90, 170)');
  await expect(dialog.getByText('All clashes resolved.')).toBeVisible();
  await radios.first().press('ArrowRight');
  await expect(radios.last()).toBeChecked();
  await expect(radios.first()).not.toBeChecked();
  await page.setViewportSize({width:320,height:700});
  const [top,bottom]=await positions();
  expect(bottom).toBeGreaterThan(top);
  expect(await slot.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('Recess distinguishes None from an unknown time and saves only a verified classroom', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  await file.setInputFiles(teachersSummary(5,true));
  await dialog.getByLabel('Timetable week').selectOption('odd');
  await click('Match identical names');
  await dialog.getByText('Form classes and recess',{exact:true}).click();
  const first=dialog.getByLabel('Primary 4 recess',{exact:true});
  const last=dialog.getByLabel('Primary 4 through',{exact:true});
  await expect(first).toHaveValue('');
  await expect(last).toBeDisabled();
  await first.selectOption('0');
  await last.selectOption('1');
  await dialog.getByLabel('Primary 5 recess',{exact:true}).selectOption('none');
  await expect(dialog.getByLabel('Classroom for 4A')).toHaveValue('');
  await dialog.getByLabel('Classroom for 4A').fill('Apple');
  await click('Preview lessons');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline).toMatchObject({baselineRecess:{4:[0,1],5:[]},
    formClasses:[{name:'4A',level:4,venue:'Apple'},{name:'5A',level:5}]});
  expect(saves[0].importBaseline.formClasses[1]).not.toHaveProperty('venue');
  expect(saves[0].importBaseline.baselineRecess).not.toHaveProperty('6');
  expect(errors).toEqual([]);
});

test('A replacement file clears previously reviewed rooms and timing', async ({page}) => {
  const {dialog,file,saves,errors} = await baseline(page);
  await file.setInputFiles(teachersSummary(5,true));
  const title=dialog.getByText('Form classes and recess',{exact:true});
  await title.click();
  await dialog.getByLabel('Primary 4 recess',{exact:true}).selectOption('6');
  await dialog.getByLabel('Classroom for 4A').fill('Apple');
  await file.setInputFiles(teachersSummary(4,false));
  await expect(dialog.getByLabel('Timetable week')).toHaveValue('single');
  await title.click();
  await expect(dialog.getByLabel('Primary 4 recess',{exact:true})).toHaveValue('');
  await expect(dialog.getByLabel('Classroom for 4A')).toHaveValue('');
  expect([saves,errors]).toEqual([[],[]]);
});

test('Class and TG identity survive a real file after an explicit delimiter review',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const source=teachersSummary(4,false);
  source.buffer=Buffer.from(source.buffer.toString().replaceAll('5A<br><br>G2','5A<br><br>5A')
    .replaceAll('4A<br>Hall<br>G1','4A =C2=B7 North<br>Hall<br>G1'));
  await file.setInputFiles(source);
  await click('Match identical names');
  await expect(dialog.getByText(/Partial timetable/)).toContainText('1 of 5');
  await expect(dialog.getByText(/contains a middle dot/)).toBeVisible();
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('Review the Class / TG label');
  expect(saves).toHaveLength(0);
  await dialog.getByLabel(date+' One P0-1 className').fill('4A North · G1');
  await click('Preview lessons');
  await expect(dialog.getByRole('cell',{name:'5A · 5A',exact:true})).toBeVisible();
  await click('Save timetable');
  expect(saves[0].importBaseline.maxPeriod).toBe(16);
  expect(saves[0].importBaseline.lessons.map(l=>l.className)).toEqual(['4A North · G1','5A · 5A']);
  expect(errors).toEqual([]);
});

test('A real summary retains the blank final period and never invents late bell times',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const summary=count=>{
    const labels=Array.from({length:count},(_,p)=>'<td>'+p+'</td>').join('');
    const content='<table><tr><th></th>'+days.map(name=>'<th colspan="'+count+'">'+name+'</th>').join('')+
      '</tr><tr><th>Teacher</th>'+labels.repeat(5)+'</tr><tr><td>One</td>'+
      ('<td>Music<br>4A<br>Hall<br>Blue</td>'+'<td></td>'.repeat(count-1)).repeat(5)+'</tr></table>';
    return {name:'summary.xls',mimeType:'application/vnd.ms-excel',buffer:Buffer.from(content)};
  };
  await file.setInputFiles(summary(35));
  await expect(dialog.getByRole('alert')).toContainText('past midnight');
  expect(saves).toHaveLength(0);
  await file.setInputFiles(summary(18));
  await click('Match identical names');
  await click('Preview lessons');
  const grid=dialog.locator('.roster-weekly table');
  await expect(grid.locator('thead tr').last().locator('th').last()).toHaveText('P17');
  await expect(grid.locator('thead tr').first().locator('th').last()).toHaveText('Time not recorded');
  await expect(grid.locator('tbody tr').first().locator('td').last()).toHaveText('');
  await click('Save timetable');
  expect(saves[0].importBaseline.maxPeriod).toBe(17);
  expect(saves[0].importBaseline.lessons).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('Opt in keeps every parity, custom duration, room and recess while saving one working date',async({page})=>{
  await page.setViewportSize({width:360,height:750});
  const {dialog,click,saves,errors,file}=await baseline(page);
  await page.addStyleTag({url:'/roster-timetable.css'});
  await file.setInputFiles(teachersSummary(5,true));
  const mode=dialog.getByLabel('Source timetable',{exact:true});
  await expect(mode).toHaveValue('dates');
  await dialog.getByLabel('Timetable week').selectOption('odd');
  await click('Match identical names');
  await mode.selectOption('complete');
  await dialog.getByLabel('Minutes per source period').fill('20');
  await dialog.getByLabel('Source P0 starts').fill('07:12');
  await dialog.getByLabel('Source day ends').fill('12:30');
  await expect(dialog.getByText(/Final period ends/)).toContainText('12:52');
  await dialog.getByText('Form classes and recess',{exact:true}).click();
  await dialog.getByLabel('Primary 4 recess',{exact:true}).selectOption('5');
  await dialog.getByLabel('Classroom for 4A').fill('Apple');
  await expect(dialog.getByLabel('Primary 4 recess',{exact:true}).locator('option:checked')).toHaveText('P5 · 08:52');
  await click('Preview complete source');
  const preview=page.getByRole('dialog',{name:'Preview complete source'});
  await expect(preview.locator('.roster-weekly')).toHaveCount(2);
  await expect(preview.locator('.roster-weekly').first()).toContainText('Music');
  await expect(preview.locator('.roster-weekly').last()).toContainText('Science');
  await expect(preview.getByRole('button',{name:/Export/})).toHaveCount(0);
  expect(await preview.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBeTruthy();
  await preview.getByRole('button',{name:'Close'}).click();
  await click('Preview lessons');
  await expect(dialog.locator('.roster-weekly')).toContainText('Music');
  await expect(dialog.locator('.roster-weekly')).not.toContainText('Science');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  const original=saves[0].importBaseline;
  expect(original).toMatchObject({date,week:'odd',maxPeriod:16,staffIds:['id1','id2'],
    baselineRecess:{4:[5]},formClasses:expect.arrayContaining([expect.objectContaining({name:'4A',venue:'Apple'})])});
  expect(original.sourcePattern.timing).toEqual({periodMinutes:20,startMinutes:432,endOfDayMinutes:750});
  expect(original.sourcePattern.slots).toHaveLength(10);
  expect(original.sourcePattern.slots.at(-1).runs[0]).toEqual([0,0,1,'Science','4A','Hall','G1']);
  expect(JSON.stringify(original.lessons)).not.toContain('Science');
  expect(errors).toEqual([]);
});

test('Choosing a new file resets the private archive, its timing and holiday choices',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page,'edition:7',{[date]:'School holiday'});
  await dialog.getByLabel('Valid till').fill('2099-01-06');
  const days=dialog.getByRole('table',{name:'Timetable dates'}).getByRole('checkbox');
  await file.setInputFiles(teachersSummary(5,true));
  await dialog.getByLabel('Timetable week').selectOption('even');
  await days.first().check();
  await days.last().uncheck();
  const mode=dialog.getByLabel('Source timetable',{exact:true});
  await mode.selectOption('complete');
  const minutes=dialog.getByLabel('Minutes per source period');
  await minutes.fill('20');
  await file.setInputFiles(teachersSummary(4,false));
  await expect(mode).toHaveValue('dates');
  await expect(minutes).toBeHidden();
  await expect(days.first()).not.toBeChecked();
  await expect(days.last()).toBeChecked();
  await expect(dialog.getByLabel('Timetable week')).toHaveValue('single');
  await mode.selectOption('complete');
  await expect(minutes).toHaveValue('30');
  await mode.selectOption('dates');
  await click('Match identical names');
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.sourcePattern).toBeUndefined();
  expect(saves[0].importBaseline.skipped).toEqual([date]);
  expect(errors).toEqual([]);
});

test('A forty period source requires a valid duration and keeps late periods out of operations',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const labels=Array.from({length:40},(_,p)=>'<td>'+p+'</td>').join('');
  const content='<table><tr><th></th>'+days.map(day=>'<th colspan="40">'+day+'</th>').join('')+
    '</tr><tr><th>Teacher</th>'+labels.repeat(5)+'</tr><tr><td>One</td>'+
    '<td>Music<br>4A<br>Hall<br>Blue</td>'+'<td></td>'.repeat(198)+'<td>Choir<br>4B<br>Stage<br>Red</td></tr></table>';
  await file.setInputFiles({name:'long.xls',mimeType:'application/vnd.ms-excel',buffer:Buffer.from(content)});
  await expect(dialog.getByRole('alert')).toContainText('past midnight');
  const mode=dialog.getByLabel('Source timetable',{exact:true});
  await mode.selectOption('complete');
  const minutes=dialog.getByLabel('Minutes per source period');
  await minutes.fill('20');
  await click('Match identical names');
  await click('Preview complete source');
  const preview=page.getByRole('dialog',{name:'Preview complete source'});
  await expect(preview.locator('tbody tr').last().locator('td').last()).toContainText('Choir');
  await expect(preview.locator('thead tr').first().locator('th').last()).toContainText('20:00');
  await preview.getByRole('button',{name:'Close'}).click();
  await mode.selectOption('dates');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('past midnight');
  await mode.selectOption('complete');
  await dialog.getByLabel('Valid from').fill('2099-01-09');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('P0 to P16');
  expect(saves).toHaveLength(0);
  await dialog.getByLabel('Valid from').fill(date);
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.sourcePattern.maxPeriod).toBe(39);
  expect(saves[0].importBaseline.lessons).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('Original labels require a separate review and stay independent of operational corrections',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  const source=teachersSummary(4,false);
  source.buffer=Buffer.from(source.buffer.toString().replaceAll('4A<br>Hall<br>G1','4A =C2=B7 North<br>Hall<br>G1'));
  await file.setInputFiles(source);
  await click('Match identical names');
  await dialog.getByLabel('Source timetable',{exact:true}).selectOption('complete');
  await dialog.getByLabel(date+' One P0-1 className').fill('4A North · G1');
  await click('Save timetable');
  await expect(dialog.getByRole('alert')).toContainText('Review the original source labels');
  expect(saves).toHaveLength(0);
  await expect(dialog.locator('.source-review-row')).toHaveCount(5);
  const review=dialog.getByLabel('I reviewed the original source labels');
  await review.check();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.lessons[0].className).toBe('4A North · G1');
  expect(saves[0].importBaseline.sourcePattern.reviewedLabels).toBe(true);
  expect(saves[0].importBaseline.sourcePattern.slots[0].runs[0][4]).toBe('4A · North');
  expect(errors).toEqual([]);
});

test('Source timings follow clashes and preserve manual teacher links through review',async({page})=>{
  const {dialog,click,saves,errors,file}=await baseline(page);
  await file.setInputFiles({name:'clash.xls',mimeType:'application/vnd.ms-excel',buffer:html});
  const clashes=dialog.getByRole('radio');
  await clashes.nth(1).check();
  const link=dialog.getByLabel('Link Old Name');
  await link.focus();
  await link.selectOption('id2');
  await dialog.getByLabel('Source timetable',{exact:true}).selectOption('complete');
  await dialog.getByLabel('Minutes per source period').fill('15');
  await expect(dialog.locator('.asc-clash legend')).toContainText('07:00 to 07:15');
  await clashes.first().check();
  await expect(link).toHaveValue('id2');
  await expect(dialog.getByLabel('Primary 4 recess',{exact:true}).locator('option[value="2"]')).toBeDisabled();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves[0].importBaseline.sourcePattern.slots[0].runs[0][3]).toBe('Art');
  expect(JSON.stringify(saves[0])).not.toMatch(/Old Name|Music/);
  expect(errors).toEqual([]);
});
