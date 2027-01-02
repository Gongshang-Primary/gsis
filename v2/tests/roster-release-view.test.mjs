import test from 'node:test';
import assert from 'node:assert/strict';
import {school} from './roster-morning-school.mjs';

const moveAgain=l=>l.subject==='Drama'?{...l,periods:'9'}:l;
function fixture(t) {
  const s=school(t);
  s.apply(s.move);
  s.absence();
  return s;
}

for (const change of ['Apply','account','attendance']) test('Daily Notify rechecks '+change+' even when cover stays the same',async t=>{
  const s=fixture(t);
  const {release}=await s.preview();
  if (change==='Apply') s.apply(moveAgain);
  if (change==='account') s.contact('move',{email:'other@gsps.edu.sg'});
  if (change==='attendance') s.absence('11');
  assert.throws(()=>s.publish(release),{status:409});
  assert.deepEqual(s.jobs(),[]);
  assert.deepEqual(s.read().archive,[]);
});

test('The link shows the issued timetable while a new Apply changes the operational grid',async t=>{
  const s=fixture(t);
  const {release}=await s.preview();
  s.publish(release);
  const view=()=>s.daily('both',{publication:release.id});
  const before=view();
  assert.equal(before.daily.modified.cells[3][0],'Drama');
  assert.equal(before.daily.modified.cells[4][0],'Math');
  assert.equal(before.daily.baseline.cells[2][0],'Drama');
  s.apply(moveAgain);
  assert.equal(s.daily('both').daily.modified.cells[9][0],'Drama');
  assert.deepEqual(view().daily,before.daily);
  assert.throws(()=>s.daily('both',{publication:crypto.randomUUID()}),{status:409});
  assert.throws(()=>s.daily('outsider',{publication:release.id}),{status:409});
  s.contact('both',{email:'moved@gsps.edu.sg'});
  assert.throws(view,{status:409});
  assert.throws(()=>s.daily('moved',{publication:release.id}),{status:409});
});

test('A planning draft neither invalidates the review nor changes the release. Hiding it denies the link.',async t=>{
  const s=fixture(t);
  const {release}=await s.preview();
  const open=s.plan('acquire',{version:s.plan('read').version});
  s.plan('save',{version:open.version,token:open.token,reviewedStarts:open.schoolPeriodStarts,lessons:open.lessons.map(moveAgain)});
  s.publish(release);
  const view=()=>s.daily('both',{publication:release.id});
  assert.equal(view().daily.modified.cells[3][0],'Drama');
  const data=s.read();
  data.visibility[view().daily.date]=false;
  s.write(data);
  assert.throws(view,{status:409});
});
