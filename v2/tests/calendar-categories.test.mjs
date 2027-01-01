import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryPlan } from '../public/calendar-categories.js';
import { apply, view } from '../server/suite-calendar.mjs';
const admin={role:'admin',email:'admin@example.test'};

function calendar() {
  const lanes=['Day','Activities','After school'];
  const shifts=lanes.slice(1).map(lane=>({lane,first:lane+' early',second:lane+' late',
    schedule:{1:{from:'13:00',to:'14:30',secondFrom:'14:45',secondTo:'15:15'}}}));
  const laneSchedule={'After school':null,Activities:{1:{from:'13:00',to:'15:15'}}};
  const events=[{id:crypto.randomUUID(),lane:'Activities',shift:'PM_II',title:'Music',
    start:'2027-01-04',end:'2027-01-04',from:'14:45',to:'15:15',venue:'Studio',
    parentText:'',audience:'Staff',notes:''}];
  const entry={lanes,shifts,laneSchedule,events,terms:[]};
  return apply({publishYear:'2027',visible:true},{years:{2027:entry}},admin);
}

test('Category edits reject empty, duplicate or invalid labels before changing any settings',()=>{
  const data=calendar(), entry=data.years[2027], before=structuredClone(entry);
  for (const [value,message] of [
    ['',/1 to 50/],['  \n ',/1 to 50/],['Day\nDAY\nActivities',/distinct/],
    ['Day\n Activities \nactivities',/distinct/],['x'.repeat(49),/48/],
    ['Day\nActivities\nBad\0label',/48/],[Array.from({length:51},(_,i)=>'Group '+i).join('\n'),/1 to 50/],
  ]) {
    assert.throws(()=>categoryPlan(entry,value),message);
    const lanes=value.split('\n').map(label=>label.trim()).filter(Boolean);
    assert.throws(()=>apply({years:{2027:{...entry,lanes}}},data,admin),message);
  }
  assert.deepEqual(entry,before);
});

test('Every event and formatting rule retains a valid category, including hidden events and disabled rules',()=>{
  const entry=calendar().years[2027];
  for (const hidden of [false,true]) {
    entry.events[0].hidden=hidden;
    assert.throws(()=>categoryPlan(entry,'Day\nMoved\nAfter school'),/Activities.*event/);
  }
  entry.formatting=[{type:'lane',value:'After school',active:false}];
  assert.throws(()=>categoryPlan(entry,'Day\nActivities'),/After school.*formatting/i);
});

test('Reordering preserves named shifts. An unused category can be removed without changing events or publication',()=>{
  const data=calendar(), entry=data.years[2027], before=structuredClone(entry);
  const reorder=categoryPlan(entry,'After school\nActivities\nDay');
  assert.deepEqual(reorder.removed,[]);
  assert.deepEqual(reorder.changes.shifts,before.shifts);
  assert.deepEqual(reorder.changes.laneSchedule,before.laneSchedule);
  const plan=categoryPlan(entry,'Activities\nDay');
  assert.deepEqual(plan.removed,['After school']);
  const next={years:{2027:{...entry,...plan.changes}}};
  assert.throws(()=>apply(next,data,{role:'power'}),/Administrator/);
  const saved=apply(next,data,admin);
  const draft=saved.years[2027];
  assert.deepEqual(draft.lanes,['Activities','Day']);
  assert.deepEqual(draft.shifts,[before.shifts[0]]);
  assert.deepEqual(draft.laneSchedule,{Activities:before.laneSchedule.Activities});
  assert.deepEqual(draft.events,before.events);
  assert.deepEqual(draft.published,before.published);
  assert.deepEqual(view(saved,{role:'user'}),view(data,{role:'user'}));
  assert.deepEqual(entry,before);
});
