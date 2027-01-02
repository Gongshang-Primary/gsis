import test from 'node:test';
import assert from 'node:assert/strict';
import { teacherMatches, checkTeacherMatches, suggestedTeachers } from '../public/stapler-teacher-matches.js';
import { nativePlan, recoveryPlan, restorePlan, compactFormat, nativePeriods } from '../public/roster-stapler-native.js';
import { inspectNativeSetup, nativeScope } from '../public/stapler-native-setup.js';
import { classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';
import { resolveRelief } from '../public/roster-stapler-relief.js';
import { mergeWorkbook } from '../public/stapler-workbook.js';
import { emptyDay } from '../public/suite-roster-policy.js';

const date='2099-01-05';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const staff=['Alpha','Beta','Charlie','Dana'].map((name,i)=>({id:'plan'+i,name}));
const options={date,starts,staff,canConfigure:true,canMapTeachers:true};
const teachers=['Dr Alpa','Beta','Old name'].map((name,i)=>({id:'file'+i,name}));
const lesson={id:'lesson',teachers:['file0'],periods:'1',className:'4A',subject:'Art',venue:'Room',suspended:false};
const source={date,starts,staff:teachers,lessons:[lesson]};
const review=(file,choices,settings=options)=>{
  const rows=teacherMatches(file,settings,settings.workbook);
  const teacherMapping=new Map(choices.map(([i,dest])=>[rows[i].ref,staff[dest].id]));
  checkTeacherMatches(rows,teacherMapping,settings);
  return {...settings,teacherMapping};
};

test('Similar names only suggest. A file cannot supply permission, ids or a decision.',()=>{
  const file=nativePlan(source);
  Object.assign(file,{teacherMapping:{'v2:0':'plan0'},canMapTeachers:true,canConfigure:true});
  const rows=teacherMatches(file,options);
  assert.deepEqual(rows.map(r=>r.automatic),[undefined,'plan1',undefined]);
  assert.deepEqual(suggestedTeachers(rows[0],staff),['plan0']);
  assert.throws(()=>restorePlan(file,options),/unique current match/);
  for (const denied of [{canMapTeachers:false},{canConfigure:false}])
    assert.throws(()=>review(file,[[0,0]],{...options,...denied}),/administrator/);
  assert.throws(()=>review(file,[[0,1]]),/cannot share/);
  assert.throws(()=>review(file,[[0,0],[2,0]]),/cannot share/);
  for (const entry of [['v2:0','invented'],['wrong','plan0']])
    assert.throws(()=>checkTeacherMatches(rows,new Map([entry]),options),/changed/);
  assert.deepEqual(teacherMatches({...file,date:'2099-01-06'},options),[]);
});

test('Ambiguous native aliases require a review. Team rows, cover refs and mats follow the chosen file row.',()=>{
  const file=nativePlan({...source,lessons:[
    {...lesson,teachers:['file0','file1']},
    {...lesson,id:'covered',teachers:['file2'],coverFor:['file0'],coverRefs:[{period:3}],periods:'3'},
    {...lesson,id:'mat',teachers:['file0'],className:'',periods:'4',subject:'Trip',mat:'teacher',suspended:true},
  ]});
  file.teachers[0].name='Alpha';
  file.teachers[0].timetableName='Dana';
  const payload={schema:2,plan:file,date,private:'private content',pending:{action:'publish'}};
  const before=structuredClone(payload);
  const [row]=teacherMatches(payload,options);
  assert.equal(row.ambiguous,true);
  assert.deepEqual(row.matches,['plan0','plan3']);
  assert.throws(()=>review(payload,[]),/unique/);
  const verified=review(payload,[[0,3],[2,2]]);
  const setup=inspectNativeSetup(payload,verified);
  assert.deepEqual(setup.additions,[]);
  assert.equal(setup.issue,'');
  const restored=restorePlan(payload,verified);
  assert.deepEqual(restored.lessons.map(r=>r.teachers),[['plan3','plan1'],['plan2'],['plan3']]);
  assert.deepEqual(restored.lessons[1].coverFor,['plan3']);
  assert.deepEqual(restored.lessons[1].coverRefs,[{period:3}]);
  assert.doesNotMatch(JSON.stringify(restored),/private content|Old name/);
  assert.deepEqual(payload,before);
});

test('Native setup creates only the unreviewed planning guest and keeps local teacher links',()=>{
  const file=nativePlan(source);
  const mapped=review(file,[[0,0]]);
  const setup=inspectNativeSetup(file,mapped);
  assert.deepEqual(setup.additions,['Old name']);
  const restored=nativeScope(setup,mapped,'setup');
  assert.equal(restored.staff.length,5);
  assert.deepEqual(restored.staff.slice(0,4),staff);
  assert.deepEqual(restored.classImport.guests.map(g=>g.name),['Old name']);
  assert.deepEqual(restorePlan(file,restored).lessons[0].teachers,['plan0']);
  assert.doesNotMatch(JSON.stringify(restored.classImport),/plan0|file0|teacherMapping/);
});

test('Classic teacher and relief choices use the same reviewed names and retain signature checks',()=>{
  const file=classicPlan(source);
  file.reliefAbsences=[{teacher:'Dr Alpa',periods:[1],assignments:{1:'Old name'},reason:'Private reason'}];
  file.teacherSuspensions=[{teacher:'Old name',from:4,to:5}];
  const mapped=review(file,[[0,3],[2,2]]);
  const before=structuredClone(file);
  const result=restoreClassic(file,mapped);
  assert.deepEqual(result.lessons.map(r=>r.teachers),[['plan3'],['plan2']]);
  assert.deepEqual(result.relief.map(r=>[r.teacher,r.cover]),[['plan3','plan2']]);
  assert.doesNotMatch(JSON.stringify(result),/Private reason/);
  assert.deepEqual(resolveRelief(result,['plan2'],staff)[0].coverFor,['plan3']);
  assert.deepEqual(file,before);
  assert.throws(()=>restoreClassic(file,{...mapped,canMapTeachers:false}),/administrator/);
  file.reliefAbsences[0].planSignatures={1:'stale'};
  assert.throws(()=>restoreClassic(file,mapped),/older planning timetable/);
  delete file.reliefAbsences[0].planSignatures;
  file.reliefAbsences[0].assignments[1]='Charlie';
  assert.throws(()=>restoreClassic(file,mapped),/unique match/);
});

function workbookFile(names) {
  const file=classicPlan(source);
  const workbook={names:names||file.teachers,day:file.selectedDay,sheet:file.selectedSheet,perDay:17,week:'single'};
  for (const field of ['dayFormat','teachers','periodsPerDay']) delete file[field];
  file.workbookBase64='fixture';
  return {file,ctx:{...options,workbook}};
}

test('Classic workbook distinguishes a blank matched day, a missing teacher and a reviewed alias',()=>{
  const {file,ctx}=workbookFile();
  const mapped=review(file,[[0,0],[2,2]],ctx);
  const result=restoreClassic(file,mapped);
  assert.deepEqual(result.rosterReview,{represented:['plan0','plan1','plan2'],unmatched:[],
    blank:['Beta','Old name'],missing:['Dana']});
  const current=staff.map(({id},i)=>({...lesson,id:'current'+i,subject:'Music',teachers:[id]}));
  const merged=mergeWorkbook(current,result.lessons,result.represented,options);
  assert.deepEqual(merged.filter(r=>r.pit).map(r=>r.teachers[0]),['plan0','plan1','plan2']);
  assert.deepEqual(merged.filter(r=>!r.pit).map(r=>r.teachers[0]).sort(),['plan0','plan3']);
});

test('Two normalized workbook aliases require distinct reviewed choices, including blank rows',()=>{
  const {file,ctx}=workbookFile(['Dr Alpa','Dr  Alpa','Old name']);
  assert.throws(()=>review(file,[[0,0]],ctx),/unique/);
  assert.throws(()=>review(file,[[0,0],[1,0]],ctx),/share/);
  const mapped=review(file,[[0,0],[1,3]],ctx);
  assert.deepEqual(restoreClassic(file,mapped).rosterReview.represented,['plan0','plan3']);
});

test('V2 compact and offline files use local row references only. Old metadata never transfers.',()=>{
  const compact={format:compactFormat,date,periods:nativePeriods(starts),names:['Dr Alpa','Beta'],
    lessons:[{...lesson,teachers:[0]}],customClasses:[],emptyClasses:[]};
  const mapped=review(compact,[[0,3]]);
  assert.deepEqual(restorePlan(compact,mapped).lessons[0].teachers,['plan3']);
  compact.names[1]='Dr Alpa';
  assert.throws(()=>restorePlan(compact,review(compact,[[0,0],[1,3]])),/unique/);
  const day=emptyDay(date);
  day.staff=teachers.map(p=>({...p,available:'0-16',quota:'4',group:'EO'}));
  day.lessons=[lesson];
  const offline={format:'gsis-stapler/2',data:{days:{[date]:day},private:'sensitive'}};
  const restored=restorePlan(offline,review(offline,[[0,0]]));
  assert.deepEqual(restored.lessons[0].teachers,['plan0']);
  assert.doesNotMatch(JSON.stringify(restored),/sensitive|file0|quota/);
});

test('Classic keeps reviewed teacher matches through P39 and refuses unrepresentable times',()=>{
  const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const timing={starts:Array.from({length:40},(_,i)=>clock(420+15*i)),
    ends:Array.from({length:40},(_,i)=>clock(435+15*i)),endOfDayMinutes:1020};
  const plan={...source,...timing,lessons:[{...lesson,periods:'39'},
    {...lesson,id:'mat',mat:'teacher',className:'',periods:'37-38',venue:'',subject:'Trip',suspended:true}]};
  const file=classicPlan(plan);
  assert.equal(file.periodsPerDay,40);
  assert.throws(()=>restoreClassic(file,options),/period settings/);
  const result=restoreClassic(file,review(file,[[0,0]],{...options,...timing}));
  assert.deepEqual(result.lessons.map(r=>[r.teachers[0],r.periods]),[['plan0','39'],['plan0','37-38']]);
  assert.throws(()=>classicPlan({...plan,endOfDayMinutes:1035}),/later end/);
  assert.throws(()=>classicPlan({...plan,endOfDayMinutes:1035,
    starts:timing.starts.map((t,i)=>i===39?'17:00':t),
    ends:timing.ends.map((t,i)=>i===39?'17:15':t)}),/gaps/);
});
test('A guest stays outside the baseline and requires review across all recovery formats',()=>{
  const source={date,starts,lessons:[lesson],staff:[{id:'file0',name:'Alpha',guest:true}]};
  const native=nativePlan(source), classic=classicPlan(source);
  const {plan:compact}=recoveryPlan({...source,emptyClasses:['Choir/Band']});
  assert.equal(native.teachers[0].adhoc,true);
  assert.deepEqual(native.baseline.teachers,[]);
  assert.deepEqual(classic.addedTeachers,['Alpha']);
  assert.deepEqual(compact.guestRows,[0]);
  for (const file of [native,classic,compact]) {
    const restore=file===classic?restoreClassic:restorePlan;
    const [row]=teacherMatches(file,options);
    assert.equal(row.automatic,undefined);
    assert.throws(()=>restore(file,options),/planning teacher/);
    const choice={...options,teacherMapping:new Map([[row.ref,'plan0']])};
    assert.deepEqual(restore(file,choice).lessons[0].teachers,['plan0']);
    assert.throws(()=>restore(file,{...choice,canMapTeachers:false}),/administrator/);
    assert.equal(teacherMatches(file,options)[0].automatic,undefined);
  }
  for (const guestRows of [[0,0],[-1],['0'],[1],null])
    assert.throws(()=>restorePlan({...compact,guestRows},options),/planning teacher rows/);
});
