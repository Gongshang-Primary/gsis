import test from 'node:test';
import assert from 'node:assert/strict';
import {appliedFixture} from './roster-personal-applied.mjs';
import {monday,user} from './roster-personal-fixture.mjs';

function school(t,options) {
  const f=appliedFixture();
  t.after(()=>f.db.close());
  return {...f,...f.publish(options)};
}
const subjects=row=>row.cells.slice(0,6).map(c=>c[0]);

test('The actual confirmed, applied and published plan keeps each original lesson under its verified account',t=>{
  const {read,init,db}=school(t,{mode:'after publication'});
  const {daily}=read();
  assert.deepEqual(subjects(daily.baseline),['Morning','Art','Science','Math','','']);
  assert.deepEqual(subjects(daily.modified),['Morning','Art','Science','','','Math']);
  assert.equal(daily.baselineKnown,true);
  assert.doesNotMatch(JSON.stringify(daily),/Private|Another teacher|alias|baselineTimes/);
  for(const {id} of init.staff) assert.ok(!JSON.stringify(daily).includes(id));
  assert.deepEqual(read(monday,user,{daily:false}).day.baseline.map(l=>l.subject),['Morning','Art','Science','Math']);
  const empty=read(monday,{...user,email:'empty@gsps.edu.sg'}).daily;
  assert.equal(empty.baselineKnown,true);
  assert.ok(empty.baseline.cells.every(c=>c.every(v=>!v)));
  db.exec("UPDATE stapler_chunks SET content='{}' WHERE version=0");
  assert.deepEqual(read().daily,daily);
});

for(const mode of ['before apply','end and start','whole period']) test('Compare by the complete issued interval · '+mode,t=>{
  const {read}=school(t,{mode,move:false});
  const {daily}=read();
  assert.equal(daily.clock,'published');
  assert.deepEqual(subjects(daily.modified),['Morning','Art','Science','Math','','']);
  const shift=mode==='whole period';
  assert.deepEqual(subjects(daily.baseline),shift ?
    ['Art','Science','Math','','',''] : ['Morning','','','Math','','']);
  assert.deepEqual(daily.unmatchedPeriods,shift ? [16] : [1,2]);
});
