import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stapler} from '../server/roster-stapler.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {setupOptions} from '../server/wa-settings.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';

const date='2099-01-05', now=Date.parse('2099-01-04T14:00:00+08:00');
const duty={email:'manager@gsps.edu.sg',role:'user'};
const admin={email:'admin@gsps.edu.sg',role:'admin'};
const editor={email:'editor@gsps.edu.sg',role:'user'};

function school(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  db.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT);CREATE TABLE publications(data TEXT);'+
    'CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  for (const name of ['One','Two']) {
    const id='private_'+name;
    day.staff.push({id,name,group:'EO',quota:'5',available:'0-16'});
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,
      JSON.stringify({directoryName:name,email:name.toLowerCase()+'@gsps.edu.sg',mobile:'80000000'}));
  }
  day.lessons=[{id:'lesson',subject:'Art',teachers:['private_One'],className:'4A',periods:'1,2'}];
  const report={id:'original',email:'one@gsps.edu.sg',date,periods:[2],generalNote:'Private reason'};
  const data={days:{[date]:day},onDuty:{[date]:[duty.email]},archive:[],runs:[],published:{},
    absenceCalendar:[report,{...report,id:'other',date:'2099-01-06',periods:[1]}]};
  const save=()=>writeRoster(sql,data);
  save();
  const call=(user,action,fields={},revision=5,at=now)=>stapler(sql,user,{date,action,...fields},revision,at);
  const open=()=>call(duty,'acquire',{version:0,revision:5,copyLessons:true});
  return {sql,call,data,save,open};
}

test('STAPLER managers see only dated period markers. Refresh preserves the plan and lock',t=>{
  const {sql,call,data,save,open}=school(t);
  const initial=call(admin,'read');
  assert.deepEqual(initial.currentAbsences.records,[{staffId:initial.staff[0].id,periods:[2]}]);
  const start=open();
  const staffId=start.staff[0].id;
  assert.deepEqual(start.currentAbsences,{date,revision:5,version:0,checkedAt:new Date(now).toISOString(),
    records:[{staffId,periods:[2]}]});
  const snapshot=()=>sql.exec('SELECT content FROM stapler_chunks').map(row=>row.content);
  const before=snapshot();
  assert.doesNotMatch(before.join(''),/currentAbsences|Private reason|one@|80000000/);
  data.absenceCalendar[0].periods=[4];
  data.days[date].absences=[{id:'confidential',staff:'private_One',periods:'4-5',note:'Some reason'}];
  save();
  const result=call(admin,'absences',{version:0},6,now+20);
  assert.deepEqual(result,{date,revision:6,version:0,checkedAt:new Date(now+20).toISOString(),
    records:[{staffId,periods:[4,5]}]});
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(call(duty,'read').lock,start.lock);
  const saved=call(duty,'save',{version:0,token:start.token,lessons:start.lessons},6);
  assert.equal(saved.version,1);
  assert.doesNotMatch(snapshot().join(''),/currentAbsences|Private reason|one@|80000000|Some reason|confidential/);
  assert.throws(()=>call(duty,'absences',{version:0},6),{status:409});
  data.absenceCalendar=[];
  data.days[date].absences=[];
  save();
  assert.deepEqual(call(duty,'absences',{version:1},7).records,[]);
});

test('Sponsored editors, past readers and removed duty officers cannot retrieve STAPLER absence markers',t=>{
  const {open,call,data,save}=school(t);
  const start=open();
  const request=call(editor,'request',{sponsor:duty.email}).requests[0];
  call(duty,'decide',{id:request.id,decision:'approve'});
  call(duty,'release',{token:start.token});
  const approved=call(editor,'acquire',{version:0,revision:5});
  assert.equal(approved.canEdit,true);
  assert.ok(!('currentAbsences' in approved));
  assert.throws(()=>call(editor,'absences',{version:0,token:approved.token}),{status:403});
  const past=Date.parse('2099-01-06T12:00:00+08:00');
  assert.ok(!('currentAbsences' in call(admin,'read',{},6,past)));
  assert.throws(()=>call(admin,'absences',{version:0},6,past),{status:403});
  data.onDuty={};
  save();
  assert.throws(()=>call(duty,'absences',{version:0}),{status:403});
});

test('A whole day report on a longer relief roster keeps the school planning overlay usable',t=>{
  const {data,save,open}=school(t);
  data.days[date].staff[0].available='0-39';
  delete data.absenceCalendar[0].periods;
  save();
  const start=open();
  assert.deepEqual(start.currentAbsences?.records,
    [{staffId:start.staff[0].id,periods:Array.from({length:17},(_,p)=>p)}]);
});

test('Manager checks skip unlinked guests and never substitute a similarly named contact',t=>{
  const {sql,call,data,save,open}=school(t);
  const start=open();
  const guest=call(duty,'configure',{token:start.token,version:0,teacher:'Visitor'});
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','private_Visitor',
    JSON.stringify({directoryName:'Visitor',email:'visitor@gsps.edu.sg'}));
  data.absenceCalendar[0].email='visitor@gsps.edu.sg';
  save();
  assert.deepEqual(call(duty,'absences',{version:guest.version},6).records,[]);
  data.absenceCalendar[0].email='one@gsps.edu.sg';
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','other',
    JSON.stringify({directoryName:'Different',email:'one@gsps.edu.sg'}));
  save();
  assert.deepEqual(call(duty,'absences',{version:guest.version},7).records,[]);
});

test('An unavailable source cannot be reported as an empty day or discard the manager draft',t=>{
  const {sql,call,open}=school(t);
  const start=open();
  sql.exec('UPDATE contact_profiles SET data=? WHERE staff=?','malformed','private_One');
  const changed=call(duty,'save',{token:start.token,version:0,lessons:[{...start.lessons[0],venue:'Room B'}]});
  assert.equal(changed.currentAbsences,null);
  assert.equal(changed.lock.owner,duty.email);
  assert.throws(()=>call(duty,'absences',{version:1}),{status:503,message:/^Current absences are unavailable/});
  assert.equal(call(admin,'read').lessons[0].venue,'Room B');
});

import {applyStapler} from '../server/roster-stapler.mjs';

function reviewPlan(f,lessons) {
  const start=f.open(), token=start.token;
  const preview=f.call(duty,'validate',{version:0,token,lessons:lessons(start)});
  const saved=f.call(duty,'save',{version:0,token,lessons:preview.preview});
  const ready=f.call(duty,'confirm',{version:saved.version,token});
  const apply=()=>applyStapler(f.sql,f.data,duty,{date,token,revision:5,version:ready.version,reviewedStarts:ready.schoolPeriodStarts},5,now);
  return {start,preview,saved,ready,apply};
}

test('Reassigning a lesson to an absent replacement cannot reach the live timetable',t=>{
  for (const from of ['report','timetable']) {
    const f=school(t), day=f.data.days[date];
    if (from==='report') f.data.absenceCalendar[0].email='two@gsps.edu.sg';
    else day.absences=[{id:'confirmed',staff:'private_Two',periods:'2',note:'Sensitive'}];
    f.save();
    const {preview,ready,apply}=reviewPlan(f,s=>[{...s.lessons[0],teachers:[s.staff[1].id],coverFor:[s.staff[0].id]}]);
    assert.match(preview.blocked,/Two · P2/);
    assert.match(ready.blocked,/Two · P2/);
    assert.doesNotMatch(ready.blocked,/One|private_|Sensitive|@/);
    assert.throws(apply,{status:409,message:/Two · P2/});
    assert.equal(f.sql.exec('SELECT * FROM stapler_applied').length,0);
    assert.equal(f.call(duty,'read').version,ready.version);
    assert.deepEqual(day.lessons[0].teachers,['private_One']);
  }
});

test('An absence after review is checked again on Apply without relying on the earlier receipt',t=>{
  const f=school(t);
  const {ready,apply}=reviewPlan(f,s=>[{...s.lessons[0],teachers:[s.staff[1].id]}]);
  assert.equal(ready.blocked,'');
  f.data.absenceCalendar.push({...f.data.absenceCalendar[0],id:'late',email:'two@gsps.edu.sg',periods:[1]});
  f.save();
  assert.throws(apply,{status:409,message:/Two · P1/});
  f.data.absenceCalendar.pop();
  f.save();
  assert.deepEqual(apply().days[date].lessons[0].teachers,['private_Two']);
});

test('Moving onto a newly reported period is blocked. An existing lesson can still need relief',t=>{
  const f=school(t);
  f.data.absenceCalendar[0].periods=[2,3];
  f.save();
  const {apply,ready}=reviewPlan(f,s=>[{...s.lessons[0],periods:'2-3'}]);
  assert.match(ready.blocked,/One · P3/);
  assert.doesNotMatch(ready.blocked,/P2/);
  assert.throws(apply,{status:409});
  const safe=school(t);
  const unchanged=reviewPlan(safe,s=>[...s.lessons,{...s.lessons[0],id:'pit',periods:'2',pit:true},
    {...s.lessons[0],id:'off',periods:'2',suspended:true}]);
  assert.equal(unchanged.ready.blocked,'');
  assert.equal(unchanged.apply().days[date].lessons.length,2);
});

test('A failed latest absence check keeps the saved version and prevents application',t=>{
  const f=school(t);
  const {apply,ready}=reviewPlan(f,s=>s.lessons);
  f.sql.exec('UPDATE contact_profiles SET data=? WHERE staff=?','malformed','private_One');
  assert.throws(apply,{status:503,message:/absences are unavailable/});
  const result=f.call(duty,'read');
  assert.match(result.blocked,/absences are unavailable/);
  assert.equal(result.confirmedVersion,ready.confirmedVersion);
  assert.equal(result.appliedVersion,null);
});

test('Reusing a lesson identifier does not authorise a different class, subject or teaching group during absence',t=>{
  for (const change of [{subject:'Music'},{className:'6Z'},{groupOnly:true},{id:'copy',className:'6Z'}]) {
    const f=school(t);
    const {preview,ready,apply}=reviewPlan(f,s=>[{...s.lessons[0],...change}]);
    assert.match(preview.blocked,/One · P2/);
    assert.match(ready.blocked,/One · P2/);
    assert.throws(apply,{status:409,message:/One · P2/});
  }
  const f=school(t);
  const split=reviewPlan(f,s=>[1,2].map(p=>({...s.lessons[0],periods:String(p),id:'split'+p})));
  assert.equal(split.ready.blocked,'');
  assert.equal(split.apply().days[date].lessons.length,2);
});

test('Validate checks the proposed guest assignments even when the last save disagrees',t=>{
  const {open,call}=school(t);
  const {token,lessons}=open();
  const configured=call(duty,'configure',{version:0,token,teacher:'Visitor'});
  const guest=configured.staff.find(p=>p.guest).id;
  const fields={token,version:configured.version,lessons:[{...lessons[0],teachers:[guest]}]};
  assert.match(call(duty,'validate',fields).blocked,/Link custom teachers/);
  const saved=call(duty,'save',fields);
  assert.match(saved.blocked,/Link custom teachers/);
  assert.equal(call(duty,'validate',{token,version:saved.version,lessons}).blocked,'');
});

test('A local staff ID that will match a report on first application cannot receive new cover',t=>{
  const f=school(t);
  const day=f.data.days[date];
  day.staff[1].id='localTwo';
  f.data.absenceCalendar[0].email='two@gsps.edu.sg';
  f.save();
  const {preview,ready,apply}=reviewPlan(f,s=>[{...s.lessons[0],teachers:[s.staff[1].id],coverFor:[s.staff[0].id]}]);
  assert.match(preview.blocked,/Two · P2/);
  assert.match(ready.blocked,/Two · P2/);
  assert.throws(apply,{status:409,message:/Two · P2/});
  assert.equal(day.staplerDate,undefined);
});
