import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool, date, admin, duty, provider } from './roster-default-school.mjs';

for (const actor of [admin,duty]) test('A stale Staff form cannot overwrite a regular timetable for '+actor.role,t=>{
  const f=defaultSchool(t);
  f.historicalPeriods('0');
  const before=f.read();
  const state=f.state(actor);
  const {id,name,group}=state.data.days[date].staff.find(p=>p.id===provider);
  const workingPeriods={date,edition:state.quotaInputs.revision,revision:state.revision,
    bells:Array.from({length:17},(_,i)=>state.periodStarts[i]),confirmed:true,updates:[{id,name,group,approved:'NONE'}]};
  assert.throws(()=>f.send({workingPeriods},state),/retired/);
  assert.deepEqual(f.read(),before);
  assert.equal(f.state().revision,state.revision);
  assert.deepEqual(f.capacity(actor).green,[provider]);
});
