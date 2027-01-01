import test from 'node:test';
import assert from 'node:assert/strict';
import { classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';

const date='2027-01-04';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const staff=[{id:'a',name:'One'},{id:'b',name:'Two'}];
const row={id:'m',periods:'2-3',className:'4A · Group A',subject:'Math',venue:'Hall',teachers:['a','b'],suspended:false};
const lessons=[row,{...row,id:'arch',periods:'',pit:true},{...row,id:'off',periods:'1',suspended:true}];
const context={date,starts,staff,lessons};
const json=value=>JSON.parse(JSON.stringify(value));

test('Classic 4.3 exports one day, no account identifiers or workbook, and keeps teams and unplaced cards',()=>{
  const backup=json(classicPlan({...context,staff:staff.map(t=>({...t,email:'private@example.org'}))}));
  assert.equal(backup.dayFormat,1);
  assert.equal(backup.selectedDay,'Monday');
  assert.equal(backup.workbookBase64,undefined);
  assert.ok(!JSON.stringify(backup).includes('private'));
  assert.equal(backup.tiles[0].className,'4A');
  assert.equal(backup.tiles[0].group,'Group A');
  assert.equal(backup.tiles.filter(t=>t.location==='pit').length,4);
  assert.deepEqual(restoreClassic(backup,context).lessons,lessons);
});

test('Original workbook backups use the selected weekday only and retain Classic Pit source periods',()=>{
  const file=classicPlan(context);
  delete file.v2Groups;
  delete file.dayFormat;
  delete file.teachers;
  delete file.periodsPerDay;
  file.workbookBase64='opaque';
  file.tiles.push({...file.tiles[0],day:'Tuesday',id:'ignored',teacher:'Unrelated'});
  file.tiles[0].location='class';
  file.tiles[0].colour='red';
  file.teacherSuspensions=[{teacher:'One',from:1,to:1}];
  file.reliefAbsences=[{teacher:'Two',periods:[3]}];
  const {lessons:rows,warnings}=restoreClassic(file,context);
  assert.equal(rows.length,9);
  assert.equal(rows.at(-1).mat,'teacher');
  assert.deepEqual(rows.at(-1).teachers,['a']);
  assert.equal(rows.at(-1).periods,'1');
  assert.equal(rows[0].className,'4A · Group A');
  assert.equal(rows[4].pit,true);
  assert.equal(rows[4].periods,'');
  assert.equal(rows[6].periods,'1');
  assert.match(warnings.join(' '),/other days/);
  assert.match(warnings.join(' '),/suspension markers/);
  assert.match(warnings.join(' '),/relief assignments/);
  assert.match(warnings.join(' '),/colour/);
});

test('Classic checks the day, sheet, period timing, teacher names and duplicate identities',()=>{
  const file=classicPlan(context);
  assert.throws(()=>restoreClassic({...file,selectedDate:'2027-01-05'},context),/another date/);
  assert.throws(()=>restoreClassic({...file,selectedDay:'Tuesday'},context),/weekday/);
  assert.throws(()=>restoreClassic({...file,selectedSheet:'Odd Week'},context),/another day/);
  assert.throws(()=>restoreClassic({...file,periodMinutes:25},context),/period times/);
  assert.throws(()=>restoreClassic({...file,teachers:['One']},context),/missing teacher/);
  assert.throws(()=>restoreClassic({...file,tiles:file.tiles.concat(file.tiles)},context),/duplicate/);
  assert.throws(()=>classicPlan({...context,date:'2027-01-02'}),/Monday to Friday/);
  assert.throws(()=>classicPlan({...context,starts:starts.map((t,i)=>i===1?'07:35':t)}),/equal period/);
  assert.throws(()=>restoreClassic({...file,version:'4.4'},context),/4.3/);
  assert.throws(()=>restoreClassic({...file,workbookBase64:'unexpected'},context),/layout/);
  const moved=json(file);
  moved.tiles[0].assignedPeriod=6;
  assert.throws(()=>restoreClassic(moved,context),/cards changed/);
});
