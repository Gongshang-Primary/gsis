import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import {buildWorkbook,staplerSheets} from '../public/roster-day-excel.js';

const date='2099-01-05';
const people=[{id:'a',name:'Ann'}];
const lesson={id:'m',className:'3A',subject:'Music',venue:'Music room',teachers:['a'],periods:'0'};
async function workbook(lessons,staff=people) {
  const sheets=staplerSheets({staff,date,lessons});
  const book=buildWorkbook(ExcelJS,'STAPLER',date,sheets,'Working copy');
  const copy=new ExcelJS.Workbook();
  await copy.xlsx.load(await book.xlsx.writeBuffer());
  return {copy,sheets};
}

test('day grids print the whole period axis including P39 and repeat the identifying columns',async()=>{
  for (const [last,width,end] of [[16,1,'S'],[39,3,'AP']]) {
    const {copy}=await workbook([{...lesson,periods:String(last)}]);
    const grid=copy.getWorksheet('Teachers');
    assert.equal(grid.pageSetup.printArea,'A1:'+end+'3');
    assert.equal(grid.pageSetup.printTitlesColumn,'A:B');
    assert.equal(grid.pageSetup.printTitlesRow,'1:2');
    assert.equal(grid.pageSetup.fitToWidth,width);
    assert.match(grid.getCell(end+'3').value,/Music/);
    assert.equal(copy.getWorksheet('Full text'),undefined);
  }
});

test('long grouped lessons print in order without losing text or interpreting a formula',async()=>{
  const staff=Array.from({length:24},(_,i)=>({id:'t'+i,name:'Teacher '+i}));
  const cards=staff.map(({id},i)=>({...lesson,id,teachers:[id],
    subject:'='+String(i).padStart(2,'0')+'n'.repeat(497),className:'3A · '+'語'.repeat(490)+i,
    venue:'𐀀'.repeat(250),note:'EXCLUDED'}));
  const {copy,sheets}=await workbook(cards,staff);
  const details=copy.getWorksheet('Full text');
  const original=sheets.find(s=>s.name==='Classes').rows[0][2];
  assert.ok(original.length>32767);
  assert.match(copy.getWorksheet('Classes').getCell('C3').value,/Full text/);
  assert.match(copy.getWorksheet('Teachers').getCell('A1').value,/Full text/);
  const rows=details.getSheetValues().slice(3);
  const parts=rows.filter(r=>r[1]==='Classes' && r[2]==='C3');
  assert.deepEqual(parts.map(r=>r[3]),parts.map((_,i)=>i+1));
  assert.equal(parts.map(r=>r[4]).join(''),original);
  assert.doesNotMatch(JSON.stringify(rows),/EXCLUDED|�/);
  for (const row of rows) assert.equal(typeof row[4],'string');
  for (const sheet of copy.worksheets) sheet.eachRow(row=>row.eachCell(cell=>{
    assert.ok(String(cell.value).length<=32767);
    assert.equal(cell.formula,undefined);
  }));
});
