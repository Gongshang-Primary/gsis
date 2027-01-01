import test from 'node:test';
import assert from 'node:assert/strict';
import {instructionGroups} from '../public/report-review.js';
import {reportPayload} from '../public/roster-report-size.js';
import {reporter,pendingReceipt} from '../public/roster-reports.js';
import {reportSubmitter} from '../public/suite-absence-calendar.js';

const lesson={subject:'Math',className:'4A',venue:'Hall',id:'a',period:0};
const blocks=(lessons,notes=new Map())=>instructionGroups(lessons,notes).map(block=>block.map(l=>l.period));
test('adjacent instructions follow the reviewed teaching details across ids and Unicode forms',()=>{
  const lessons=Array.from({length:17},(_,period)=>({...lesson,period,id:'new'+period,
    subject:period%2?' ＭＡＴＨ ':lesson.subject,venue:period%2?' hall ':'Hall'}));
  assert.deepEqual(blocks(lessons),[lessons.map(l=>l.period)]);
  assert.deepEqual(blocks([{...lesson,subject:'.'},{...lesson,subject:'',period:1}]),[[0,1]]);
  assert.deepEqual(blocks(lessons,new Map([[0,'Private'],[1,'Private'],[2,'Different']])).map(b=>b.length),[2,1,14]);
});
test('never combine separate lessons across gaps, venues, team or group changes',()=>{
  const a={className:'4A'},b={className:'4B'};
  for (const [from,to] of [
    [{},{venue:'Studio'}],[{},{className:'4B'}],[{},{groupOnly:true}],[{},{groupName:'CL1'}],
    [{},{shared:true}],[{teamIndex:1},{teamIndex:2}],[{teamIndex:0},{}],
    [{members:[a,b]},{members:[b,a]}],[{members:[a]},{members:[a,a]}],
    [{className:'4A · CL1, CL2'},{className:'4A · CL1, CL3'}],
    [{members:[a]},{members:[{...a,groupOnly:true}]}],
  ]) assert.deepEqual(blocks([{...lesson,...from},{...lesson,...to,period:1}]),[[0],[1]]);
  assert.deepEqual(blocks([lesson,{...lesson,period:2}]),[[0],[2]]);
});

test('report cap checks the exact receipt with escapes, previous rows and both size limits',()=>{
  for (const [input,max] of [[{},4096],[{plan:[]},524288],[{id:'a',generalNote:''},524288]]) {
    const req={revision:33,absenceEntry:{...input,note:'"\n'},before:{id:'a'}};
    const available=max-reportPayload(req).length;
    req.absenceEntry.note+='a'.repeat(available);
    assert.equal(reportPayload(req).length,max);
    req.before.extra='x';
    assert.equal(reportPayload(req),null);
  }
});
test('an oversized batch stays editable and has no unconfirmed save or remote effect',async()=>{
  const ctx={user:{email:'teacher@gsps.edu.sg',role:'user'},data:{},revision:22};
  let calls=0;
  const send=reporter(ctx,async()=>{calls++;});
  ctx.save=({absenceEntry})=>send(absenceEntry);
  const form=reportSubmitter(ctx);
  const plan=Array.from({length:1050},()=>({text:'X'.repeat(500)}));
  await assert.rejects(form.save({date:'2099-02-02',plan}),/Report too large.*Nothing was sent/);
  assert.equal(form.pending(),false);
  assert.equal(pendingReceipt(),null);
  assert.equal(calls,0);
});
