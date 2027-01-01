import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../shared/roster-stapler.js';
import { nativePlan, restorePlan } from '../public/roster-stapler-native.js';
import { classicPlan, restoreClassic } from '../public/roster-stapler-classic.js';
import * as review from '../public/roster-stapler-relief.js';

const date='2027-01-04';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const staff=['One','Two','Three'].map((name,i)=>({name,id:'p'+i}));
const lesson={id:'m',periods:'1-2',subject:'Math',className:'4A',venue:'Hall',teachers:['p0'],suspended:false};
const context={date,starts,staff,lessons:[lesson]};
const copy=value=>JSON.parse(JSON.stringify(value));
function finalDay(swap=false) {
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({name,id:staffId})=>({name,staffId,cells:periods.map(()=>['','','',''])}));
  teachers[0].cells[1]=['Math','4A','Hall',''];
  const base=legacy.create({date,id:'base',periods,teachers,formClasses:[],recesses:[]});
  const file=classicPlan(context);
  delete file.v2Groups;
  file.stateType='relief';
  file.reliefAbsences=[{teacher:'One',periods:[1,5],reason:'Secret medical reason',assignments:{1:'Two'},swaps:{1:swap}}];
  if (swap) file.tiles.push({...file.tiles[0],id:'own',teacher:'Two',subject:'Art',className:'2B'});
  return legacy.importLegacy(base,file,{people:staff});
}

test('Native recovery strips private absence details, keeps the original lesson and requires explicit review',()=>{
  const plan=finalDay(), before=copy(plan);
  const result=restorePlan(plan,context);
  assert.deepEqual(copy(plan),before);
  assert.doesNotMatch(JSON.stringify(result),/Secret|absent —|\(for One\)/);
  assert.equal(result.relief.length,1);
  assert.equal(result.relief[0].status,'Already converted');
  assert.deepEqual(result.lessons.filter(r=>!r.pit).map(r=>r.teachers),[['p0'],['p0']]);
  assert.throws(()=>review.resolveRelief(result,[],staff),/Choose/);
  assert.deepEqual(review.resolveRelief(result,[null],staff),result.lessons);
  const moved=review.resolveRelief(result,['p2'],staff);
  assert.deepEqual(moved.find(r=>!r.pit&&r.periods==='1').teachers,['p2']);
  assert.deepEqual(moved.find(r=>!r.pit&&r.periods==='2').teachers,['p0']);
  assert.deepEqual(result.lessons.find(r=>!r.pit&&r.periods==='1').teachers,['p0']);
  const tile=plan.tiles.find(t=>t.importedRelief);
  tile.importedRelief.lesson.date='2027-01-06';
  assert.throws(()=>restorePlan(plan,context),/review/i);
  delete tile.importedRelief;
  assert.equal(restorePlan(plan,context).relief[0].status,'Ready to convert');
  tile.venue='Edited';
  assert.throws(()=>restorePlan(plan,context),/review/i);
});

test('A verified combination preserves both original lessons and parks displaced duty only by explicit choice',()=>{
  const plan=finalDay(true);
  const result=restorePlan(plan,context);
  assert.equal(result.relief[0].kind,'combine');
  assert.deepEqual(result.lessons.filter(r=>!r.pit&&r.periods==='1').map(r=>r.subject).sort(),['Art','Math']);
  const moved=review.resolveRelief(result,['p1'],staff);
  assert.equal(moved.find(r=>r.subject==='Art').pit,true);
  assert.equal(moved.find(r=>r.periods==='1'&&!r.pit).subject,'Math');
  delete plan.tiles.find(t=>t.importedRelief).importedRelief;
  assert.throws(()=>restorePlan(plan,context),/review/i);
});

test('Classic review checks signatures, overlapping absences, clashes and keeps unselected team periods',()=>{
  const file=classicPlan({...context,lessons:[{...lesson,teachers:['p0','p2']}]});
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private',assignments:{1:'Two'}}];
  const result=restoreClassic(file,context);
  assert.doesNotMatch(JSON.stringify(result),/Private/);
  const moved=review.resolveRelief(result,['p1'],staff);
  assert.deepEqual(moved.find(r=>r.periods==='2').teachers,['p0','p2']);
  assert.deepEqual(moved.find(r=>r.periods==='1'&&!r.pit).teachers,['p1','p2']);
  assert.throws(()=>review.resolveRelief(result,['p2'],staff),/busy|clash/);
  file.reliefAbsences.push({teacher:'Two',periods:[1]});
  assert.throws(()=>restoreClassic(file,context),/absent/);
  file.reliefAbsences.pop();
  file.reliefAbsences[0].planSignatures={1:'stale'};
  assert.throws(()=>restoreClassic(file,context),/older/);
});

test('Changed recovery indexes require explicit separate card review',()=>{
  const file=nativePlan(context);
  file.tiles[0].period=6;
  assert.throws(()=>restorePlan(file,context),e=>e.code==='CHANGED_CARDS');
  assert.deepEqual(restorePlan(file,{...context,separateCards:true}).lessons.map(r=>r.periods),['6','2']);
});

test('Native recess durations and moved defaults survive V2 and legacy validation',()=>{
  const recess={id:'r',recess:true,periods:'5,6',defaultPeriods:'3,4',className:'4A',subject:'Recess',venue:'',teachers:[],suspended:false};
  const lessons=[lesson,recess];
  const file=nativePlan({...context,lessons});
  legacy.validate(copy(file));
  assert.deepEqual(restorePlan(copy(file),context).lessons,lessons);
  assert.throws(()=>classicPlan({...context,lessons}),/recess/);
  file.tiles.find(t=>t.kind==='recess').durationMinutes=45;
  assert.throws(()=>restorePlan(file,context),/recess/i);
});

test('V2 offline reads only the chosen date, resolves exact names and validates manual cover',async()=>{
  const {emptyDay}=await import('../public/suite-roster-policy.js');
  const day=emptyDay(date);
  day.staff=staff.map(({id,name})=>({name,id:'private_'+id,group:'EO',quota:'5',available:'0-16'}));
  day.lessons=[{...lesson,id:'private_m',teachers:['private_p0']}];
  day.absences=[{id:'private_a',staff:'private_p0',periods:'1',note:'private medical note'}];
  day.assignments=[{demandId:'private_m_1:private_p0',staffId:'private_p1',origin:'manual'}];
  const file={format:'gsis-stapler/2',date:'2027-01-05',data:{days:{[date]:day,'2027-01-05':{name:'private date'}},runs:[]}};
  const result=restorePlan(file,context);
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual(result.lessons[0].teachers,['p0']);
  assert.equal(result.relief[0].cover,'p1');
  assert.deepEqual(review.resolveRelief(result,['p2'],staff).find(r=>r.periods==='1').teachers,['p2']);
  assert.throws(()=>restorePlan(file,{...context,date:'2027-01-06'}),/date/);
  day.assignments[0].demandId='stale';
  assert.throws(()=>restorePlan(file,context),/match/);
});

test('Independent class defaults and ad hoc classes survive V2 recovery without faking legacy level settings',()=>{
  const base={recess:true,periods:'5',defaultPeriods:'3',subject:'Recess',venue:'',teachers:[],suspended:false};
  const lessons=[lesson,{...base,id:'a',className:'4A'},{...base,id:'b',className:'4B',defaultPeriods:'6'},
    {...base,id:'c',className:'Debate group'}];
  const file=nativePlan({...context,lessons});
  legacy.validate(copy(file));
  const result=restorePlan(copy(file),context);
  assert.deepEqual(result.lessons,lessons);
  assert.match(result.warnings.join(' '),/V2 only/);
  assert.throws(()=>nativePlan({...context,lessons:[lesson,{...base,id:'s',className:'4a',periods:'1'}]}),/overlap/i);
});

test('Ambiguous duplicates and orphaned labels cannot pass through as ordinary timetable lessons',()=>{
  const plan=finalDay();
  const cover=plan.tiles.find(t=>t.importedRelief);
  const other=copy(cover);
  other.id='offline:1:70';
  for (const value of [other,other.source,other.offlineSource]) value.teacherId='p2';
  other.offlineSource.teacher='Three';
  assert.throws(()=>restorePlan({...plan,tiles:[...plan.tiles,other]},context),/review/i);
  delete cover.importedRelief;
  delete cover.offlineSource;
  delete cover.source.subject;
  assert.throws(()=>restorePlan(plan,context),/review/i);
});

test('A valid signature accepts the saved card, while a stale assigned swap blocks the whole import',()=>{
  const file=classicPlan({...context,lessons:[lesson,{...lesson,id:'own',subject:'Art',teachers:['p1']}]});
  const signature='07:00|30|1␞v2_0␟Math␟4A␟Hall␟';
  file.reliefAbsences=[{teacher:'One',periods:[1],assignments:{1:'Two'},swaps:{1:true},
    planSignatures:{1:signature},swapPlanSignatures:{1:'07:00|30|1␞v2_2␟Art␟4A␟Hall␟'}}];
  const result=restoreClassic(file,context);
  assert.equal(result.relief[0].kind,'combine');
  file.reliefAbsences[0].swapPlanSignatures[1]='stale';
  assert.throws(()=>restoreClassic(file,context),/older/);
});
