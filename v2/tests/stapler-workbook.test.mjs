import test from 'node:test';
import assert from 'node:assert/strict';
import { classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';
import { readClassicWorkbook, mergeWorkbook } from '../public/stapler-workbook.js';

const sheet='Odd Week', staff=['One','Two','Three'].map((name,i)=>({id:'p'+i,name}));
const context={date:'2027-01-04',staff,parity:'odd',
  starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00')),
  workbook:{sheet,day:'Monday',week:'odd',perDay:17,names:['One','Two','Unknown']}};
const row={id:'native_0',periods:'1',className:'4A',subject:'Math',venue:'Hall',teachers:['p0'],suspended:false};
function fixture() {
  const file=classicPlan({...context,lessons:[row]});
  for (const key of ['teachers','v2Groups','periodsPerDay','dayFormat']) delete file[key];
  file.workbookBase64='opaque';
  file.selectedSheet=file.tiles[0].sheet=sheet;
  return file;
}

test('The local reader rejects missing, oversized, invalid and non workbook data before decompression',async()=>{
  await assert.rejects(readClassicWorkbook({}),/Classic 4.3/);
  await assert.rejects(readClassicWorkbook({workbookBase64:'A'.repeat(10666669)}),/8 MB/);
  await assert.rejects(readClassicWorkbook({workbookBase64:'%bad'}),/damaged/);
  await assert.rejects(readClassicWorkbook({workbookBase64:btoa('<html>')}),/Excel/);
});

test('Classic verifies the trusted sheet, date, school week and period limit independently of JSON metadata',()=>{
  const file=fixture(), {workbook}=context;
  assert.throws(()=>restoreClassic({...file,workbook},{...context,workbook:null}),/Read the embedded/);
  assert.throws(()=>restoreClassic({...file,selectedSheet:'Other'},context),/embedded/);
  assert.throws(()=>restoreClassic({...file,selectedDay:'Tuesday'},context),/weekday/);
  assert.throws(()=>restoreClassic({...file,selectedDate:'2027-01-05'},context),/another date/);
  assert.throws(()=>restoreClassic(file,{...context,parity:'even'}),/week does not match/);
  assert.throws(()=>restoreClassic(file,{...context,workbook:{...workbook,perDay:1}}),/periods/);
  const result=restoreClassic(file,context);
  assert.deepEqual(result.represented,['p0','p1']);
  assert.deepEqual(result.rosterReview.blank,['Two','Unknown']);
  assert.deepEqual(result.rosterReview.missing,['Three']);
  assert.deepEqual(result.rosterReview.unmatched,['Unknown']);
  assert.equal(result.lessons.length,1);
  assert.doesNotMatch(JSON.stringify(result),/opaque/);
});

test('Require exact, unique staff names and reject absent teacher identities even for mats',()=>{
  const file=fixture();
  file.teacherSuspensions=[{teacher:'Three',from:1,to:2}];
  assert.throws(()=>restoreClassic(file,context),/suspended teacher/);
  file.addedTeachers=['Three'];
  assert.throws(()=>restoreClassic(file,context),/planning teacher/);
  const reviewed={...context,canConfigure:true,canMapTeachers:true,teacherMapping:new Map([['classic:3','p2']])};
  assert.deepEqual(restoreClassic(file,reviewed).represented,['p0','p1','p2']);
  file.addedTeachers=['Three','Ｔｈｒｅｅ'];
  assert.throws(()=>restoreClassic(file,context),/unique/);
  delete file.addedTeachers;
  file.teacherSuspensions=[{teacher:'Two',from:1,to:2}];
  assert.throws(()=>restoreClassic(file,{...context,staff:[...staff,{id:'p3',name:'TWO'}]}),/unique/);
  file.tiles[0].teacher='Unknown';
  assert.throws(()=>restoreClassic(file,context),/unique/);
  file.tiles[0].teacher='On';
  assert.throws(()=>restoreClassic(file,context),/missing teacher/);
});

test('Keeping other teachers parks blank days, preserves Pit and suspensions, and handles shared cards without mutation',()=>{
  const current=[{...row,subject:'Art',teachers:['p0','p2']},
    {...row,id:'two',subject:'PE',teachers:['p1'],periods:'2'},
    {...row,id:'three',subject:'Science',teachers:['p2'],periods:'3'},
    {...row,id:'parked',pit:true},{...row,id:'mat',mat:'class',teachers:[],suspended:true}];
  const before=structuredClone(current), candidate=restoreClassic(fixture(),context);
  const merged=mergeWorkbook(current,candidate.lessons,candidate.represented);
  assert.deepEqual(current,before);
  assert.equal(new Set(merged.map(r=>r.id)).size,merged.length);
  assert.deepEqual(merged.filter(r=>r.pit).map(r=>r.subject),['Art','PE','Math']);
  assert.deepEqual(merged.filter(r=>!r.pit && !r.mat).map(r=>r.teachers),[['p2'],['p2'],['p0']]);
  assert.deepEqual(merged.find(r=>r.mat),current.at(-1));
  assert.equal(mergeWorkbook(merged,candidate.lessons,candidate.represented).length,merged.length);
});

test('Keeping other teachers blocks conflicting recess, busy staff, conflicting class definitions and ambiguous shared covers',()=>{
  const recess={...row,recess:true,teachers:[],defaultPeriods:'1',subject:'Recess'};
  assert.throws(()=>mergeWorkbook([recess],[{...row,className:'4B, 4A · Blue'}],['p0']),/recess/);
  assert.throws(()=>mergeWorkbook([row],[{...row,subject:'Art'}],['p1']),/conflicts/);
  assert.throws(()=>mergeWorkbook([row],[row],['p0'],{customClasses:['P4A'],emptyClasses:['4A']}),/class/i);
  assert.throws(()=>mergeWorkbook([{...row,teachers:['p0','p2'],coverFor:['p1','p2']}],[row],['p0']),/shared cover/);
});

test('Replacing an imported ID keeps parked relief linked to its own original instead of an existing lesson',()=>{
  const current=[{...row,subject:'PE',teachers:['p2'],periods:'3'}];
  const parked={...row,id:'removed',teachers:['p1'],coverFor:['p0'],pit:true,
    coverRefs:[{period:1,original:row.id}]};
  const merged=mergeWorkbook(current,[row,parked],['p0','p1']);
  const link=merged.find(r=>r.pit).coverRefs[0];
  assert.notEqual(link.original,current[0].id);
  assert.deepEqual(merged.find(r=>r.id===link.original).teachers,['p0']);
  assert.equal(parked.coverRefs[0].original,row.id);
  assert.throws(()=>mergeWorkbook(current,[parked],['p0','p1']),/linked originals/);
});
