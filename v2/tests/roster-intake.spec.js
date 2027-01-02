import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import Excel from 'exceljs';
import { Suite } from '../server/suite.mjs';
import { writeRoster,readRoster } from '../server/suite-roster-storage.mjs';

const date='2099-01-05';
const teacher={email:'teacher@gsps.edu.sg',role:'user'};
const duty={email:'officer@gsps.edu.sg',role:'user'};
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();

test('Intake only · phone report without timetable, lost response and a fresh duty register',async({page,context})=>{
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args) {
    const result=db.prepare(query).all(...args);
    result.toArray=()=>result.slice();
    return result;
  }};
  try {
    const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg',ROSTER_MODE:'intake'});
    db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
    writeRoster(sql,{onDuty:{[date]:[duty.email]},absenceTypes:[{id:'early',label:'Early leave',
      allowSelectAll:true,todayOnly:false,allowedPeriods:null,leaveSchoolEarly:true}]});
    const writes=[];
    async function open(tab,user,path) {
      await tab.addInitScript(()=>{delete window.WebSocket;});
      await tab.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!=='https://intake.test') return route.abort();
        const file=url.pathname.slice('/v2/roster/'.length);
        if(file.startsWith('api/')) {
          const input=route.request().postDataJSON();
          db.exec('BEGIN');
          let json;
          try {
            json=suite.run('roster',file.slice(4),user,input);
            db.exec('COMMIT');
          } catch(e) {
            db.exec('ROLLBACK');
            return route.fulfill({status:e.status || 500,json:{error:e.message}});
          }
          if(file==='api/report' && writes.push(input.requestId)===1) return route.abort();
          return route.fulfill({json});
        }
        if (file && !/^[\w.-]+\.(js|css)$/.test(file)) return route.abort();
        return route.fulfill({path:fileURLToPath(new URL('../public/'+(file || 'roster.html'),import.meta.url))});
      });
      await tab.goto('https://intake.test/v2/roster/?date='+date+'#'+path);
      await expect(tab.getByText(/Absence intake only/).first()).toBeVisible();
      await expect(tab.getByRole('button',{name:'Assign Relief'})).toHaveCount(0);
    }
    await page.setViewportSize({width:390,height:844});
    await open(page,teacher,'Notify');
    await expect(page.getByRole('button',{name:'Manage school-wide absences'})).toHaveCount(0);
    const form=page.locator('[data-absence-form]');
    await expect(form.getByLabel(/School alias/)).toHaveValue('teacher');
    await expect(form.getByLabel(/School alias/)).not.toBeEditable();
    await form.getByLabel('Reason',{exact:true}).selectOption('early');
    await form.locator('[data-period="3"]').click();
    await click(form,"I'm not available during the above selected periods");
    await expect(page.getByRole('button',{name:'Own arrangements'})).toHaveCount(0);
    await page.getByLabel('General note for this absence').fill('=Example private text');
    await click(page,'Submit absence');
    await expect(page.locator('.ops-freshness')).toContainText('Saved · receipt 1');
    expect(writes).toHaveLength(2);
    expect(writes[0]).toBe(writes[1]);
    await click(page,'Manage my absences');
    await page.reload();
    await expect(page.getByText('P3',{exact:true}).first()).toBeVisible();
    const office=await context.newPage();
    await open(office,duty,'Absences');
    await expect(office.getByRole('button',{name:'Relief Assignments'})).toHaveCount(0);
    const [row]=readRoster(sql).absenceCalendar;
    const download=office.waitForEvent('download');
    await click(office,'Download duty register');
    const book=new Excel.Workbook();
    await book.xlsx.readFile(await (await download).path());
    const [sheet]=book.worksheets;
    const value=label=>sheet.getRow(2).getCell(sheet.getRow(1).values.indexOf(label)).value;
    expect(sheet.rowCount).toBe(2);
    expect(value('Report ID')).toBe(row.id);
    expect(value('Saved hours SGT')).toBe('P3 '+row.periodTimes[3]);
    expect(value('General note')).toBe('=Example private text');
    expect(value('Active reports')).toBe('1');
    expect(sql.exec('SELECT count(*) AS n FROM wa_jobs')[0].n).toBe(0);
  } finally {db.close();}
});
