import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { operations, operationViews, queueWrites, publicLabel } from '../server/lord-operations.mjs';
import { commit, initialise } from '../server/equipment-db.mjs';

const user = { role:'admin', email:'operator@example.test' };
const id = crypto.randomUUID();
function fixture() {
  return {events:[],bookings:[{id,name:'Test cart',status:'Collected',date:'2026-12-30',
    items:[{name:'Tray',out:3,returned:1}],accessories:{styluses:{out:3,returned:0}}}]};
}
const cmd = (action,values) => ({reason:'Review in test',action,id,...values});
const run = (d,action,values) => operations(cmd(action,values),d,user,'overlord');

test('only an OVERLORD administrator may report or close a case', () => {
  const d = fixture();
  for (const role of ['user','power']) assert.throws(() =>
    operations(cmd('raiseIssue'),d,{role},'overlord'));
  assert.throws(() => operations(cmd('resolveIssue'),d,user,'lord'));
  assert.throws(() => run(d,'raiseIssue',{reason:'  '}));
  assert.throws(() => run(d,'forceClose',{scheduled:true}));
  assert.throws(() => run(d,'manualClose'));
  assert.equal(d.events.length,0);
  run(d,'raiseIssue');
  assert.throws(() => run(d,'raiseIssue'));
  run(d,'manualClose',{checked:true});
  const b=d.bookings[0];
  assert.equal(b.status,'Returned');
  assert.equal(b.items[0].returned,3);
  assert.equal(b.accessories.styluses.returned,3);
  assert.equal(b.issue,true);
  run(d,'resolveIssue');
  assert.equal(b.issue,false);
  assert.throws(()=>run(d,'resolveIssue'));
  assert.deepEqual(d.events.map(e=>e.action),['raiseIssue','manualClose','resolveIssue']);
});

test('automated and unverified returns never fabricate quantities', () => {
  for (const scheduled of [false,true]) {
    const d=fixture(), b=d.bookings[0];
    if(scheduled) operations(cmd('forceClose'),d,user,'overlord',true);
    else Object.assign(b,{status:'Returned',issue:true,unverifiedReturn:true});
    assert.equal(b.items[0].returned,1);
    assert.equal(b.issue,true);
    assert.throws(()=>run(d,'resolveIssue'));
    run(d,'resolveIssue',{checked:true});
    assert.equal(b.items[0].returned,3);
    assert.equal(b.accessories.styluses.returned,3);
    assert.ok(b.verifiedAt);
  }
});

async function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  const prepare = (q,params=[]) => ({
    bind:(...values)=>prepare(q,values),
    first:()=>sql.prepare(q).get(...params),
    all:()=>({results:sql.prepare(q).all(...params)}),
    execute:()=>{
      const stmt=sql.prepare(q);
      return stmt.columns().length ? {results:stmt.all(...params)} : {meta:stmt.run(...params)};
    },
  });
  const db = {prepare,batch:items=>{
    sql.exec('BEGIN');
    try {
      const result=items.map(i=>i.execute());
      sql.exec('COMMIT');
      return result;
    } catch(e) {
      sql.exec('ROLLBACK');
      throw e;
    }
  }};
  await initialise(db,{exec:()=>[]});
  const job=crypto.randomUUID();
  sql.prepare("INSERT INTO lord_outbox (id,booking,type,status,payload,filename) VALUES (?,?,'photo','review','private','tray.jpg')").run(job,id);
  const body=cmd('recoverJob',{job,type:'photo',checked:true,outcome:'queued'});
  return {db,sql,body};
}

test('job review is scoped to one booking and cannot replay or expose provider payload',async t=>{
  const {db,sql,body}=await setup(t), d=fixture();
  const other={...body,job:crypto.randomUUID()};
  assert.deepEqual(queueWrites(db,body,'untrusted'),[]);
  operations(other,d,user,'overlord');
  await assert.rejects(commit(db,'overlord',0,other,d),{status:409});
  assert.equal(sql.prepare('SELECT count(*) n FROM equipment_events').get().n,0);
  operations(body,d,user,'overlord');
  await commit(db,'overlord',0,body,d);
  assert.equal(sql.prepare('SELECT status FROM lord_outbox').get().status,'queued');
  await assert.rejects(commit(db,'overlord',1,body,d),{status:409});
  assert.equal(sql.prepare('SELECT count(*) n FROM equipment_events').get().n,1);
  for(const [role,app] of [['user','overlord'],['power','overlord'],['admin','lord']])
    assert.deepEqual(await operationViews(db,{}, {role},app),{});
  const result=await operationViews(db,{},user,'overlord');
  assert.equal(result.jobs[0].filename,'tray.jpg');
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('verified photo requires a Drive ID, preserved claims cannot be overwritten',async t=>{
  const {db,sql,body}=await setup(t), d=fixture();
  body.outcome='done';
  assert.throws(()=>operations(body,d,user,'overlord'));
  body.fileId='file_verified';
  operations(body,d,user,'overlord');
  sql.prepare("UPDATE lord_outbox SET status='claimed',claimed=?").run(Date.now());
  await assert.rejects(commit(db,'overlord',0,body,d),{status:409});
  sql.prepare("UPDATE lord_outbox SET claimed=0").run();
  await commit(db,'overlord',0,body,d);
  const row=sql.prepare('SELECT * FROM lord_outbox').get();
  assert.equal(row.status,'done');
  assert.equal(row.payload,null);
  assert.equal(row.fileId,'file_verified');
});

test('public display suppresses email and mobile shaped labels',()=>{
  assert.equal(publicLabel('Test 3G'),'Test 3G');
  assert.equal(publicLabel('test@example.test'),'');
  assert.equal(publicLabel('call 8123 4567'),'');
});

test('an ambiguous mail from a prior borrower cannot be replayed after an edit',async t=>{
  const {db,sql,body}=await setup(t), d=fixture();
  Object.assign(d.bookings[0],{status:'Booked',notificationRevision:2});
  sql.prepare("UPDATE lord_outbox SET type='mail',payload=?").run(JSON.stringify({noticeRevision:1}));
  const action={...body,type:'mail'};
  operations(action,d,user,'overlord');
  await assert.rejects(commit(db,'overlord',0,action,d),{status:409});
  assert.equal(sql.prepare('SELECT status FROM lord_outbox').get().status,'review');
  sql.prepare('UPDATE lord_outbox SET payload=?').run(JSON.stringify({noticeRevision:2}));
  await commit(db,'overlord',0,action,d);
  assert.equal(sql.prepare('SELECT status FROM lord_outbox').get().status,'queued');
});

test('legacy unverified returns without an open issue require verified administrator custody', () => {
  for (const flag of ['unverifiedClosure','unverifiedReturn']) {
    const d=fixture(), b=d.bookings[0];
    Object.assign(b,{status:'Returned',[flag]:true});
    const checked={checked:true};
    assert.throws(()=>operations(cmd('resolveIssue',checked),d,{role:'power'},'overlord'),/administrator/);
    assert.throws(()=>run(d,'resolveIssue'),/physical custody/);
    assert.throws(()=>run(d,'resolveIssue',{...checked,reason:' '}),/valid text/);
    assert.equal(d.events.length,0);
    assert.equal(b.items[0].returned,1);
    run(d,'resolveIssue',checked);
    assert.equal(b.unverifiedClosure,false);
    assert.equal(b.unverifiedReturn,false);
    assert.equal(b.items[0].returned,3);
    assert.equal(b.accessories.styluses.returned,3);
    assert.throws(()=>run(d,'resolveIssue',checked),/No open issue/);
    assert.equal(d.events.length,1);
    assert.equal(d.events[0].actor,user.email);
    assert.equal(d.events[0].at,b.verifiedAt);
    assert.match(d.events[0].detail,/Tray × 2 · styluses × 3 · Review in test/);
  }
});
