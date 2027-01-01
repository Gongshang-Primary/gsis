import test from 'node:test';
import assert from 'node:assert/strict';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { dailyAssignments } from '../public/suite-absence-calendar.js';

const date='2099-01-05', later='2099-01-06';
function context(role='admin',visible=true) {
  const day=emptyDay(date), email='viewer@gsps.edu.sg';
  day.staff=['teacher','first','second'].map(id=>({id,name:id,group:'EO',available:'1-8',quota:'4'}));
  day.lessons=[{id:'one',periods:'2-4',className:'4A',subject:'Math',teachers:['teacher']}];
  day.absences=[{id:'away',staff:'teacher',periods:'2-4',note:'Private reason'}];
  const [a,b,c]=display(day);
  day.assignments=[{demandId:a.id,staffId:'first',origin:'manual'}];
  day.manualNoCover=[c.id];
  day.noCoverReasons={[c.id]:'Private reason'};
  const published=display(day);
  published.push({...b,id:'old',period:5});
  day.assignments[0].staffId='second';
  return {user:{role,email},data:{days:{[date]:day},published:{[date]:published},visibility:{[date]:visible},
    onDuty:{[later]:[email]}}};
}

test('daily assignment review counts outstanding work, no relief, changes and withdrawals independently',()=>{
  const ctx=context();
  const {draft,publication,unassigned,unpublished,removed,visible}=dailyAssignments(ctx,date);
  assert.equal(unassigned,1);
  assert.equal(unpublished,1);
  assert.equal(removed,1);
  assert.equal(visible,true);
  assert.deepEqual(draft.map(r=>[r.period,r.cover,r.status,r.publication]),[
    [2,'second','Covered','Unpublished'],[3,'','Unassigned','Published'],[4,'','No relief','Published']]);
  assert.equal(publication[0].cover,'first');
  assert.equal(publication.length,4);
  assert.doesNotMatch(JSON.stringify({draft,publication}),/Private reason|coverStaffId|@gsps/);
  assert.equal(ctx.data.days[date].assignments[0].staffId,'second');
});

test('only on duty or admin can inspect hidden publications, unpublished drafts or a missing timetable',()=>{
  for(const role of ['power','user']) {
    const ctx=context(role,false);
    assert.equal(dailyAssignments(ctx,date),null);
    ctx.data.onDuty[date]=[ctx.user.email];
    const result=dailyAssignments(ctx,date);
    assert.equal(result.draft[0].cover,'second');
    assert.equal(result.visible,false);
    assert.equal(result.publication[0].publication,'Hidden');
    assert.equal(result.unpublished,3);
    delete ctx.data.days[date];
    assert.equal(dailyAssignments(ctx,date).draft,null);
  }
});

test('off duty Power sees only public fields and never infers private details from an overbroad response',()=>{
  const ctx=context('power');
  const result=dailyAssignments(ctx,date);
  assert.equal(result.draft,null);
  assert.equal(result.publication[0].cover,'first');
  assert.equal(result.unassigned,undefined);
  assert.doesNotMatch(JSON.stringify(result),/second|absent|teacher|Private reason|No relief|origin|coverStaffId/);
  ctx.user.role='user';
  assert.equal(dailyAssignments(ctx,date),null);
});

test('single date brief review checks publication status and never borrows a neighbouring date',()=>{
  const ctx=context('power');
  delete ctx.data.visibility;
  ctx.data.reviewDate=date;
  ctx.rosterSummary={[date]:{published:true}};
  assert.equal(dailyAssignments(ctx,date).visible,true);
  assert.equal(dailyAssignments(ctx,later),null);
  ctx.rosterSummary[date].published=false;
  assert.equal(dailyAssignments(ctx,date),null);
  ctx.user.role='admin';
  assert.equal(dailyAssignments(ctx,date).publication[0].publication,'Hidden');
});

test('unavailable or mismatched timetable cannot be mistaken for zero open periods',()=>{
  const ctx=context();
  ctx.data.days[date].date=later;
  const result=dailyAssignments(ctx,date);
  assert.equal(result.draft,null);
  assert.equal(result.unassigned,undefined);
  assert.equal(result.publication[0].cover,'first');
  ctx.data.days[date].date=date;
  ctx.data.days[date].lessons[0].periods='broken';
  assert.equal(dailyAssignments(ctx,date).draft,null);
  assert.match(dailyAssignments(ctx,date).issue,/draft/i);
});

test('an inconsistent publication cannot relabel another date as the selected day',()=>{
  const ctx=context('power');
  ctx.data.published[date][0].date=later;
  assert.equal(dailyAssignments(ctx,date),null);
  ctx.user.role='admin';
  const review=dailyAssignments(ctx,date);
  assert.equal(review.publication,null);
  assert.match(review.issue,/publication/i);
});
