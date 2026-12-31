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

async function workbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="urn:rel"><sheets><sheet name="Odd Week" r:id="odd"/>' +
    '<sheet name="Even Week" r:id="even"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="odd" Target="odd.xml"/>' +
    '<Relationship Id="even" Target="even.xml"/></Relationships>');
  const cell = (ref, text) => '<c r="' + ref + '" t="inlineStr"><is><t>' + text + '</t></is></c>';
  for (const [week, lesson] of [['odd', 'Music'], ['even','Art']]) {
    const row = (n, values) => '<row>' + values.map((value, i) => cell('ABCDEF'[i] + n, value)).join('') + '</row>';
    zip.file('xl/' + week + '.xml', '<worksheet><sheetData>' +
      row(1,['Teacher', ...days]) + row(2,['Teacher',0,0,0,0,0]) +
      row(3,['One', lesson + '\n4A\nHall']) + '</sheetData></worksheet>');
  }
  return zip.generateAsync({type:'nodebuffer'});
}

async function baseline(page) {
  const errors = [];
  const saves = [];
  const data = {days:{}};
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('store', command => {
    saves.push(command);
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
      body:'<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><main></main>' +
        '<script type="module">import {mount} from "./suite-roster.js";' +
        'const ctx={revision:1,user:{role:"admin",email:"admin@gsps.edu.sg"},data:{},quotaInputs:{revision:7,staff:' +
        JSON.stringify(staff) + '},status:msg=>{document.title=msg},save:async command=>{' +
        'ctx.data=await window.store(command);ctx.revision++}};' +
        'mount(document.querySelector("main"),ctx);</script>',
    });
    if (pathname === '/favicon.ico') return route.fulfill({status:204});
    const file = pathname.startsWith('/roster-asc-')
      ? '../../roster-update/public/' + pathname.slice('/roster-asc-'.length) : '../public' + pathname;
    const body = await readFile(new URL(file, import.meta.url));
    return route.fulfill({body, contentType: pathname.endsWith('.js') ? 'text/javascript' :
      pathname.endsWith('.css') ? 'text/css' : 'image/svg+xml'});
  });
  await page.goto('https://roster.test/?date=' + date + '#baseline');
  const click = name => page.getByRole('button', {name, exact:true}).click();
  await click('Import aSc');
  const dialog = page.getByRole('dialog', {name:'Import aSc timetable'});
  return {dialog, click, saves, errors, file:dialog.getByLabel('Teachers Summary')};
}

test('aSc HTML export requires clash selection, explicit identity and dated confirmation before one save', async ({page}) => {
  const {dialog, click, saves, errors, file} = await baseline(page);
  await file.setInputFiles({name:'summary.xls', mimeType:'application/vnd.ms-excel', buffer:html});
  await expect(dialog.getByText('1 choice left')).toBeVisible();
  await click('Save timetable');
  expect(saves).toEqual([]);
  await dialog.getByLabel(/Keep lesson for One/).selectOption('1');
  await click('Match identical names');
  await click('Preview lessons');
  await expect(dialog.getByRole('alert')).toHaveText(/Link every source teacher/);
  await dialog.getByLabel('Link Old Name').click();
  await page.getByRole('combobox', {name:'Search staff'}).fill('wo');
  await page.locator('[data-staff-search]').getByRole('option', {name:'Two'}).click();
  await click('Preview lessons');
  const confirm = dialog.getByRole('checkbox', {name:/I checked.*2099-01-05/});
  await expect(confirm).toBeVisible();
  await click('Save timetable');
  expect(saves).toEqual([]);
  await confirm.check();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].deployRevision).toBe(7);
  expect(saves[0].importBaseline.lessons.map(row => [row.subject,row.className,row.teachers[0]])).toEqual([
    ['Music','4A','id1'], ['Math','5A · G1','id2'],
  ]);
  expect(JSON.stringify(saves)).not.toContain('Old Name');
  await click('Import aSc');
  await expect(dialog.getByRole('alert')).toHaveText(/unused date/);
  expect(errors).toEqual([]);
});

test('aSc Excel odd/even import invalidates the preview if the week changes', async ({page}) => {
  const {dialog, click, saves, errors, file} = await baseline(page);
  await file.setInputFiles({name:'summary.xlsx', mimeType:'application/octet-stream', buffer:await workbook()});
  await click('Match identical names');
  await click('Preview lessons');
  await expect(dialog.getByRole('alert')).toHaveText(/Choose the timetable week/);
  const week = dialog.getByLabel('Timetable week');
  await week.selectOption('odd');
  await click('Preview lessons');
  await expect(dialog.getByText('Music', {exact:true})).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await week.selectOption('even');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await click('Save timetable');
  expect(saves).toEqual([]);
  await click('Preview lessons');
  await expect(dialog.getByText('Art', {exact:true})).toBeVisible();
  await dialog.getByRole('checkbox').check();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(saves[0].importBaseline.week).toBe('even');
  expect(saves[0].importBaseline.lessons[0].subject).toBe('Art');
  expect(errors).toEqual([]);
});

test('aSc range can skip a used start and a whole week. Changing a closure requires a new preview', async ({page}) => {
  const {dialog,click,saves,errors,file} = await baseline(page);
  const book = {name:'summary.xlsx',mimeType:'application/octet-stream',buffer:await workbook()};
  const load = async () => {
    await file.setInputFiles(book);
    await click('Match identical names');
    await dialog.getByLabel('Timetable week').selectOption('odd');
  };
  const confirm = dialog.getByRole('checkbox',{name:/I checked/});
  await load();
  await click('Preview lessons');
  await confirm.check();
  await click('Save timetable');
  await expect(dialog).toHaveCount(0);
  await click('Import aSc');
  await load();
  await dialog.getByLabel('Through date').selectOption('2099-01-12');
  const included = dialog.getByRole('group',{name:'Weekdays to import'}).getByRole('checkbox');
  await expect(included).toHaveCount(6);
  for (const box of await included.all()) await expect(box).toBeChecked();
  await click('Preview lessons');
  await expect(dialog.getByRole('alert')).toHaveText(/unused date/);
  const skipped = ['05','06','07','08','09'].map(n=>'2099-01-'+n);
  for (const d of skipped) await dialog.getByRole('checkbox',{name:new RegExp('Include .*'+d)}).uncheck();
  await click('Preview lessons');
  await expect(dialog.getByText('Art',{exact:true})).toBeVisible();
  await expect(dialog.getByText('Skipped · '+skipped.join(', '))).toBeVisible();
  await confirm.check();
  await included.last().uncheck();
  await expect(confirm).toHaveCount(0);
  await click('Preview lessons');
  await expect(dialog.getByRole('alert')).toHaveText(/at least one weekday/);
  await included.last().check();
  await click('Save timetable');
  expect(saves).toHaveLength(1);
  await click('Preview lessons');
  await confirm.check();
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
