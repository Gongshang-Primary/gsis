import test from 'node:test';
import assert from 'node:assert/strict';
import { classicMarkerIssue, classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';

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
  const workbook={sheet:'Week',day:'Monday',week:'single',perDay:17,names:['One','Two']};
  const {lessons:rows,warnings}=restoreClassic(file,{...context,workbook});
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

const mats=[
  {id:'private_class',mat:'class',className:'4A',teachers:[],periods:'2,3',subject:'Private class briefing',venue:'',suspended:true},
  {id:'private_teacher',mat:'teacher',className:'',teachers:['b'],periods:'0-1',subject:'Private commitment',venue:'',suspended:true},
];
const ranges=rows=>rows.filter(r=>r.mat).map(r=>[r.mat,r.className,r.teachers,r.periods,r.subject]);

test('Classic exports whole class and teacher ranges, keeps placements and strips reasons and marker identifiers',()=>{
  const file=json(classicPlan({...context,lessons:[...lessons,...mats]}));
  assert.deepEqual(file.suspensions,[{className:'4A',from:2,to:3}]);
  assert.deepEqual(file.teacherSuspensions,[{teacher:'Two',from:0,to:1}]);
  assert.doesNotMatch(JSON.stringify(file),/private/i);
  assert.equal(file.tiles.filter(t=>t.location==='class').length,4);
  assert.equal(file.tiles.filter(t=>t.location==='pit').length,4);
  file.teacherSuspensions[0].reason='Private medical detail';
  const result=restoreClassic(file,context);
  assert.doesNotMatch(JSON.stringify(result),/private/i);
  assert.deepEqual(result.lessons.filter(r=>!r.mat),lessons);
  assert.deepEqual(ranges(result.lessons),[
    ['class','4A',[],'2-3','Classic suspension'],['teacher','',['b'],'0-1','Classic suspension'],
  ]);
  assert.match(result.warnings.join(' '),/suspension markers/);
  const markersOnly=restoreClassic(json(classicPlan({...context,lessons:mats})),context);
  assert.deepEqual(ranges(markersOnly.lessons),ranges(result.lessons));
  assert.match(markersOnly.warnings.join(' '),/markers only/);
});

test('Classic rejects ambiguous or unrepresentable suspension markers and out of day ranges',()=>{
  assert.equal(classicMarkerIssue(mats),'');
  for (const invalid of [
    [{...mats[0],venue:'Hall'}], [{...mats[0],className:'4A · Blue'}], [{...mats[0],className:'4A,4B'}],
    [{...mats[1],periods:'1,3'}], [{...mats[0],periods:'1,3'}],
    [mats[1],{...mats[1],id:'next',periods:'1-4'}], [mats[0],{...mats[0],id:'next'}],
  ]) {
    assert.match(classicMarkerIssue(invalid),/suspension markers.*recovery JSON/i);
    assert.throws(()=>classicPlan({...context,lessons:[row,...invalid]}),/suspension markers.*recovery JSON/i);
  }
  assert.match(classicMarkerIssue([{recess:true}]),/recess.*recovery JSON/i);
  const file=classicPlan(context);
  for (const suspension of [null,{className:'4A',from:0,to:17},{className:'4A',from:2,to:1},
    {className:'4A',from:0,to:1,group:'Blue'},{className:'4A,4B',from:0,to:1}])
    assert.throws(()=>restoreClassic({...file,suspensions:[suspension]},context),/suspension|suspended/i);
  assert.throws(()=>restoreClassic({...file,teacherSuspensions:[
    {teacher:'One',from:1,to:3},{teacher:'One',from:3,to:4},
  ]},context),/overlapping suspension/);
  const short={...file,periodsPerDay:8};
  assert.throws(()=>restoreClassic({...short,teacherSuspensions:[{teacher:'One',from:7,to:8}]},context),/suspension/i);
});

test('The generated offline Classic opens, displays, edits and resaves both suspension types',async t=>{
  const {chromium}=await import('@playwright/test');
  const {stapler43}=await import('../scripts/build-stapler.mjs');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async d=>{errors.push(d.message());await d.dismiss();});
  const file=classicPlan({...context,lessons:[...lessons,...mats]});
  await page.setContent(await stapler43());
  assert.equal(await page.evaluate(payload=>loadState(new File([JSON.stringify(payload)],'test.json')),file),true);
  assert.match(await page.locator('#suspensions').textContent(),/4A.*Periods 2 to 3/);
  assert.match(await page.locator('#classGrid').textContent(),/Math/);
  assert.equal(await page.locator('#teacherGrid .teacherSuspendedCell').count(),2);
  await page.evaluate(()=>setPlanMode('teachers'));
  assert.match(await page.locator('#teacherSuspensions').textContent(),/Two.*Periods 0 to 1/);
  const fresh=await page.evaluate(()=>{
    state.selectedSuspTeachers=['One'];
    document.querySelector('#teacherSuspFrom').value='4';
    document.querySelector('#teacherSuspTo').value='6';
    addTeacherSuspensionRange();
    setPlanMode('classes');
    state.selectedSuspClasses=['4A'];
    document.querySelector('#suspFrom').value='7';
    document.querySelector('#suspTo').value='7';
    addSuspensionRange();
    return statePayload('plan');
  });
  assert.deepEqual(errors,[]);
  assert.doesNotMatch(JSON.stringify(fresh),/private/i);
  assert.deepEqual(fresh.teacherSuspensions,[...file.teacherSuspensions,{teacher:'One',from:4,to:6}]);
  assert.deepEqual(fresh.suspensions,[...file.suspensions,{className:'4A',from:7,to:7}]);
  const restored=restoreClassic(json(fresh),context);
  assert.deepEqual(ranges(restored.lessons),[
    ['class','4A',[],'2-3','Classic suspension'],['class','4A',[],'7','Classic suspension'],
    ['teacher','',['b'],'0-1','Classic suspension'],['teacher','',['a'],'4-6','Classic suspension'],
  ]);
});

test('Classic keeps a standalone teaching group separate from a class of the same name',()=>{
  const group={...row,groupOnly:true,className:'4A'};
  const file=json(classicPlan({...context,lessons:[group,mats[0]]}));
  assert.ok(file.tiles.every(t=>t.className==='' && t.group==='4A' && t.location==='teacher'));
  assert.deepEqual(restoreClassic(file,context).lessons[0],group);
  delete file.v2Groups;
  const result=restoreClassic(file,context);
  assert.ok(result.lessons.filter(l=>!l.mat).every(l=>l.groupOnly && l.className==='4A'));
  assert.match(result.warnings.join(' '),/without a linked class/);
});
