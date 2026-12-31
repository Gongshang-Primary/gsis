import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { fileURLToPath } from 'node:url';
import { display, emptyDay } from '../public/suite-roster-policy.js';

const dates=['2099-01-05','2099-01-06'];
function fixture(date) {
  const day=emptyDay(date);
  day.staff=['a','b','c'].map(id=>({id,name:'Sample '+id,group:'EO',available:'1-12',quota:'4'}));
  day.lessons=[
    {id:'one',className:'1A',subject:date===dates[0]?'Math':'Music',teachers:['a'],periods:'2-3'},
    {id:'two',className:'2B',subject:'Art',teachers:['b'],periods:'5'},
  ];
  day.absences=day.lessons.map(l=>({id:'away'+l.id,staff:l.teachers[0],periods:l.periods,note:'PRIVATE'}));
  day.assignments=[{demandId:display(day)[0].id,staffId:'c',origin:'manual'}];
  return day;
}

for(const pane of ['assignRelief','classView','dailyNotify']) {
  test(pane+' exports a complete workbook for just the selected day',async({page})=>{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const {origin,pathname}=new URL(route.request().url());
      if(origin!=='https://roster.test') return route.abort();
      if(pathname==='/') return route.fulfill({contentType:'text/html',
        body:'<!doctype html><meta charset="utf-8"><main></main><output></output>'});
      if(!/^\/[\w.-]+\.(js|css|svg)$/.test(pathname)) return route.abort();
      const path=pathname==='/exceljs.min.js'?'../node_modules/exceljs/dist/exceljs.min.js':'../public'+pathname;
      return route.fulfill({path:fileURLToPath(new URL(path,import.meta.url))});
    });
    await page.goto('https://roster.test/?date='+dates[0]+'#'+pane);
    await page.evaluate(async days=>{
      const {mount}=await import('/suite-roster.js');
      mount(document.querySelector('main'),{user:{role:'admin',email:'example@gsps.edu.sg'},
        data:{days},status:t=>{document.querySelector('output').textContent=t;}});
    },Object.fromEntries(dates.map(d=>[d,fixture(d)])));
    for(const date of dates) {
      if(date!==dates[0]) await page.getByLabel('Roster date',{exact:true}).fill(date);
      const download=page.getByRole('button',{name:'Export day to Excel',exact:true});
      await expect(download).toHaveAttribute('title',new RegExp(date));
      const [file]=await Promise.all([page.waitForEvent('download'),download.click()]);
      expect(file.suggestedFilename()).toBe('GSiS Relief '+date+'.xlsx');
      const book=new ExcelJS.Workbook();
      await book.xlsx.readFile(await file.path());
      expect(book.worksheets.map(s=>s.name)).toEqual(['Relief','Relief teachers','Classes','Absent teachers']);
      for(const sheet of book.worksheets) {
        expect(sheet.getCell('A1').text).toContain(date);
        expect(sheet.rowCount).toBeGreaterThan(2);
        sheet.eachRow((row,n)=>{if(n>2) expect(row.getCell(1).value).toBe(date);});
      }
      const rows=book.worksheets[0].getSheetValues().slice(3);
      expect(rows.map(r=>r[2])).toEqual([2,3,5]);
      expect(rows.map(r=>r[3])).toEqual(['1A','1A','2B']);
      expect(rows[0][4]).toBe(date===dates[0]?'Math':'Music');
      expect(rows[0][7]).toBe('Sample c');
      expect(JSON.stringify(book.worksheets.map(s=>s.getSheetValues()))).not.toMatch(/PRIVATE|@gsps/);
    }
    expect(errors).toEqual([]);
  });
}
