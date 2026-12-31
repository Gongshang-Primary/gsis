import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { liveCalendar } from '../public/calendar-live.js';

function calendar(t, api) {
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
  liveCalendar(ctx,async action=>{
    assert.equal(action,'state');
    const revision = await api();
    return {user,revision,venues:[{unit:'Room '+revision}],data:{version:revision}};
  },()=>rendered.push(ctx.revision));
  const notify=revision=>socket.onmessage({data:JSON.stringify({type:'calendar',revision})});
  return {notify,ctx,rendered,doc};
}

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
