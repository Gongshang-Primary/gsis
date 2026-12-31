import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { captureDailyReport, dailyReport } from '../server/roster-daily-report.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';

test('Daily Updates uses active recipients, protects edits and downloads a reviewed unsent school draft',async ({page})=>{
  const db=new DatabaseSync(':memory:');
  try {
    const sql={exec:(query,...params)=>db.prepare(query).all(...params)};
    const date='2099-01-05', now=Date.parse(date+'T08:00:00+08:00');
    const user={role:'user',email:'officer@gsps.edu.sg'};
    const rows=[{id:'one',period:3,absent:'Teacher One',cover:'Teacher Two',coverStaffId:'T2'}];
    const record={date,id:crypto.randomUUID(),rows,at:new Date(now).toISOString()};
    const data={days:{[date]:{date,staff:[]}},visibility:{[date]:true},onDuty:{[date]:[user.email]},
      published:{[date]:rows},archive:[record],absenceCalendar:[{date,typeLabel:'PRIVATE REASON'}]};
    sql.exec('CREATE TABLE publications(data TEXT)');
    sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
    for (const name of ['North','South','Former']) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',
      name,JSON.stringify({directoryName:'Sample '+name,email:name.toLowerCase()+'@gsps.edu.sg',
        directoryStatus:name==='Former'?'Inactive':'Active'}));
    captureDailyReport(sql,{},data,user,now);
    writeRoster(sql,data);

    const actions=[];
    let revision=1;
    await page.exposeFunction('reportAction',input=>{
      actions.push([input.action,input.revision]);
      return dailyReport(sql,user,{...input,expectedActor:user.email},revision,now);
    });
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if (url.origin!=='https://roster.test') return route.abort();
      if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-operations.css"><main></main>'});
      if (!['/roster-daily-report.js','/ui.js','/table.js','/table.css','/base.css','/roster-operations.css'].includes(url.pathname))
        return route.abort();
      return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
    });
    await page.goto('https://roster.test/');
    await page.evaluate(async date=>{
      const {dailyReportPanel}=await import('./roster-daily-report.js');
      const tools=document.querySelector('main');
      const draw=()=>{
        tools.replaceChildren();
        // The underlying Roster editor has its own older revision.
        return dailyReportPanel({tools},{dailyReport:input=>window.reportAction({revision:0,...input})},date,draw);
      };
      await draw();
    },date);
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await expect(page.locator('tbody')).toContainText('Teacher One');
    await expect(page.locator('main')).not.toContainText('PRIVATE REASON');
    await click('Relief load');
    await expect(page.locator('tbody')).toContainText('Teacher Two');
    await click('Recipients and report settings');
    await expect(page.getByRole('checkbox')).toHaveCount(2);
    await expect(page.locator('main')).toContainText('Automatic delivery is not connected');
    await page.getByLabel('Find recipients').fill('pLe sOU');
    await expect(page.getByRole('checkbox')).toHaveCount(1);
    await page.getByRole('checkbox',{name:/Sample South/}).click();
    await expect(page.getByRole('checkbox',{name:/Sample South/})).toBeChecked();
    await page.getByLabel('Email subject').fill('School cover');
    await page.getByLabel('Automatic send time (SGT)').fill('07:35');
    await expect(page.locator('[data-report-editing]')).toHaveCount(1);
    revision++;
    await click('Save report settings');
    await expect(page.getByRole('status')).toContainText('The report changed');
    await expect(page.getByRole('button',{name:'Refresh report',exact:true})).toHaveCount(1);
    await expect(page.locator('[data-report-editing]')).toHaveCount(1);
    page.once('dialog',dialog=>dialog.accept());
    await click('Refresh report');
    await click('Recipients and report settings');
    await page.getByRole('checkbox',{name:/Sample South/}).click();
    await page.getByLabel('Email subject').fill('School cover');
    await page.getByLabel('Automatic send time (SGT)').fill('07:35');
    await click('Save report settings');
    await expect(page.getByRole('status')).toContainText('Report settings saved.');
    await expect(page.locator('[data-report-editing]')).toHaveCount(0);
    await click('Refresh report');
    await click('Recipients and report settings');
    await expect(page.getByRole('checkbox',{name:/Sample South/})).toBeChecked();
    await expect(page.getByLabel('Automatic send time (SGT)')).toHaveValue('07:35');
    await click('Report preview');
    await expect(page.locator('main')).toContainText('School cover | '+date);
    revision++;
    await click('Download email draft (.eml)');
    await expect(page.getByRole('status')).toContainText('The report changed');
    await expect(page.getByRole('button',{name:'Refresh report',exact:true})).toHaveCount(1);
    await click('Refresh report');
    await click('Report preview');
    const pending=page.waitForEvent('download');
    await click('Download email draft (.eml)');
    const draft=await pending;
    expect(draft.suggestedFilename()).toBe('Daily Updates '+date+'.eml');
    const text=await readFile(await draft.path(),'utf8');
    expect(text).toContain('X-Unsent: 1');
    expect(text).toContain('Bcc: south@gsps.edu.sg');
    expect(text).not.toContain('north@gsps.edu.sg');
    const body=Buffer.from(text.split('\r\n\r\n')[1],'base64').toString();
    expect(body).toContain('Teacher One | P3');
    expect(body).not.toContain('PRIVATE REASON');
    expect(actions).toEqual([['read',0],['save',1],['read',0],['save',2],['read',0],
      ['prepare',2],['read',0],['prepare',3]]);
  } finally {
    db.close();
  }
});
