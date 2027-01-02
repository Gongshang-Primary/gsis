import test from 'node:test';
import assert from 'node:assert/strict';
import { dutyCells } from '../public/roster-cell-client.js';

const date='2027-01-04',demandId='one';
function fixture(t,existing=null) {
  t.mock.timers.enable({apis:['setInterval','setTimeout','Date']});
  const ctx={user:{role:'user',email:'officer@gsps.edu.sg'},revision:4,
    data:{days:{[date]:{date,assignments:existing?[existing]:[]}}},
    allocationTrail:{[date]:[]},status:()=>{}};
  const sent=[],events=[],posts=[],refresh=[];
  const wire=(message)=>{sent.push(message);return true;};
  let fail=0;
  const reply=(id='external',rev=5,key='two')=>({id,date,demandId:key,revision:rev,
    after:{demandId:key,staffId:'C',origin:'smc'},event:{revision:rev,heading:'Saved by editor'}});
  const api=async(op,body)=>{
    assert.equal(op,'save');
    posts.push(structuredClone(body));
    if (fail-->0) throw Error('Reply lost');
    const {id,demandId,staffId}=body.data.manualCell;
    const manualReceipt=reply(id,body.revision+1,demandId);
    manualReceipt.actor='officer';
    manualReceipt.before=existing;
    manualReceipt.after.staffId=staffId;
    return {replay:posts.length>1,revision:manualReceipt.revision,changes:[manualReceipt],manualReceipt};
  };
  const client=dutyCells(ctx,api,wire,revision=>refresh.push(revision));
  const close=client.watch(date,event=>events.push(event));
  function acquire(yes=true) {
    const started=client.acquire(demandId);
    const id=sent.at(-1).id;
    client.receive({type:'cellReply',action:'acquire',id,ok:yes,date,message:yes?'':'Busy'});
    return started;
  }
  t.after(close);
  return {ctx,client,acquire,sent,events,posts,refresh,reply,fail:n=>{fail=n;}};
}

test('A to B to A in one session releases without writing or changing the origin',async t=>{
  const f=fixture(t,{demandId,staffId:'A',origin:'automatic'});
  await f.acquire();
  f.client.choose('assign','B');
  f.client.choose('assign','A');
  await f.client.complete();
  assert.equal(f.sent.at(-1).action,'release');
  assert.deepEqual(f.posts,[]);
  assert.equal(f.ctx.data.days[date].assignments[0].origin,'automatic');
  assert.equal(f.client.busy(),false);
});

test('A to B to C sends only C, including after a lost response and a duplicated socket delivery',async t=>{
  const f=fixture(t,{demandId,staffId:'A',origin:'smc'});
  await f.acquire();
  f.client.choose('assign','B');
  f.client.choose('assign','C');
  f.fail(1);
  const result=await f.client.complete();
  assert.equal(f.posts.length,2);
  assert.deepEqual(f.posts[0],f.posts[1]);
  assert.equal(f.posts[0].data.manualCell.staffId,'C');
  assert.equal(f.ctx.revision,5);
  f.client.receive({type:'cellSaved',change:result});
  assert.equal(f.ctx.allocationTrail[date].length,1);
  assert.equal(f.ctx.data.days[date].assignments[0].staffId,'C');
  assert.equal(f.events.filter(e=>e.type==='changed').length,1);
});

test('reconnect or switching away never infers completion from another officer selecting the same person',async t=>{
  const f=fixture(t);
  await f.acquire();
  f.client.choose('assign','C');
  f.fail(2);
  await assert.rejects(f.client.complete(),/retry/i);
  assert.equal(f.client.uncertain(),true);
  f.client.receive({type:'cellSaved',change:f.reply('different',5,demandId)});
  assert.equal(f.client.uncertain(),true);
  f.client.disconnected();
  f.client.connected();
  await f.client.retry();
  assert.deepEqual(f.posts[2],f.posts[0]);
  assert.equal(f.client.uncertain(),false);
  assert.ok(f.refresh.length);
});

test('out of order events and received changes for a different day cannot advance local revision',async t=>{
  const f=fixture(t);
  f.client.receive({type:'cellSaved',change:{...f.reply(),date:'2027-01-05'}});
  f.client.receive({type:'cellSaved',change:f.reply('latest',6)});
  assert.equal(f.ctx.revision,4);
  assert.deepEqual(f.ctx.data.days[date].assignments,[]);
  assert.ok(f.refresh.includes(6));
  await assert.rejects(f.acquire(false),/Busy/);
  assert.equal(f.client.busy(),false);
});

test('disjoint edits update in place without discarding tentative selections, leave releases on cancel',async t=>{
  const f=fixture(t);
  await f.acquire();
  f.client.choose('assign','B');
  f.client.receive({type:'cellSaved',change:f.reply()});
  assert.equal(f.ctx.revision,5);
  t.mock.timers.tick(5000);
  assert.equal(f.sent.at(-1).action,'renew');
  f.client.cancel();
  assert.equal(f.sent.at(-1).action,'release');
  assert.equal(f.ctx.data.days[date].assignments[0].demandId,'two');
  assert.equal(f.posts.length,0);
});
