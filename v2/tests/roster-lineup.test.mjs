import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { apply, view } from '../server/suite-roster.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { dutyDates, lineUpDuty } from '../public/roster-duty-periods.js';

const a = 'officer.a@gsps.edu.sg', b = 'officer.b@gsps.edu.sg';
const admin = {role:'admin',email:'administrator@gsps.edu.sg'};
const power = {role:'power',email:'coordinator@gsps.edu.sg'};
const person = {role:'user',email:a};
const first = {id:crypto.randomUUID(),from:'2098-01-06',to:'2098-01-09',emails:[a,b],weekdays:false,exclude:'2098-01-07'};
const second = {...first,id:crypto.randomUUID(),from:'2098-01-10',to:'2098-01-12',emails:[b],exclude:''};
const save = (data,after,before=null,actor=power) => apply({dutyPeriod:{before,after}},data,actor);
test('Short duty groups survive storage and show the term lineup only to managers',t=>{
  const db = new DatabaseSync(':memory:'); t.after(()=>db.close());
  const sql = {exec(q,...p){const rows=db.prepare(q).all(...p);rows.toArray=()=>rows.slice();return rows}};
  const data = save(save({},second),first,null,admin);
  writeRoster(sql,data);
  const check = readRoster(sql);
  assert.deepEqual(check.dutyPeriods,[first,second]);
  assert.deepEqual(view(check,power).dutyPeriods,[first,second]);
  assert.equal(view(check,person).dutyPeriods,undefined);
  assert.deepEqual(Object.keys(view(check,person).onDuty),['2098-01-06','2098-01-08','2098-01-09']);
  assert.equal(check.onDuty['2098-01-10'].includes(a),false);
  assert.throws(()=>save(check,null,first,person),/administrator or power/i);
});
test('Move, shorten and remove a period without changing neighbours, excluded dates or prior saved days',()=>{
  const initial={onDuty:{'2098-01-07':[b]}};
  const data=save(save(initial,first),second);
  const shorter={...first,from:'2098-01-08',exclude:'',emails:[a]};
  const moved=save(data,shorter,first);
  assert.equal(moved.onDuty['2098-01-06'],undefined);
  assert.deepEqual(moved.onDuty['2098-01-07'],[b]);
  assert.deepEqual(moved.onDuty['2098-01-08'],[a]);
  assert.deepEqual(moved.onDuty['2098-01-10'],[b]);
  assert.throws(()=>save(moved,shorter,first),/changed/);
  assert.throws(()=>save(moved,null,first),/changed/);
  assert.deepEqual(save(moved,null,shorter).onDuty,save(initial,second).onDuty);
  const mid=lineUpDuty(data,{before:first,after:null},'2098-01-08');
  assert.deepEqual(mid.onDuty['2098-01-06'],[a,b]);
  assert.equal(mid.onDuty['2098-01-08'],undefined);
  assert.equal(mid.dutyPeriods[0].to,'2098-01-07');
});
test('A conflict, invalid member, duplicate period or attempt to bypass a linked row leaves every date unchanged',()=>{
  const data=save(save({},first),second);
  const clone=structuredClone(data);
  assert.throws(()=>save(data,{...first,to:second.from},first),/already|overlap/);
  assert.throws(()=>save(data,second),/already|changed/);
  for(const invalid of [{emails:[]},{emails:['a@example.com']},{emails:[a,a]},{to:'2098-02-30'},{from:'2098-01-18'},{id:'wrong'}])
    assert.throws(()=>save(data,{...first,...invalid},first));
  assert.throws(()=>apply({onDuty:{}},data,power),/period/);
  assert.throws(()=>apply({...data,dutyPeriods:[]},data,admin),/period/);
  assert.deepEqual(data,clone);
});

test('General saves cannot grant, revoke or quietly erase independent duty dates',()=>{
  const date='2098-01-07', past='2020-01-06';
  const base={days:{},runs:[],published:{},onDuty:{[date]:[a],[past]:[b]}};
  for (const actor of [admin,power]) {
    for (const onDuty of [null,false,0,'',[]]) assert.throws(()=>apply({onDuty},base,actor),/Invalid SMC/);
    for (const onDuty of [{}, {...base.onDuty,[date]:[b]}, {...base.onDuty,[past]:[a]}]) {
      assert.throws(()=>apply({...base,onDuty},base,actor), /duty.*separately/i);
    }
    assert.deepEqual(apply({...base},base,actor).onDuty,base.onDuty);
    for (const onDuty of [{[date]:[a]}, {...base.onDuty,[past]:[a]}, {...base.onDuty,'2020-01-07':[b]}]) {
      assert.throws(()=>apply({onDuty},base,actor),/completed duty dates/i);
    }
    assert.deepEqual(apply({onDuty:{[past]:[b]}},base,actor).onDuty,{[past]:[b]});
  }
  const {onDuty,...rest}=base;
  assert.deepEqual(apply(rest,base,admin).onDuty,onDuty);
  assert.throws(()=>dutyDates(past,past,{},date),/today or a later date/);
});

test('Changing a live weekday rotation preserves elapsed dates, exclusions and unrelated teams',t=>{
  const current='2030-01-09';
  t.mock.timers.enable({apis:['Date'],now:Date.parse(current+'T00:00:00+08:00')});
  const before={...first,from:'2030-01-04',to:'2030-01-14',weekdays:true,
    exclude:'2030-01-07, 2030-01-10',emails:[a]};
  const independent={'2030-01-06':[b],'2030-01-07':[b],'2030-01-10':[b],'2030-01-15':[b]};
  const data=lineUpDuty({onDuty:independent},{before:null,after:before},before.from);
  const after={...before,from:current,exclude:'2030-01-10',emails:[power.email]};
  const changed=save(data,after,before);
  assert.deepEqual(Object.keys(view(changed,person).onDuty),['2030-01-04','2030-01-08']);
  const currentOfficer={email:power.email,role:'user'};
  assert.deepEqual(Object.keys(view(changed,currentOfficer).onDuty),[current,'2030-01-11','2030-01-14']);
  assert.deepEqual(changed.dutyPeriods.map(row=>[row.from,row.to,row.exclude]),
    [['2030-01-04','2030-01-08','2030-01-07'],[current,'2030-01-14','2030-01-10']]);
  const revoked=save(changed,null,after);
  assert.equal(view(revoked,currentOfficer).onDuty,undefined);
  assert.deepEqual(revoked.onDuty,{...independent,'2030-01-04':[a],'2030-01-08':[a]});
});
