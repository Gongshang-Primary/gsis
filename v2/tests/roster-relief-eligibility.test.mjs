import test from 'node:test';
import assert from 'node:assert/strict';
import { date,school } from './relief-eligibility-fixture.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { display,run,schedule } from '../public/suite-roster-policy.js';
import { updateChoice } from '../public/roster-tools.js';

for (const [reason,code,profile,extra] of [
  ...['Support','Support Staff','Librarian','Library','Counsellor','Receptionist','SENO','CSO',
    'AE','AM (ICT)','AM','OM','DE','Dentist','ICT A','ICT M','Reception','Recep','SC','Sci Lab']
    .map(role=>[role,null,{directoryRole:role}]),
  ['support group','Support'],
  ['MK','MK'],['school leader','SL'],['support','OSO'],['SAT','SAT'],
  ['matching inactive override',null,{contactsOverride:{status:'Inactive',edition:1}}],
  ['MK contact',null,{directoryMk:'MK'}],['acting VP',null,{directoryRole:'Ag. VP'}],
  ['SL appointment',null,{}, {appointmentLevel:'SL'}],
  ['two roles',null,{directoryRole:'HOD; VP'}],
  ['named role',null,{directoryRole:'Vice Principal (Admin)'}],
  ['multiple modifiers',null,{directoryEmployment:'FAJT, SAT'}],
  ['leadership level',null,{directoryEoLevel:'SL'}],
]) test('New cover excludes '+reason+' while keeping teaching and historical inputs',t=>{
  const {sql,read,current,manual,state,save}=school(t,code,profile,extra);
  const day=current();
  assert.equal(day.lessons[1].teachers[0],'B');
  const {day:next,report}=run(day,crypto.randomUUID(),'auto',new Date().toISOString());
  assert.equal(next.assignments[0]?.staffId,'C');
  assert.deepEqual(state().reliefExclusions,['B']);
  assert.equal(state({role:'user',email:'staff@gsps.edu.sg'}).reliefExclusions,undefined);
  assert.throws(()=>manual(),/eligible for relief/);
  const data=read();
  data.days[date]=next;
  (data.runs??=[]).push(report);
  save(data);
  const stored=read().days[date];
  assert.equal(stored.assignments[0].staffId,'C');
  assert.equal(stored.reliefExclusions,undefined);
  assert.equal(stored.staff[1].name,'Teacher B');
});

test('A later eligibility change preserves an earlier assignment and stops a new publication',t=>{
  const {read,current,manual,publish,save}=school(t);
  manual();
  const before=read();
  publish('MK');
  const day=current();
  assert.deepEqual(day.assignments,before.days[date].assignments);
  assert.equal(display(day)[0].coverStaffId,'B');
  const rows=display(day),data=read();
  (data.archive??=[]).push({id:crypto.randomUUID(),date,at:new Date().toISOString(),rows});
  (data.published??={})[date]=rows;
  (data.visibility??={})[date]=true;
  assert.throws(()=>save(data),/eligible for relief/);
  assert.deepEqual(read(),before);
  manual('C');
  assert.equal(read().days[date].assignments[0].staffId,'C');
});

test('06:29 uses the current contacts edition and keeps derived fields out of storage',t=>{
  const {sql,read}=school(t,null,{contactsOverride:{status:'Inactive',edition:1}});
  assert.equal(runScheduledDraft(sql,Date.parse(date+'T06:29:00+08:00')),true);
  assert.equal(read().days[date].assignments[0]?.staffId,'C');
  assert.equal(read().days[date].reliefExclusions,undefined);
});

test('A superseded inactive override does not exclude a teacher from the new edition',t=>{
  const {current,publish,manual,state}=school(t,null,{contactsOverride:{status:'Inactive',edition:1}});
  publish();
  assert.equal(state().reliefExclusions?.length || 0,0);
  assert.equal(run(current(),crypto.randomUUID(),'auto',new Date().toISOString()).day.assignments[0].staffId,'B');
  manual();
});

for (const category of [null,'MK']) test('Dated ad hoc availability with '+(category || 'inactive status only'),t=>{
  const {read,current,state,save}=school(t,category,{contactsOverride:{status:'Inactive',edition:1}});
  const data=read(),day=data.days[date];
  day.lessons=day.lessons.filter(l=>!l.teachers.includes('B'));
  Object.assign(day.staff[1],{group:'Daily ad hoc',baseline:false,quota:'',available:'2'});
  save(data);
  const planned=current();
  const id=category?'C':'B';
  const auto=()=>run(planned,crypto.randomUUID(),'auto',new Date().toISOString());
  assert.equal(auto().day.assignments[0].staffId,id);
  assert.deepEqual(state().datedReliefOnly || [],category?[]:['B']);
  planned.staff[1].available='4';
  assert.equal(auto().day.assignments[0].staffId,'C');
});

test('Inactive dated input is ineligible even without a linked directory record',t=>{
  const {current}=school(t);
  const day=current();
  day.staff[1].active=false;
  assert.equal(run(day,crypto.randomUUID(),'auto',new Date().toISOString()).day.assignments[0].staffId,'C');
});

test('A combined lesson cannot be assigned after a category exclusion',t=>{
  const {read,save,publish}=school(t);
  const data=read(),day=data.days[date];
  day.lessons[1].periods='2';
  save(data);
  const edited=read();
  updateChoice(edited.days[date],schedule(day).demands[0].id,'B','Reviewed both classes','combine');
  publish('SAT');
  assert.throws(()=>save(edited),/eligible for relief/);
  assert.equal(read().days[date].assignments.length,0);
});

test('An ad hoc activation at P4 cannot release an older P2 duty',t=>{
  const {manual,read,save,contacts}=school(t);
  manual();
  const first=read();
  const rows=display(first.days[date]);
  (first.archive??=[]).push({id:crypto.randomUUID(),date,at:new Date().toISOString(),rows});
  (first.published??={})[date]=rows;
  (first.visibility??={})[date]=false;
  save(first);
  const draft=read(),day=draft.days[date];
  day.assignments=[];
  day.lessons=day.lessons.filter(row=>!row.teachers.includes('B'));
  Object.assign(day.staff[1],{group:'Daily ad hoc',baseline:false,quota:'',available:'4'});
  save(draft);
  contacts({contactsOverride:{edition:1,status:'Inactive'}});
  const next=read();
  next.visibility[date]=true;
  assert.throws(()=>save(next),/eligible for relief/);
  assert.equal(read().visibility[date],false);
  assert.deepEqual(read().published[date],rows);
});

test('A partial word or teaching label does not change eligibility',t=>{
  const {current,state}=school(t,null,{directoryRole:'P1; Saturday Club; VPA',directoryEmployment:'FAJT'});
  assert.equal(state().reliefExclusions?.length || 0,0);
  assert.equal(run(current(),crypto.randomUUID(),'auto',new Date().toISOString()).day.assignments[0].staffId,'B');
});

test('An explicit Excluded group prevents releasing a hidden duty after a draft change',t=>{
  const {manual,read,save}=school(t);
  manual();
  const version=read(), rows=display(version.days[date]);
  (version.archive??=[]).push({id:crypto.randomUUID(),date,at:new Date().toISOString(),rows});
  (version.published??={})[date]=rows;
  (version.visibility??={})[date]=false;
  save(version);
  const revised=read();
  revised.days[date].assignments=[];
  revised.days[date].staff[1].group='Excluded';
  save(revised);
  const next=read();
  next.visibility[date]=true;
  assert.throws(()=>save(next),/eligible for relief/);
  assert.equal(read().visibility[date],false);
  assert.deepEqual(read().published[date],rows);
});
test('A typed date only alias cannot qualify an excluded contact for classroom relief',async t=>{
  const {reliefExclusions}=await import('../server/roster-eligibility.mjs');
  const {withReliefExclusions}=await import('../public/suite-roster-policy.js');
  const {sql}=school(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','auxiliary',
    JSON.stringify({directoryName:'Sample aide',directoryRole:'Support'}));
  const day={staff:[{id:'manual',name:'Ｓａｍｐｌｅ  aide',group:'Daily ad hoc',baseline:false,available:'1-3'}]};
  const projected=withReliefExclusions(day,reliefExclusions(sql));
  assert.deepEqual(projected.reliefExclusions,['manual']);
  assert.equal(day.reliefExclusions,undefined);
  assert.ok(!JSON.stringify(projected).includes('auxiliary'));
});
