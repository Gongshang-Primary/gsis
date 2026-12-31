import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { apply, view } from '../server/suite-roster.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { lineUpDuty } from '../public/roster-duty-periods.js';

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
