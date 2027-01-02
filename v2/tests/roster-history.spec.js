import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { classic, date, workbook } from './classic-history-fixture.mjs';

async function open(page,{role='admin',opening=false,renamed=false}={}) {
  const events=[];
  page.on('pageerror',error=>events.push(error.message));
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://comparison.test' || route.request().method()!=='GET') {
      events.push('Unexpected request'); return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta name="viewport" content="width=device-width">'+
      ['base','table','suite','roster-classic','suite-roster'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
      '<main id="content" class="roster-online"></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    const file=pathname==='/exceljs.min.js' ? '../node_modules/exceljs/dist/exceljs.min.js' :
      pathname==='/roster-asc-jszip.min.js' ? '../../roster-update/public/jszip.min.js' : '../public'+pathname;
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL(file,import.meta.url))});
  });
  await page.goto('https://comparison.test/');
  await page.evaluate(async({role,date,opening,renamed})=>{
    const {panel}=await import('/suite-calendar-ui.js');
    const {statistics,openingBalances}=await import('/roster-tools.js');
    const staff=[{id:'T',name:'Example A',group:'EO',quota:'9'},{id:'B',name:'Example B'},
      {id:'x',name:'Excluded',group:'Excluded'}];
    const day={date,staff,absences:[]};
    const data={days:{[date]:day},published:{[date]:[1,2].map(period=>({
      cover:'Example A',coverStaffId:'T',period,charge:period===1 ? 1 : 0}))}};
    if (renamed) {
      data.published[date][0].cover='Earlier label';
      day.absences.push({staff:'T',periods:'3',note:'Private timetable note'});
    }
    const user={role,email:'example@test.dev'};
    const ui=panel(document.querySelector('main'),user.email);
    window.ctx={data,user,status(){}};
    window.writes=[];
    if (opening) openingBalances(ui,day,day=>window.writes.push(day));
    else statistics(ui,window.ctx,date,{});
  },{role,date,opening,renamed});
  return events;
}
const button=(page,name)=>page.getByRole('button',{name,exact:true});
test('An Admin can compare original Classic files locally and close without changing school data',async({page})=>{
  await page.setViewportSize({width:360,height:790});
  const events=await open(page);
  const before=await page.evaluate(()=>window.ctx.data);
  await button(page,'Compare Classic').click();
  const file=page.getByLabel('Classic Statistics file');
  const dialog=page.getByRole('dialog');
  const send=async (buffer,name='report.xlsx')=>file.setInputFiles({name,buffer,mimeType:'application/octet-stream'});
  await send(await workbook());
  await expect(dialog).toContainText('Same counts');
  await expect(dialog).toContainText('Hidden');
  await dialog.getByText('Absence days and recorded completion').click();
  await expect(dialog).toContainText('V2 completion remains unavailable');
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
  await send(await workbook('matrix',true));
  await expect(dialog.getByRole('alert')).toContainText('filters');
  await expect(dialog).not.toContainText('Same counts');
  await send(Buffer.from(JSON.stringify(classic().payload)),'report.json');
  await expect(dialog).toContainText('Same counts');
  await expect(dialog).toContainText('Partial range');
  await dialog.getByText('Classic duty records',{exact:false}).click();
  await expect(dialog).toContainText('covered1 · retained');
  await dialog.getByText('Weekly relief by teacher',{exact:false}).click();
  await expect(dialog).toContainText('Example A');
  await dialog.getByText('Reported periods by teacher ID',{exact:false}).click();
  await expect(dialog).toContainText('Example B (B)');
  await expect(dialog).toContainText('No timetable entry');
  await expect(dialog).not.toContainText('Private reason');
  const changed=classic().payload;
  changed.activityRows[0].period=4;
  await send(Buffer.from(JSON.stringify(changed)),'other.json');
  await expect(dialog).toContainText('Different duties');
  await dialog.getByText('Differences and ambiguous matches',{exact:false}).click();
  await expect(dialog).toContainText('Teacher ID or period differs');
  await expect(dialog).toContainText('Example A (T) · P4');
  await expect(dialog).toContainText('Example A (T) · P1');
  await page.evaluate(()=>{window.ctx.user.role='user';document.querySelector('main').replaceChildren();});
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.ctx.data)).toEqual(before);
  expect(events).toEqual([]);
});
test('A Power user has no school wide comparison control',async({page})=>{
  await open(page,{role:'power'});
  await expect(button(page,'Compare Classic')).toHaveCount(0);
});
test('Admin can trace a changed label in Activity, Excel and Classic comparisons',async({page})=>{
  await page.setViewportSize({width:360,height:790});
  const events=await open(page,{renamed:true});
  await button(page,'Example A').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Example A · Published as Earlier label');
  await button(page,'Close').click();
  await page.getByLabel('Group by').selectOption('activity');
  await button(page,'Filter Published as (if different)').click();
  await page.getByLabel('Filter by condition').selectOption('Is equal to');
  await page.getByLabel('Condition value').fill('Earlier label');
  await button(page,'OK').click();
  await expect(page.locator('tbody tr:visible')).toHaveCount(1);
  for (const choice of ['Export Visible','Export All']) {
    await button(page,'Export Excel').click();
    const downloaded=page.waitForEvent('download');
    await button(page,choice).click();
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await (await downloaded).path()));
    const rows=book.worksheets[0].getSheetValues().slice(2);
    expect(rows).toHaveLength(choice==='Export Visible'?1:3);
    expect(rows.find(r=>r[3]==='Earlier label')?.[2]).toBe('Example A');
    expect(JSON.stringify(rows)).not.toContain('Private');
  }
  await button(page,'Compare Classic').click();
  const send=(buffer,name='report.xlsx')=>page.getByLabel('Classic Statistics file')
    .setInputFiles({name,buffer,mimeType:'application/octet-stream'});
  await send(await workbook('matrix'));
  await expect(dialog).toContainText('Check identities');
  await dialog.getByText('Differences and ambiguous matches',{exact:false}).click();
  await expect(dialog).toContainText('Example A · Published as Earlier label');
  const {payload}=classic();
  Object.assign(payload.absenceRows[0],{periods:[],name:'Historical label'});
  await send(Buffer.from(JSON.stringify(payload)),'report.json');
  await dialog.getByText('Reported periods by teacher ID',{exact:false}).click();
  await expect(dialog).toContainText('Recorded as Historical label');
  await expect(dialog).toContainText('None recorded');
  await expect(dialog).toContainText('No Classic entry');
  await expect(dialog).toContainText('Example A (T)');
  await expect(dialog).not.toContainText('Private');
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
  await send(await workbook('rPercent'));
  await expect(dialog.getByRole('cell',{name:'2026-10-26'})).toBeVisible();
  expect(events).toEqual([]);
});
test('Classic opening proposals require matching IDs and leave weekly R untouched until explicit save',async({page})=>{
  const events=await open(page,{opening:true});
  const row={staffId:'T',name:'Example A',year:'2026',asOfDate:'2026-10-29',cumulativeDone:0,cumulativeQuota:4};
  await expect(page.getByLabel('Excluded · Weekly R left')).toHaveCount(0);
  await button(page,'Paste balances').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('previous calendar day in the same year');
  const file=page.getByLabel(/Open a CSV/);
  for (const staffId of ['other','T']) {
    const proposal={ok:true,data:{proposed:true,archive:{readOnly:true,id:'sample',throughDate:row.asOfDate},rows:[{...row,staffId}]}};
    await file.setInputFiles({name:'proposal.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(proposal))});
    if (staffId==='other') {
      await expect(dialog).toContainText('Teacher ID changed');
      await expect(button(page,'Apply to draft')).toBeDisabled();
    }
  }
  await expect(dialog).toContainText('1 eligible teacher without a match');
  await expect(dialog).toContainText('Archive origin unverified');
  await button(page,'Apply to draft').click();
  await expect(page.getByLabel('Example A · Annual R given')).toHaveValue('0');
  await expect(page.getByLabel('Example A · Weekly R left')).toHaveValue('9');
  await button(page,'Save opening balances').click();
  await expect(dialog).toContainText('Classic archive proposal');
  await button(page,'Cancel').click();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(events).toEqual([]);
});
