import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSchool,date,provider,admin} from './roster-default-school.mjs';
import {schedule,display,emptyDay} from '../public/suite-roster-policy.js';
import {validatePolicy} from '../public/suite-roster-engine.js';
import {updateChoice} from '../public/roster-tools.js';

for(const stapler of [false,true]) test('General window excludes P13, independently of timetable and appointment · applied '+stapler,t=>{
  const f=defaultSchool(t,{required:13,stapler});
  const before=f.read().days[date];
  assert.equal(before.lessons[0].periods,'13');
  assert.deepEqual(f.capacity().green,[]);
  assert.deepEqual(display(before),[]);
  f.wake();
  assert.deepEqual(f.read().days[date].assignments,[]);
});

test('Enable P13 for a dated source, then remove it without silently dropping accepted cover',t=>{
  const f=defaultSchool(t,{required:13});
  f.edit(d=>{d.policy.reliefPeriods=[13];});
  assert.deepEqual(f.capacity().green,[provider]);
  assert.deepEqual(f.capacity(admin,0).green,[]);
  f.allocate();
  const before=f.read().days[date];
  assert.equal(before.assignments[0].staffId,provider);
  f.edit(d=>{d.policy.reliefPeriods=[];});
  const after=f.read().days[date];
  assert.deepEqual(after.assignments,before.assignments);
  assert.equal(schedule(after).assignments[0].protected,true);
  assert.equal(display(after)[0].coverStaffId,provider);
  assert.deepEqual(f.capacity().green,[]);
  assert.throws(()=>f.publish(),/eligible|period/);
  f.edit(day=>updateChoice(day,day.assignments[0].demandId,null,'Review','clear'));
  assert.deepEqual(display(f.read().days[date]),[]);
});

test('The policy accepts a closed window and rejects ambiguous period settings',()=>{
  const policy=emptyDay(date).policy;
  for(const reliefPeriods of ['0-12',null,[0,0],[1.2],[40],[-1],['4']])
    assert.throws(()=>validatePolicy({...policy,reliefPeriods}),/relief period/i);
  for(const reliefPeriods of [[],[0,3,12,18,39]])
    assert.deepEqual(validatePolicy({...policy,reliefPeriods}).reliefPeriods,reliefPeriods);
});

test('A closed period blocks daily ad hoc cover without changing its activation',t=>{
  const f=defaultSchool(t);
  f.edit(day=>{
    day.policy.reliefPeriods=[0,1];
    day.staff.push({id:'helper',name:'Helper',quota:'',available:'2',group:'Daily ad hoc',baseline:false});
  });
  assert.deepEqual(f.capacity().green,[]);
  f.wake();
  const after=f.read().days[date];
  assert.equal(after.staff.at(-1).available,'2');
  assert.deepEqual(after.assignments,[]);
});
test('The settings range follows the upload or bells. A stale Staff field cannot enlarge it',async()=>{
  const {settingsPeriods}=await import('../public/roster-periods.js');
  const day=emptyDay(date);
  day.staff=[{available:'0-39'}];
  day.policy.reliefPeriods=[0,5,37];
  day.policy.employmentRestrictedPeriods.EO=[18,39];
  const before=structuredClone(day);
  assert.equal(settingsPeriods(day,{0:'07:00',16:'15:00'},18).at(-1),18);
  assert.equal(settingsPeriods(day,{0:'07:00',16:'15:00'},12).at(-1),16);
  assert.equal(settingsPeriods(day,{0:'07:00',8:'11:00'},10).at(-1),10);
  assert.deepEqual(day,before);
});
test('An authorised state exposes the dated extent of an import without giving it to a colleague',t=>{
  const f=defaultSchool(t);
  assert.equal(f.state().rosterPeriodLimits[date],16);
  assert.equal(f.state({role:'user',email:'provider@gsps.edu.sg'}).rosterPeriodLimits,undefined);
});
