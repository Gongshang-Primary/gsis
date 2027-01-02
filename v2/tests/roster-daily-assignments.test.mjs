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

test('Range review includes both boundaries and rechecks duty on each day',()=>{
  const ctx=context('power');
  ctx.data.reviewDate=date;
  ctx.data.reviewUntil=later;
  ctx.data.days[later]={...ctx.data.days[date],date:later};
  assert.equal(dailyAssignments(ctx,date).draft,null);
  assert.equal(dailyAssignments(ctx,later).draft.length,3);
  assert.equal(dailyAssignments(ctx,'2099-01-07'),null);
  delete ctx.data.onDuty[later];
  assert.equal(dailyAssignments(ctx,later),null);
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

import {view} from '../server/suite-roster.mjs';
import {reconcileDuties} from '../public/suite-roster-policy.js';

test('shared classes and groups keep distinct labels in school review without disclosing member details',()=>{
  const ctx=context('power');
  const rows=ctx.data.published[date];
  rows[0].groupOnly=true;
  rows[1].members=[{className:'4A',teachers:['Private name']},
    {className:'4A',groupOnly:true,teacherId:'Private id'}];
  const shared=view(ctx.data,ctx.user);
  const result=dailyAssignments({...ctx,data:shared,rosterSummary:{[date]:{published:true}}},date);
  const expected=['TG 4A','4A + TG 4A','4A'];
  assert.deepEqual(result.publication.slice(0,3).map(r=>r.className),expected);
  assert.doesNotMatch(JSON.stringify(shared.published),/members|Private|coverStaffId|absent|teacherId/);
  const admin=dailyAssignments({...ctx,user:{role:'admin'}},date);
  assert.deepEqual(admin.publication.slice(0,3).map(r=>r.className),expected);
  ctx.data.days[date].lessons[0].groupOnly=true;
  assert.equal(dailyAssignments({...ctx,user:{role:'admin'}},date).draft[0].className,'TG 4A');
});

test('same name for different teaching groups still counts as a change to a duty',()=>{
  const original=context().data.published[date][0];
  for (const change of [{groupOnly:true},{members:[{className:'4A'},{className:'4A',groupOnly:true}]}])
    assert.equal(reconcileDuties([{...original,...change}],[original])('first').comparison,'Draft differs');
});

test('A lesson changed in both assignment and time counts once as unpublished. Separate changes stay visible.',async()=>{
  const {defaultPeriodStarts}=await import('../server/wa-roster.mjs');
  const {schoolInterval}=await import('../public/roster-period-time.js');
  const ctx=context();
  ctx.issuedByDate={[date]:Array.from({length:17},(_,i)=>schoolInterval(defaultPeriodStarts,i))};
  ctx.periodStarts={...defaultPeriodStarts,3:'08:45'};
  const result=dailyAssignments(ctx,date);
  assert.equal(result.changedRows,1);
  assert.equal(result.changedTimes,2);
  assert.equal(result.unpublished,2);
  assert.equal(result.removed,1);
  assert.deepEqual(result.draft.map(r=>r.timeChange),['Changed','Changed','Unchanged']);
  assert.deepEqual(result.draft.map(r=>r.publication),['Unpublished','Unpublished','Published']);
  delete ctx.periodStarts;
  const unknown=dailyAssignments(ctx,date);
  assert.equal(unknown.draft[0].draftHours,'Unavailable');
  assert.equal(unknown.draft[0].timeChange,'Unknown');
  assert.equal(unknown.draft[0].issuedHours,'08:00 to 08:30');
});
