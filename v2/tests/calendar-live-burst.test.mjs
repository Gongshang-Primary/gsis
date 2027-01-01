import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { liveCalendar } from '../public/calendar-live.js';

function calendar(t, api, helper) {
  let socket;
  const user = {role:'power', email:'calendar@example.test'};
  const doc = Object.assign(new EventTarget(), {hidden:false, querySelector:()=>null});
  const globals = {
    document:doc,
    window:new EventTarget(),
    location:new URL('https://example.test/v2/calendar/'),
    WebSocket:class { constructor() { socket=this; } },
    sessionStorage:{getItem:()=>null, removeItem(){}},
  };
  for (const [name,value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>{
      if (descriptor) Object.defineProperty(globalThis,name,descriptor);
      else delete globalThis[name];
    });
  }
  const ctx={user,revision:1,data:{years:{}},status(){}};
  const rendered=[];
  liveCalendar(ctx,async (action,body)=>{
    if (action === 'helper') return helper(body);
    assert.equal(action,'state');
    const revision = await api();
    return {user,revision,venues:[{unit:'Room '+revision}],data:{version:revision}};
  },()=>rendered.push(ctx.revision));
  const notify=revision=>socket.onmessage({data:JSON.stringify({type:'calendar',revision})});
  return {notify,ctx,rendered,doc};
}

test('A failed Calendar reload cannot erase a confirmed Google receipt',async t=>{
  const {ctx}=calendar(t,()=>{throw Error('Offline');},()=>({count:3,completed:2,error:'One failed'}));
  const result=await ctx.helperSync({operation:'apply'});
  assert.deepEqual(result,{count:3,completed:2,error:'One failed',refreshFailed:true});
  assert.equal(ctx.revision,1);
  assert.equal(ctx.calendarBusy(),false);
});

for (const status of [401,403]) {
  test('A ' + status + ' on refresh after apply returns only the confirmed counts and access warning',async t=>{
    const {ctx}=calendar(t,()=>{throw Object.assign(Error('No access'),{status});},
      ()=>({count:3,completed:2,error:'Private detail'}));
    const result=await ctx.helperSync({operation:'apply'});
    assert.deepEqual(result,{count:3,completed:2,accessChanged:true});
    assert.equal(ctx.revision,1);
    assert.equal(ctx.calendarBusy(),false);
  });
}

test('A newer shared revision received during review blocks sync until the dialog closes',async t=>{
  let sent = 0;
  const {ctx,notify,doc}=calendar(t,()=>2,()=>{ sent++; return {count:1,completed:1}; });
  doc.querySelector=()=>({open:true});
  notify(2);
  assert.equal(ctx.revision,1);
  await assert.rejects(ctx.helperSync({operation:'apply'}),/review again/);
  assert.equal(sent,0);
  doc.querySelector=()=>null;
  doc.dispatchEvent(new Event('close'));
  await settle();
  assert.equal(ctx.revision,2);
});

test('Calendar catches up after several remote saves arrive during one read',async t=>{
  let calls=0;
  const first=Promise.withResolvers();
  const {notify,ctx,rendered}=calendar(t,()=>++calls===1 ? first.promise : 4);
  notify(2);
  notify(3);
  notify(4);
  assert.equal(calls,1);
  first.resolve(2);
  await settle();
  assert.equal(ctx.revision,4);
  assert.equal(ctx.data.version,4);
  assert.deepEqual(ctx.venues,[{unit:'Room 4'}]);
  assert.deepEqual(rendered,[2,4]);
  notify(3);
  notify(4);
  assert.equal(calls,2);
});

test('Calendar skips duplicate reads and keeps a newly opened editor intact',async t=>{
  let calls=0;
  const first=Promise.withResolvers();
  const {notify,ctx,doc,rendered}=calendar(t,()=>++calls===1 ? first.promise : 4);
  notify(2);
  notify(3);
  first.resolve(3);
  await settle();
  assert.equal(calls,1);
  notify(4);
  doc.querySelector=()=>({open:true});
  await settle();
  assert.equal(ctx.revision,3);
  doc.querySelector=()=>null;
  doc.dispatchEvent(new Event('close'));
  await settle();
  assert.deepEqual(rendered,[3,4]);
  assert.equal(calls,3);
});
