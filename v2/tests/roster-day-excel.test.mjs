import test from 'node:test';
import assert from 'node:assert/strict';
import { reliefSheets, staplerSheets } from '../public/roster-day-excel.js';
import { ascGuideHTML } from '../public/roster-asc-guide.js';
const date='2027-01-04';
const staff=[{id:'one',name:'ET',mobile:'PRIVATE'},{id:'two',name:'Music'}];
const lesson={subject:'Math',periods:'0-2',className:'P1',venue:'Hall',teachers:['one'],note:'PRIVATE'};

test('a complete STAPLER day has timetable and teacher sheets without other days or private metadata',()=>{
  const sheets=staplerSheets({date,staff,lessons:[lesson,{...lesson,periods:'4',suspended:true},
    {...lesson,periods:'6',subject:'Art',teachers:['one','two']}],
    days:{'2027-01-05':{lessons:[{...lesson,subject:'OTHER'}]}}});
  const all=JSON.stringify(sheets);
  for(const sheet of sheets) assert.ok(sheet.rows.every(row=>row[0]===date));
  assert.equal(sheets[0].rows.length,5);
  assert.match(all,/ET, Music/);
  assert.match(all,/Suspended/);
  assert.doesNotMatch(all,/PRIVATE|OTHER|2027-01-05/);
  assert.throws(()=>staplerSheets({date,staff,lessons:[{...lesson,teachers:['missing']}]}),/teacher/i);
  assert.throws(()=>staplerSheets({date,staff,lessons:[{...lesson,date:'2027-01-05'}]}),/date/);
});

test('Relief includes unfilled, waived, combined and parallel duties and rejects mixed dates',()=>{
  const duty={period:3,subject:'Art',className:'1A',venue:'Room',absent:'Anne',note:'PRIVATE',coverStaffId:'internal'};
  const rows=[{...duty,cover:'Bina',origin:'manual',charge:0},{...duty,cover:'Cal',origin:'peer'},
    {...duty,period:4,origin:'No relief'},{...duty,period:6,origin:'Unfilled'}];
  const sheets=reliefSheets({date,rows});
  assert.equal(sheets[0].rows.length,4);
  for(const sheet of sheets) assert.ok(sheet.rows.every(row=>row[0]===date));
  const all=JSON.stringify(sheets);
  assert.match(all,/No relief/);
  assert.match(all,/Unfilled/);
  assert.match(all,/Combined/);
  assert.match(JSON.stringify(sheets.find(x=>x.name==='Classes')),/Bina.*Cal/);
  assert.doesNotMatch(all,/PRIVATE|internal/);
  assert.throws(()=>reliefSheets({date,rows:[{...duty,date:'2027-01-05'}]}),/date/);
  assert.throws(()=>reliefSheets({date:'2027-02-30',rows}),/date/);
});

test('Guide follows the school five row profile and accepts the four row profile',()=>{
  assert.match(ascGuideHTML,/Timetable online.*Export.*XLS.*Summary timetable of teachers.*Subject.*Class.*Classroom.*Group.*Time.*Background Color.*four row/s);
  assert.doesNotMatch(ascGuideHTML,/src=|href=|<script/);
});
