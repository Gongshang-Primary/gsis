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
