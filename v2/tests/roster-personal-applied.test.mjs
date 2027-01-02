import test from 'node:test';
import assert from 'node:assert/strict';
import {appliedFixture} from './roster-personal-applied.mjs';
import {monday,user} from './roster-personal-fixture.mjs';
import {operationalTimetable,publishedTimetable,saveAppliedTimetable,saveTimetable} from '../server/roster-public-timetable.mjs';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';

// Keep the original publication-only regression cases for installations
// whose existing applied dates predate independent grid snapshots.
function school(t,options,legacy=true) {
  const f=appliedFixture();
  t.after(()=>f.db.close());
  const result={...f,...f.publish(options)};
  if (legacy) f.db.exec('DROP TABLE stapler_grid_accounts; DROP TABLE stapler_grid; DROP TABLE stapler_grid_required');
  return result;
}
const subjects=row=>row.cells.slice(0,6).map(c=>c[0]);

for (const releaseRelief of [true,false]) test('Older Apply stays independent of a new date with release '+releaseRelief,t=>{
  const {sql,read,data}=school(t,{starter:'working',releaseRelief});
  function check(){
    const general=operationalTimetable(sql,monday,true);
    assert.deepEqual(general.day,publishedTimetable(sql,monday).day);
    assert.equal(read().daily.linked,releaseRelief);
    if (!releaseRelief) return assert.equal(general.day,null);
    const lesson=general.day.lessons.find(row=>row.periods==='3');
    assert.equal(lesson.subject,'Drama');
    assert.equal(read().daily.modified.cells[3][0],'Drama');
    const status=general.meeting[lesson.teachers[0]];
    assert.deepEqual(status.free,[]);
    assert.deepEqual(status.busy.filter(p=>p>=4),[]);
  }
  check();
  const date='2027-01-05';
  saveAppliedTimetable(sql,{...data.days[monday],date,staplerDate:date},3,
    Array.from({length:17},(_,p)=>defaultPeriodStarts[p]));
  check();
});

test('A missing modern Apply snapshot cannot reopen an earlier release or import',t=>{
  const {sql,read,db}=school(t,{starter:'working'},false);
  db.exec('DELETE FROM stapler_grid; DELETE FROM stapler_grid_accounts');
  assert.equal(operationalTimetable(sql,monday,true).day,null);
  assert.equal(publishedTimetable(sql,monday).day,null);
  assert.equal(read().daily.linked,false);
});

for(const mode of ['end and start','whole period','after publication']) test('Apply freezes its own timetable before the release clock changes · '+mode,t=>{
  const {read,db,data,sql}=school(t,{mode,move:false,starter:'working'},false);
  const {daily,appliedVersion}=read();
  assert.equal(appliedVersion,2);
  assert.equal(daily.clock,'applied');
  assert.equal(daily.baselineSource,'working');
  assert.deepEqual(daily.unmatchedPeriods || [],[]);
  db.exec("UPDATE roster_public_timetables SET content='{}'; UPDATE stapler_chunks SET content='{}' WHERE version=0");
  data.visibility[monday]=false;
  writeRoster(sql,data);
  const withheld=read();
  assert.equal(withheld.publication,undefined);
  assert.deepEqual(withheld.daily.modified,daily.modified);
  assert.deepEqual(withheld.daily.baseline,daily.baseline);
});

test('A broken applied comparison never leaks a different date or a private source label',t=>{
  const {read,db}=school(t,{starter:'working'},false);
  const before=read().daily;
  db.exec("UPDATE stapler_grid SET content=json_set(content,'$.snapshot.baselineSource','Private information')");
  assert.equal(read().daily.baselineSource,undefined);
  db.exec("UPDATE stapler_grid SET content=json_set(content,'$.snapshot.baseline.date','2027-01-05')");
  const after=read().daily;
  assert.equal(after.baselineKnown,false);
  assert.deepEqual(after.modified,before.modified);
});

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

for (const starter of ['working','upload']) test('The frozen source reflects the chosen '+starter+' start, independent of weekly linkage',t=>{
  const {read,sql,db,data,release,init}=school(t,{starter});
  assert.equal(init.parity,'odd');
  const {daily}=read();
  assert.equal(daily.baselineSource,starter);
  assert.equal(daily.baseline.cells[3][0],starter==='upload' ? 'Math' : 'Drama');
  assert.equal(daily.modified.cells[3][0],'Drama');
  assert.doesNotMatch(JSON.stringify(daily),/Private|weekBasis|importId|@|alias|initialStarts/);
  for (const result of [publishedTimetable(sql,monday),read(monday,user,{daily:false})])
    assert.doesNotMatch(JSON.stringify(result),/baselineSource|fromUpload|weekBasis/);

  db.exec("DELETE FROM roster_baseline_parts; UPDATE stapler_chunks SET content='{}' WHERE version=0");
  const total=()=>db.prepare('SELECT total_changes() AS n').get().n;
  const before=total();
  assert.deepEqual(read().daily,daily);
  assert.equal(total(),before);

  const copy={...release,id:crypto.randomUUID()};
  const next={...data,archive:[release,copy]};
  saveTimetable(sql,data,next,true);
  sql.exec('INSERT INTO roster_logs SELECT ?,shared,detail FROM roster_logs WHERE id=?',copy.id,release.id);
  writeRoster(sql,next);
  assert.deepEqual(read().daily,daily);
  next.visibility[monday]=false;
  writeRoster(sql,next);
  assert.equal(read().daily.baselineSource,undefined);
});

test('An unstamped or damaged publication remains neutral even with an upload and a working plan',t=>{
  const {read,db}=school(t,{starter:'working'});
  const {baseline,modified}=read().daily;
  db.exec("UPDATE roster_public_timetables SET content=json_remove(content,'$.baselineSource')");
  for (const marker of [null,'Private information']) {
    if (marker) db.prepare("UPDATE roster_public_timetables SET content=json_set(content,'$.baselineSource',?)").run(marker);
    const {daily}=read();
    assert.equal(daily.baselineSource,undefined);
    assert.equal(daily.baselineKnown,true);
    assert.deepEqual(daily.baseline,baseline);
    assert.deepEqual(daily.modified,modified);
    assert.doesNotMatch(JSON.stringify(daily),/Private/);
  }
});

test('An invalid upload stamp does not turn an uploaded baseline into a working day',t=>{
  const {read}=school(t,{starter:'upload',beforePublish(sql){
    sql.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.weekBasis') WHERE version=0");
  }});
  const {daily}=read();
  assert.equal(daily.baselineSource,undefined);
  assert.equal(daily.baseline.cells[3][0],'Math');
});

for (const path of ['$.baseline.lessons','$.baseline.lessons[0].teachers']) test('An incomplete comparison at '+path+' keeps the valid published row',t=>{
  const {read,db}=school(t,{starter:'working'});
  const before=read().daily;
  assert.equal(before.baselineSource,'working');
  db.prepare('UPDATE roster_public_timetables SET content=json_remove(content,?)').run(path);
  const {daily}=read();
  assert.equal(daily.baselineSource,undefined);
  assert.equal(daily.baselineKnown,false);
  assert.deepEqual(daily.modified,before.modified);
});
test('meeting hours use frozen bells and block overlap with a later absence',t=>{
  const {sql,data}=school(t,{mode:'whole period',move:false},false);
  const day=data.days[monday];
  const person=day.staff[1];
  // P5 now starts at the former P6 bell. An absence for P5 blocks both.
  day.absences=[{id:'away',staff:day.staff[0].id,periods:'5',note:'private'}];
  writeRoster(sql,data);
  const {meeting,periodTimes,day:grid}=operationalTimetable(sql,monday,true);
  assert.equal(periodTimes[1],'07:30 to 08:00');
  const match=grid.staff.find(row=>row.name===day.staff[0].name);
  assert.deepEqual(meeting[match.id].busy,[5,6]);
  assert.deepEqual(meeting[match.id].free,[]);
  assert.deepEqual(meeting[grid.staff.find(row=>row.name===person.name).id].free,[]);
});
