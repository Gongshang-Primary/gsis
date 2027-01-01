import test from 'node:test';
import assert from 'node:assert/strict';
import {instructionGroups} from '../public/report-review.js';
import {lessonDetails,savedLessonLabel} from '../public/roster-arrangements.js';
import {reportPayload,reportReceipt} from '../public/roster-report-size.js';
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

test('a rejected receipt leaves the draft editable and the next smaller save gets a fresh request',async()=>{
  const ctx={user:{email:'teacher@gsps.edu.sg',role:'user'},data:{},revision:1,status(){}};
  const sent=[];
  const deliver=reporter(ctx,async(path,command)=>{
    sent.push(command);
    if(sent.length===1) throw Object.assign(Error('Nothing was saved for any teacher or date.'),{status:413});
    return {applied:2,revision:2,rows:[]};
  });
  ctx.save=({absenceEntry})=>deliver(absenceEntry);
  const form=reportSubmitter(ctx);
  const draft={date:'2099-02-02',alias:'teacher',periods:[3],generalNote:'Private'};
  await assert.rejects(form.save(draft),{status:413});
  assert.equal(form.pending(),false);
  assert.equal(pendingReceipt(),null);
  assert.deepEqual(draft,sent[0].absenceEntry);
  await form.save({...draft,generalNote:'New'});
  assert.notEqual(sent[0].requestId,sent[1].requestId);
  assert.equal(pendingReceipt(),null);
});

test('preflight measures escaped receipt bytes as well as request characters before sending',async()=>{
  const ctx={user:{email:'teacher@gsps.edu.sg',role:'user'},data:{},revision:1,status(){}};
  let calls=0;
  const deliver=reporter(ctx,async()=>{calls++;});
  ctx.save=({absenceEntry})=>deliver(absenceEntry);
  const form=reportSubmitter(ctx);
  const draft={date:'2099-02-02',plan:Array.from({length:1010},()=>({text:'課'.repeat(500)}))};
  assert.ok(reportPayload({revision:1,absenceEntry:draft}));
  await assert.rejects(form.save(draft),e=>e.status===413 && /Nothing was sent/.test(e.message));
  assert.equal(calls,0);
  assert.equal(form.pending(),false);
  assert.equal(pendingReceipt(),null);
});

test('the receipt limit includes multibyte text, escaped request characters and the resulting rows',()=>{
  const payload='警告\n"\\📝';
  const empty=reportReceipt(payload,[{note:''}]);
  const remaining=1500000-Buffer.byteLength(empty);
  const close=reportReceipt(payload,[{note:'x'.repeat(remaining)}]);
  assert.equal(Buffer.byteLength(close),1500000);
  assert.equal(reportReceipt(payload,[{note:'x'.repeat(remaining+1)}]),null);
});

test('incremental receipt encoding preserves exact history and stops before expanding every common note',()=>{
  const payload='[1,{"note":"課📚"},null]';
  for (const expected of [[],[{text:'\r\n"\\'}],[{text:'📚'},{note:'課'.repeat(8000)}]])
    assert.equal(reportReceipt(payload,expected),JSON.stringify({payload,expected}));
  const rows=Array.from({length:366},()=>({generalNote:'\u0001'.repeat(8000)}));
  Object.defineProperty(rows.at(-1),'unreachable',{enumerable:true,get(){throw Error('Late expansion');}});
  assert.equal(reportReceipt(payload,rows),null);
});

test('saved details respect original classes, named groups, shared membership and missing evidence',()=>{
  const label=lesson=>savedLessonLabel(lessonDetails(lesson));
  assert.equal(label({...lesson,groupName:'Red'}),'Math · Class 4A · TG Red · Venue Hall');
  assert.equal(label({...lesson,className:'4A · Red, Blue'}),'Math · Class 4A · TG Red, Blue · Venue Hall');
  assert.equal(label({...lesson,className:'CL1',groupOnly:true}),'Math · TG CL1 · Venue Hall');
  assert.equal(label({...lesson,members:[{className:'4A · Blue'},{className:'4A',groupOnly:true}]}),
    'Math · Class 4A · TG Blue + TG 4A · Venue Hall');
  for(const details of [null,{},[],['Math','4A','Hall'],['Math','4A','Hall','','[null]'],
      ['Math','4A','Hall','','Mixed'],['Math','4A','Hall','','[["4A","true"]]']])
    assert.equal(savedLessonLabel(details),'Original lesson details unavailable');
});
