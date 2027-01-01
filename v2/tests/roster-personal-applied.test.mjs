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

for (const [type,name] of [['teacher','Sam Lee'],['class','4A'],['directory'],['all']])
  test('Administrator weekly '+type+' uses the applied date start without a separate import',async t=>{
    const {sql}=school(t);
    const {teacherPattern}=await import('../server/roster-public-timetable.mjs');
    const result=teacherPattern(sql,{role:'admin',email:'admin@gsps.edu.sg'},monday,name,type);
    if (type==='directory') {
      assert.ok(result.names.teacher.includes('Sam Lee'));
      assert.ok(result.names.class.includes('4A'));
    } else {
      assert.equal(result.comparisonSource,'Day start');
      assert.equal(result.active,true);
      assert.equal(result.days[0].lessons.find(l=>l.subject==='Math').periods,'3');
    }
    assert.doesNotMatch(JSON.stringify(result),/Private00|baselineTimes|@gsps/);
  });

for (const bad of ['missing','invalid','repeated']) test('A '+bad+' starting clock never proves a personal match',t=>{
  const {read}=school(t,{mode:'whole period',beforePublish(sql){
    const plan=JSON.parse(sql.exec('SELECT content FROM stapler_chunks WHERE version=0')[0].content);
    if (bad==='missing') delete plan.initialStarts;
    else plan.initialStarts[1]=bad==='repeated'?plan.initialStarts[0]:'invalid';
    sql.exec('UPDATE stapler_chunks SET content=? WHERE version=0',JSON.stringify(plan));
  }});
  const {daily}=read();
  assert.equal(daily.linked,true);
  assert.equal(daily.baselineKnown,false);
  assert.deepEqual(subjects(daily.baseline),['','','','','','']);
  assert.equal(daily.modified.cells[0][0],'Morning');
});

test('Another date cannot stand in for the original in a published timetable',t=>{
  const {read,db}=school(t);
  db.exec("UPDATE roster_public_timetables SET content=json_set(content,'$.baseline.date','2027-01-05')");
  assert.equal(read().daily.baselineKnown,false);
  assert.equal(read().daily.modified.cells[0][0],'Morning');
});
