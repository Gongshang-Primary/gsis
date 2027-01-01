import test from 'node:test';
import assert from 'node:assert/strict';
import {reporter,pendingReceipt,pendingReceipts,clearReceipt} from '../public/roster-reports.js';
import {reportSubmitter} from '../public/suite-absence-calendar.js';

const email='teacher@gsps.edu.sg';
const entry={date:'2099-01-05',alias:'teacher',periods:[2],generalNote:'Private'};
function fixture(t,api) {
  const values=new Map();
  globalThis.sessionStorage={getItem:key=>values.get(key),removeItem:key=>values.delete(key),
    setItem:(key,value)=>values.set(key,value)};
  t.after(()=>delete globalThis.sessionStorage);
  const ctx={user:{email,role:'user'},revision:2,data:{absenceCalendar:[]},status(){}};
  const send=reporter(ctx,api);
  ctx.save=({absenceEntry})=>send(absenceEntry);
  return {ctx,values,send};
}
for(const status of [401,408,429,502]) test('HTTP '+status+' preserves the exact frozen command until a definitive receipt',async t=>{
  const sent=[];
  const {ctx,values}=fixture(t,async(action,body)=>{
    sent.push(structuredClone(body));
    if(sent.length===1) throw Object.assign(Error('Uncertain'),{status});
    return {revision:3,applied:3,rows:[]};
  });
  const submit=reportSubmitter(ctx);
  const request=structuredClone(entry);
  await assert.rejects(submit.save(request),/Save unconfirmed/);
  request.periods.push(3);
  assert.equal(submit.pending(),true);
  assert.equal(pendingReceipt(),sent[0].requestId);
  assert.doesNotMatch(JSON.stringify([...values]),/Private|teacher|@gsps/);
  await submit.retry();
  assert.deepEqual(sent[0],sent[1]);
  assert.equal(submit.pending(),false);
  assert.equal(ctx.lastReportReceipt.applied,3);
  assert.equal(values.size,0);
});

test('unrelated success, multiple unresolved saves and a later conflict clear only the matching references',async t=>{
  const sent=[];
  const {send,values}=fixture(t,async(action,body)=>{
    sent.push(body);
    if (body.absenceEntry.alias==='done') return {revision:3,applied:3,rows:[]};
    throw Object.assign(Error('Conflict'),{status:sent.length>3?409:408});
  });
  await assert.rejects(send(entry));
  await assert.rejects(send({...entry,alias:'other'}));
  await send({...entry,alias:'done'});
  assert.deepEqual(pendingReceipts(),sent.slice(0,2).map(body=>body.requestId));
  assert.equal(values.size,1);
  await assert.rejects(send(entry),{status:409});
  assert.equal(sent[3].requestId,sent[0].requestId);
  assert.deepEqual(pendingReceipts(),[sent[1].requestId]);
  clearReceipt(sent[1].requestId);
  assert.equal(pendingReceipt(),null);
});

test('an account change cannot replay an interrupted command or use a response that arrived late',async t=>{
  const sent=[];
  const {ctx,send}=fixture(t,async(action,body)=>{
    sent.push(body);
    ctx.user={...ctx.user,email:'other@gsps.edu.sg'};
    return {revision:3,applied:3,rows:[{generalNote:'Private'}]};
  });
  await assert.rejects(send(entry),{status:403});
  await assert.rejects(send(entry),{status:403});
  assert.equal(sent.length,1);
  assert.deepEqual(ctx.data.absenceCalendar,[]);
  assert.equal(ctx.lastReportReceipt,undefined);
  assert.equal(pendingReceipt(),sent[0].requestId);
});

test('a malformed reply keeps the original ID and an older response cannot replace a newer view',async t=>{
  const sent=[];
  const {ctx,send}=fixture(t,async(action,body)=>{
    sent.push(body);
    return sent.length===1 ? {revision:3,rows:[]} : {revision:3,applied:3,rows:[{id:'old'}]};
  });
  await assert.rejects(send(entry),/verified/);
  ctx.revision=7;
  ctx.data.absenceCalendar=[{id:'fresh'}];
  await send(entry);
  assert.equal(sent[0].requestId,sent[1].requestId);
  assert.deepEqual(ctx.data.absenceCalendar,[{id:'fresh'}]);
  assert.equal(ctx.revision,7);
});
