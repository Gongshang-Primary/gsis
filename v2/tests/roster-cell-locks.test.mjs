import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool,admin,date,duty,provider,colleague } from './roster-default-school.mjs';
import { schedule } from '../public/suite-roster-policy.js';
import { suiteRequest } from '../server/suite.mjs';
import { rosterSocket, releaseSocket, refreshCellLocks } from '../server/roster-cell-locks.mjs';

function room(t) {
  const f=defaultSchool(t,{required:'1-2'});
  const second={role:'user',email:'secondofficer@gsps.edu.sg'};
  f.send({onDuty:{[date]:[duty.email,second.email]}});
  const ids=schedule(f.read().days[date]).demands.map(d=>d.id);
  const sockets=[], users=new Map(), broadcast=[];
  const server={...f,
    activeSocket:s=>s.expires>Date.now(),
    lookupSession:id=>users.get(id),
    entryRole:email=>f.suite.role('roster',email),
    rosterChanged:rev=>broadcast.push(rev),
    scheduleExpiry:async()=>{},
    ctx:{getWebSockets:tag=>sockets.filter(w=>w.data.module===tag),storage:{transactionSync(fn) {
      f.sql.exec('BEGIN');
      try {const result=fn();f.sql.exec('COMMIT');return result;}
      catch(error) {f.sql.exec('ROLLBACK');throw error;}
    }}}};
  function connect(user,module='roster') {
    const sessionId=crypto.randomUUID(),sent=[];
    users.set(sessionId,user);
    const ws={
      readyState:1,sent,sessionId,user,
      data:{module,sessionId,email:user.email,role:user.role,expires:Date.now()+600000},
      send:v=>sent.push(JSON.parse(v)),
      close:()=>{ws.readyState=3;},
      serializeAttachment:v=>{ws.data=structuredClone(v);},
      deserializeAttachment:()=>structuredClone(ws.data),
      latest:type=>sent.findLast(m=>m.type===type),
      action:(action,values={})=>rosterSocket(server,ws,JSON.stringify({type:'cell',action,date,...values})),
      lock:async(demandId=ids[0])=>{
        const id=crypto.randomUUID();
        await ws.action('acquire',{id,demandId});
        return {date,demandId,id,staffId:provider,action:'assign'};
      },
      post:async(data,revision)=>{
        const body={data,expectedActor:user.email,expectedRole:user.role,revision};
        const res=await suiteRequest(server,new Request('https://roster.test/api/save',{method:'POST',body:JSON.stringify(body)}),
          {user,sessionId},'roster','save');
        return {code:res.status,content:await res.json()};
      },
    };
    sockets.push(ws);
    return ws;
  }
  return {...f,server,connect,second,ids,users,broadcast};
}

test('date subscribers see the editor name but no access key, private notes or other date',async t=>{
  const f=room(t),a=f.connect(duty),b=f.connect(f.second),c=f.connect(colleague),d=f.connect(admin);
  await b.action('watch');
  await c.action('watch');
  await d.action('watch',{date:'2027-01-05'});
  const x=await a.lock();
  assert.equal(a.latest('cellReply').ok,true);
  assert.equal(a.latest('cellReply').id,x.id);
  assert.deepEqual(b.latest('cellLocks').locks.map(l=>[l.demandId,l.editor]),[[f.ids[0],'duty']]);
  assert.ok(!JSON.stringify(b.sent).includes(x.id));
  assert.doesNotMatch(JSON.stringify(b.sent),/@|staffB|reason|note|sessionId/);
  assert.equal(c.latest('cellLocks'),undefined);
  assert.ok(!d.sent.some(m=>m.locks?.length));
  const other=await b.lock();
  assert.equal(b.latest('cellReply').ok,false);
  assert.equal(b.latest('cellReply').id,other.id);
  assert.equal(a.latest('cellLocks').locks.length,1);
  await b.action('release',{id:x.id});
  assert.equal(a.latest('cellLocks').locks.length,1);
  await a.action('release',{id:x.id});
  assert.deepEqual(b.latest('cellLocks').locks,[]);
});

test('two actual duty officers and two disjoint cells commit from one revision then replay exactly',async t=>{
  const f=room(t),a=f.connect(duty),b=f.connect(f.second);
  const r=f.state().revision;
  const first=await a.lock(),second=await b.lock(f.ids[1]);
  assert.equal(b.latest('cellLocks').locks.length,2);
  const otherTab=f.connect(duty);
  assert.equal((await otherTab.post({manualCell:first},r)).code,409);
  const one=await a.post({manualCell:first},r);
  assert.equal(one.code,200,JSON.stringify(one.content));
  assert.equal(b.latest('cellLocks').locks.length,1);
  assert.equal(b.latest('cellSaved').change.id,first.id);
  assert.equal(otherTab.latest('cellSaved'),undefined);
  const two=await b.post({manualCell:second},r);
  assert.equal(two.code,200);
  assert.equal(two.content.changes.length,2);
  assert.equal(two.content.revision,r+2);
  assert.deepEqual(a.latest('cellLocks').locks,[]);
  const repeat=await a.post({manualCell:first},r);
  assert.equal(repeat.code,200);
  assert.equal(repeat.content.replay,true);
  assert.deepEqual(repeat.content.manualReceipt,one.content.manualReceipt);
  assert.deepEqual(f.broadcast,[r+1,r+2]);
});

test('rename of the same socket lock, delayed release, renewal, expiry and disconnect',async t=>{
  const f=room(t),a=f.connect(duty),b=f.connect(f.second);
  const first=await a.lock();
  const next=await a.lock(f.ids[1]);
  await b.action('watch');
  await a.action('release',{id:first.id});
  assert.equal(b.latest('cellLocks').locks[0].demandId,next.demandId);
  t.mock.timers.tick(10000);
  await a.action('renew',{id:next.id});
  t.mock.timers.tick(9000);
  refreshCellLocks(f.server);
  assert.equal(b.latest('cellLocks').locks.length,1);
  t.mock.timers.tick(6100);
  refreshCellLocks(f.server);
  assert.deepEqual(b.latest('cellLocks').locks,[]);
  const revision=f.state().revision;
  assert.equal((await a.post({manualCell:next},revision)).code,409);
  await b.lock();
  releaseSocket(f.server,b);
  assert.deepEqual(a.latest('cellLocks').locks,[]);
  assert.equal(f.state().revision,revision);
});

test('invalid lesson, revoked duty and expired sessions cannot hold or watch',async t=>{
  const f=room(t),a=f.connect(duty),b=f.connect(f.second);
  await b.action('watch');
  await a.lock('absent_lesson');
  assert.equal(a.latest('cellReply').ok,false);
  const cell=await a.lock();
  f.send({onDuty:{[date]:[f.second.email]}});
  refreshCellLocks(f.server);
  assert.deepEqual(b.latest('cellLocks').locks,[]);
  assert.equal((await a.post({manualCell:cell},f.state().revision)).code,403);
  const prior=a.sent.length;
  await b.lock();
  assert.equal(a.sent.length,prior);
  f.users.delete(b.sessionId);
  refreshCellLocks(f.server);
  assert.equal(b.readyState,3);
});

test('a stale whole draft cannot alter a locked choice, including on the same account',async t=>{
  const f=room(t),a=f.connect(duty),b=f.connect(admin);
  const ctx=f.state(admin);
  await a.lock();
  ctx.data.days[date].assignments.push({demandId:f.ids[0],staffId:provider,origin:'manual'});
  assert.equal((await b.post(ctx.data,ctx.revision)).code,409);
  assert.equal(f.state().revision,ctx.revision);
});
test('STAPLER cannot retire a duty being edited but can change another lesson',async t=>{
  const f=room(t), officer=f.connect(duty), manager=f.connect(admin);
  const revision=f.state().revision;
  const action=(action,body)=>f.suite.run('roster','stapler',admin,{
    expectedActor:admin.email,expectedRole:admin.role,date,action,revision,...body});
  const {token,lessons}=action('acquire',{version:0,copyLessons:true});
  const apply=()=>{
    const {version}=action('read',{});
    const saved=action('save',{version,token,lessons});
    const ready=action('confirm',{version:saved.version,token});
    return manager.post({applyStapler:{date,version:ready.version,token,revision,
      reviewedStarts:ready.schoolPeriodStarts,venueReview:ready.venueImpact}},revision);
  };
  await officer.lock();
  const before=f.read();
  lessons[0].suspended=true;
  assert.equal((await apply()).code,409);
  assert.deepEqual(f.read(),before);
  assert.equal(action('read',{}).appliedVersion,null);
  lessons[0].suspended=false;
  lessons[1].venue='Another room';
  assert.equal((await apply()).code,200);
  assert.equal(f.read().days[date].lessons[1].venue,'Another room');
});
