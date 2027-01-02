import test from 'node:test';
import assert from 'node:assert/strict';
import {at,date,school} from './roster-morning-school.mjs';
import {dispatch} from '../server/wa.mjs';

const desired=['both','cover','move'];
const names=preview=>preview.messages.map(row=>row.name.replace('Fixture ','')).sort();
const summary=(preview,id)=>preview.messages.find(row=>row.name==='Fixture '+id)?.summary;
const original=s=>s.apply(l=>({...l,periods:({Drama:'2',Art:'6',Music:'10'})[l.subject] || l.periods}));
const quiet=s=>s.publish({noticeMode:'quiet',id:crypto.randomUUID()});

function clearCover(s,periods) {
  const data=s.read(),day=data.days[date];
  day.assignments=[];
  day.absences=day.absences.filter(a=>!['away','both'].includes(a.staff));
  if (periods) day.absences.push({id:'bb',staff:'both',periods});
  s.write(data);
}

function setup(t,options={}) {
  const s=school(t,options);
  const sent=[];
  async function tick(outcome='ok') {
    // Exercise the real dispatcher without starting unrelated scheduled reports.
    s.service.lastNoticeTick=Math.floor(Date.now()/60000);
    const pending=new Map(s.jobs().map(job=>[job.recipient.mobile,job.recipient.id]));
    const before=sent.length;
    await dispatch(s.service,async(_url,init)=>{
      const payload=JSON.parse(init.body);
      sent.push({id:pending.get(payload.to),template:payload.template.name,payload});
      if (outcome==='uncertain') throw Error('Simulated lost response');
      if (outcome==='rejected') return Response.json({error:{message:'Fixture'}},{status:400});
      return Response.json({messages:[{id:'fake-'+sent.length}]});
    });
    assert.equal(globalThis.fetch.mock.callCount(),0);
    return sent.slice(before).map(m=>m.id).sort();
  }
  async function release(mode='changed') {
    const preview=await s.preview(undefined,mode);
    s.publish(preview.release);
    return preview;
  }
  const states=()=>s.sql.exec('SELECT status FROM wa_jobs ORDER BY rowid').map(r=>r.status);
  s.apply(s.move);
  s.absence(options.skip,options.cover);
  return {...s,release,tick,sent,states};
}

test('Dispatch sends one notice per teacher. Acceptance and personal acknowledgment are independent',async t=>{
  const s=setup(t),p=await s.release();
  assert.deepEqual(names(p),desired);
  assert.deepEqual(await s.tick(),desired);
  assert.equal(s.own('move').acknowledged,false);
  assert.equal(s.sent.find(m=>m.id==='both').template,'gsis_timetable_updated_v1');
  assert.doesNotMatch(JSON.stringify(s.sent),/Private instruction|Private reason|@gsps/);
  await s.ack('move',p.release.id);
  assert.equal(s.own('move').acknowledged,true);
  assert.deepEqual(names(await s.release('all')),[]);
  assert.deepEqual(await s.tick(),[]);
});

test('Acknowledging before dispatch suppresses only that recipient',async t=>{
  const s=setup(t),p=await s.release();
  await s.ack('move',p.release.id);
  assert.deepEqual(await s.tick(),['both','cover']);
});

test('Changing an account or sharing a number stops pending jobs at dispatch',async t=>{
  const s=setup(t);
  await s.release();
  s.contact('move',{email:'replacement@gsps.edu.sg'});
  s.contact('both',{mobile:'8000004'});
  assert.deepEqual(await s.tick(),['cover']);
});

test('Including missed notices cannot duplicate a pending timetable notice',async t=>{
  const s=setup(t);
  await s.release();
  await s.release('all');
  assert.deepEqual(await s.tick(),desired);
});

test('A pending correction is sent once across an unchanged third release',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  original(s);
  const p=await s.release();
  assert.match(summary(p,'both'),/Restored P2.*Relief P4/);
  await s.release();
  assert.deepEqual(await s.tick(),['both','move']);
  assert.deepEqual(names(await s.release('all')),[]);
});

test('Restoring the timetable before dispatch preserves only the current relief',async t=>{
  const s=setup(t);
  await s.release();
  original(s);
  const p=await s.release();
  assert.match(summary(p,'both'),/P4/);
  assert.doesNotMatch(summary(p,'both'),/P2|P3/);
  assert.deepEqual(await s.tick(),['both','cover']);
});

test('With timetable notices off, existing relief still dispatches',async t=>{
  const s=setup(t);
  s.category(false);
  const p=await s.release();
  assert.match(p.skipped.find(m=>m.name==='Fixture move')?.reason || '',/off|disabled/i);
  assert.deepEqual(await s.tick(),['both','cover']);
  assert.equal(s.sent.find(m=>m.id==='both').template,'gsis_relief_assignment_v1');
});

test('Apply alone sends nothing. A release with no relief reaches only the affected teachers',async t=>{
  const s=setup(t,{cover:false});
  assert.deepEqual(await s.tick(),[]);
  await s.release();
  assert.deepEqual(await s.tick(),['both','move']);
});

test('Enabling a category again does not revive its cancelled jobs',async t=>{
  const s=setup(t);
  await s.release();
  s.category(false);
  s.category(true);
  assert.deepEqual(await s.tick(),['cover']);
});

test('A lost response to the reviewed daily batch cannot enqueue a duplicate after a quiet publication',async t=>{
  const s=setup(t);
  quiet(s);
  const p=await s.call('dailyNotices');
  const reviews=p.messages.map(m=>m.review).filter(Boolean);
  assert.equal(reviews.length,3);
  const input={reviews,publication:p.publication,requestId:crypto.randomUUID()};
  await s.call('dailyBatch',input);
  await assert.rejects(s.call('dailyBatch',input),{status:409});
  assert.deepEqual(await s.tick(),desired);
});

test('An uncertain submission holds later changes and manual sends',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick('uncertain');
  assert.deepEqual(s.states(),desired.map(()=>'uncertain'));
  original(s);
  assert.deepEqual(names(await s.release('all')),[]);
  assert.deepEqual(await s.tick(),[]);
  assert.ok((await s.call('dailyNotices')).messages.every(m=>m.canSend===false));
});

test('A rejected timetable submission cannot be retried through Include missed notices',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick('rejected');
  assert.deepEqual(s.states(),desired.map(()=>'rejected'));
  await s.release('all');
  assert.deepEqual(await s.tick(),[]);
});

test('The promise of a timetable for today expires at midnight',async t=>{
  const s=setup(t);
  await s.release();
  t.mock.timers.setTime(at('00:00','2027-01-05'));
  assert.deepEqual(await s.tick(),[]);
});

for (const sent of [true,false]) test('Morning scope remains distinct from earlier relief '+(sent?'accepted':'pending'),async t=>{
  const s=setup(t,{day:'2027-01-03',clock:'16:00'});
  await s.release();
  if (sent) await s.tick();
  t.mock.timers.setTime(at());
  await s.release();
  const start=s.sent.length;
  const current=await s.tick();
  assert.deepEqual(current.filter(id=>id==='both'),['both']);
  assert.equal(s.sent.slice(start).find(m=>m.id==='both').template,'gsis_timetable_updated_v1');
});

test('A queued cancellation remains current through an unchanged release',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  clearCover(s);
  const p=await s.release();
  assert.match(summary(p,'both'),/Relief cancelled P4/);
  await s.release();
  assert.deepEqual(await s.tick(),['both','cover']);
});

test('A later correction includes periods the teacher missed in a partial notice',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  clearCover(s,'3');
  const interim=await s.release();
  assert.doesNotMatch(summary(interim,'both'),/P3/);
  await s.tick();
  clearCover(s);
  original(s);
  assert.match(summary(await s.release(),'both'),/Restored P3/);
});

test('Missing Apply links give the officer a review warning and never route by name',async t=>{
  const s=setup(t);
  s.sql.exec("DELETE FROM stapler_grid_accounts WHERE staff='move'");
  const p=await s.release();
  assert.ok(!names(p).includes('move'));
  assert.ok(p.skipped.some(m=>m.name==='Fixture move' && /link|account|compare/i.test(m.reason)));
});

test('A quiet interim release cannot erase an owed correction for a teacher still on relief',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  original(s);
  quiet(s);
  await s.release();
  assert.deepEqual(await s.tick(),['both','move']);
});

test('A relief receipt alone cannot stand in for previously disabled timetable material',async t=>{
  const s=setup(t);
  s.category(false);
  await s.release();
  assert.deepEqual(await s.tick(),['both','cover']);
  s.category(true);
  await s.release('all');
  assert.deepEqual(await s.tick(),['both','move']);
});

for (const mode of ['pending','quiet','disabled']) test('Daily Notify cannot resend accepted material after an intervening release was '+mode,async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  if (mode==='disabled') s.category(false);
  else s.apply(l=>({...l,periods:({Drama:'2',Art:'6'})[l.subject] || l.periods}));
  if (mode==='quiet') quiet(s);
  else await s.release();
  if (mode==='disabled') s.category(true);
  else s.apply(s.move);
  assert.deepEqual(names(await s.release()),[]);
  const daily=await s.call('dailyNotices');
  for (const id of ['move','both']) {
    const row=daily.messages.find(m=>m.id===id);
    assert.equal(row.canSend,false);
    assert.equal(row.review,undefined);
  }
  assert.deepEqual(await s.tick(),[]);
});
test('A current timetable receipt preserves the separate cancellation of the last relief period',async t=>{
  const {ownCancellations}=await import('../server/roster-cancellations.mjs');
  const {contacts}=await import('../server/wa-directory.mjs');
  const s=setup(t);
  await s.release();
  await s.tick();
  clearCover(s);
  for (let step=0;step<2;step++) {
    await s.release();
    await s.tick();
    assert.equal(s.own('both').timetableChanged,true);
    for (const [id,period] of [['both',4],['cover',5]]) {
      const result=ownCancellations(s.sql,s.read(),s.who(id).email,contacts(s.sql));
      assert.deepEqual(result[date].removed.map(r=>r.period),[period]);
    }
  }
});

import {settleReceipt} from '../server/wa-inbox.mjs';

test('A late failure after an unchanged release permits reviewed manual recovery only',async t=>{
  const s=setup(t);
  await s.release();
  await s.tick();
  await s.release();
  for (const row of s.sql.exec("SELECT receipt FROM wa_jobs WHERE status='accepted'")) {
    s.sql.exec("INSERT INTO wa_receipts(receipt,rank,status,detail,at) VALUES(?,2,'failed','Offline',?)",row.receipt,Date.now());
    settleReceipt(s.sql,row.receipt);
  }
  const daily=await s.call('dailyNotices');
  assert.deepEqual(daily.messages.map(m=>m.id).sort(),desired);
  for (const row of daily.messages) {
    assert.equal(row.status,'failed');
    assert.equal(row.canSend,true);
    assert.equal(row.review,undefined);
  }
  const {id:staff,reviewId,recipient,status}=daily.messages.find(row=>row.id==='move');
  const body={staff,reviewId,recipient,status,publication:daily.publication,requestId:crypto.randomUUID()};
  await s.call('dailySend',body);
  await assert.rejects(s.call('dailySend',body),{status:409});
  assert.deepEqual(await s.tick(),['move']);
});
