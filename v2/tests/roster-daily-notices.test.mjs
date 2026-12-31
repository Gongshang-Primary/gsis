import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setupDispatch, changeNotices, whatsapp, dispatch } from '../server/wa.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

// No provider or school data. Every job remains in the in-memory queue.
const date = '2096-01-04', email = 'duty@gsps.edu.sg';
const person = (id, period, group = '3A') => ({
  period, className:group, subject:'Art', venue:'Hall', cover:id.toUpperCase(), coverStaffId:id,
});
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  db.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT); CREATE TABLE publications(data TEXT)');
  for (const [i,id] of ['a','b','c','x'].entries()) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',
    id,JSON.stringify({email:id+'@gsps.edu.sg',directoryName:id.toUpperCase(),mobile:'8000000'+i}));
  const transactionSync = fn => {
    db.exec('BEGIN');
    try { const r=fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const school = { sql, env:{ WHATSAPP_ACCESS_TOKEN:'fixture' }, suite:{role:()=> 'user'},
    ctx:{storage:{transactionSync}}, async scheduleExpiry() {} };
  const call = (operation='dailyNotices', values={}, actor=email) =>
    whatsapp(school,{role:'user',email:actor},{operation,expectedActor:actor,date,...values},()=>assert.fail('No provider calls'));
  const enable = () => db.exec('UPDATE wa_settings SET enabled=1');
  const jobs = () => sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'").map(r=>JSON.parse(r.payload));
  let state = {};
  function publish(rows, visible=true) {
    const id=crypto.randomUUID();
    const next={ days:{[date]:emptyDay(date)},onDuty:{[date]:[email]},visibility:{[date]:visible},
      published:{[date]:rows},archive:[...(state.archive||[]),{id,date,at:new Date().toISOString(),rows}] };
    transactionSync(()=>{
      writeRoster(sql,next);
      changeNotices(sql,'roster',next,state,email,next.archive.length);
    });
    state=next;
    return id;
  }
  const drain = async () => {
    const sent = [];
    school.lastNoticeTick = Math.floor(Date.now()/60000);
    await dispatch(school, async (url, options) => {
      sent.push(JSON.parse(options.body).to);
      return Response.json({messages:[{id:crypto.randomUUID()}]});
    });
    return sent;
  };
  return {publish,enable,jobs,call,db,sql,drain};
}
const command = ({publication,messages}) => ({
  publication,requestId:crypto.randomUUID(),reviews:messages.flatMap(item=>item.review?[item.review]:[]),
});

test('Daily Notify compares only visible duties, including a teacher with all cover removed',async t=>{
  const {publish,enable,jobs,call} = fixture(t);
  publish([person('a',2),person('c',4)]);
  publish([person('x',1,'PRIVATE')],false);
  await assert.rejects(call(),{status:409});
  publish([person('b',2),person('c',4)]);
  enable();
  await assert.rejects(call('dailyNotices',{},'other@gsps.edu.sg'),{status:403});
  const review = await call(), batch=command(review);
  assert.equal(review.knownRelease,true);
  assert.doesNotMatch(JSON.stringify(review),/PRIVATE|8000000/);
  assert.deepEqual(batch.reviews.map(r=>r.staff).sort(),['a','b']);
  assert.match(batch.reviews.find(r=>r.staff==='a').summary,/Cancelled P2/);
  assert.equal(review.messages.find(r=>r.id==='a').periods.length,0);
  assert.equal(review.messages.find(r=>r.id==='c').review,undefined);
  await assert.rejects(call('dailyBatch',{...batch,reviews:batch.reviews.slice(1)}),{status:409});
  assert.equal(jobs().length,0);
  assert.deepEqual(await call('dailyBatch',batch),{queued:2});
  await assert.rejects(call('dailyBatch',batch),{status:409});
  assert.equal(command(await call()).reviews.length,0);
  assert.equal(jobs().length,2);
  assert.equal(jobs().find(j=>j.recipient.id==='a').templateKey,'relief_updated');
  assert.doesNotMatch(JSON.stringify(jobs()),/PRIVATE/);
});

test('Delivery, acknowledgements, contacts, authority and changed publication are rechecked as a batch',async t=>{
  const {publish,enable,jobs,call,db,sql}=fixture(t);
  const publication=publish([person('a',1),person('b',2)]);
  enable();
  const batch=command(await call());
  assert.equal(batch.reviews.length,2);
  await assert.rejects(call('dailyBatch',batch,'other@gsps.edu.sg'),{status:403});
  sql.exec('INSERT INTO wa_ack VALUES(?,?,?)',publication,'a',1);
  await assert.rejects(call('dailyBatch',batch),{status:409});
  db.exec('DELETE FROM wa_ack');
  db.exec("CREATE TRIGGER unavailable BEFORE INSERT ON wa_jobs WHEN NEW.recipient LIKE '%0001' BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  await assert.rejects(call('dailyBatch',batch),/storage unavailable/);
  assert.equal(jobs().length,0);
  db.exec('DROP TRIGGER unavailable');
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','90000001') WHERE staff='b'");
  await assert.rejects(call('dailyBatch',batch),{status:409});
  const changed=command(await call());
  publish([person('a',1),person('b',2)]);
  await assert.rejects(call('dailyBatch',changed),{status:409});
  assert.equal(jobs().length,0);
});

test('Automatic dispatch excludes an intermediate hidden roster and blocks bulk duplicates',async t=>{
  const {publish,enable,jobs,call,db}=fixture(t);
  publish([person('a',1)]);
  publish([person('x',2,'PRIVATE')],false);
  enable();
  publish([person('b',4)]);
  assert.deepEqual(jobs().map(j=>j.recipient.id).sort(),['a','b']);
  assert.doesNotMatch(JSON.stringify(jobs()),/PRIVATE/);
  db.exec("UPDATE wa_jobs SET status='uncertain'");
  const review=await call();
  assert.equal(command(review).reviews.length,0);
  assert.ok(review.messages.every(row=>!row.canSend));
});

test('Older snapshots without visibility evidence only allow individual review',async t=>{
  const {publish,enable,call,db}=fixture(t);
  publish([person('a',1)]);
  db.exec('DELETE FROM roster_visible_prior');
  enable();
  const view=await call();
  assert.equal(view.knownRelease,false);
  assert.equal(command(view).reviews.length,0);
  assert.equal(view.messages[0].canSend,true);
});

test('Queue survives an unrelated release, including the last cancellation, and a late acknowledgement stops dispatch',async t=>{
  const {publish,enable,call,drain,sql}=fixture(t);
  publish([person('b',2)]);
  publish([person('a',2),person('c',3)]);
  enable();
  const batch=command(await call());
  assert.equal(batch.reviews.length,3);
  await call('dailyBatch',batch);
  const next=publish([person('a',2),person('c',3)]);
  const carried = (await call()).messages;
  assert.equal(carried.find(r=>r.id==='b').status,'queued');
  assert.ok(carried.every(r=>!r.canSend));
  sql.exec('INSERT INTO wa_ack VALUES(?,?,?)',next,'c',1);
  assert.deepEqual((await drain()).sort(),['6580000000','6580000001']);
});

test('A replacement assignment invalidates a pending cancellation and a same suffix phone change requires new review',async t=>{
  const {publish,enable,call,drain,sql}=fixture(t);
  publish([person('a',2)]);
  publish([]);
  enable();
  const first=await call();
  const item=first.messages[0];
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','90000000') WHERE staff='a'");
  await assert.rejects(call('dailySend',{publication:first.publication,staff:item.id,status:item.status,recipient:item.recipient,
    reviewId:item.reviewId,requestId:crypto.randomUUID()}),{status:409});
  await assert.rejects(call('dailyBatch',command(first)),{status:409});
  await call('dailyBatch',command(await call()));
  publish([person('a',3)]);
  assert.deepEqual(await drain(),['6590000000']);
  assert.equal(sql.exec("SELECT count(*) n FROM wa_jobs WHERE status='cancelled'")[0].n,1);
});
