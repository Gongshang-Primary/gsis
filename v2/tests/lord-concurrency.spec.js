import {test,expect} from '@playwright/test';

test('Concurrent booking requests cannot double book the same cart or duplicate a receipt',async ({request,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Isolated local D1 only');
  test.setTimeout(90000);
  const headers={Origin:new URL(baseURL).origin};
  const state=async app=>(await request.get('/v2/'+app+'/api/state')).json();
  const save=(app,revision,data,expectedActor='admin@gsps.edu.sg')=>
    request.post('/v2/'+app+'/api/save',{headers,data:{revision,data,expectedActor}});
  const initial=await state('overlord');
  expect(initial.user.email).toBe('admin@gsps.edu.sg');
  const name='Concurrent cart '+crypto.randomUUID();
  const created=await save('overlord',initial.revision,{action:'item',name,capacity:30,enabled:true,buffer:0});
  expect(created.status()).toBe(200);
  const {revision,data}=await created.json();
  const item=data.items.find(i=>i.name===name).id;
  const requests=Array.from({length:12},()=>({action:'book',item,date:'2098-05-16',from:'08:00',to:'09:00',
    className:'Fixture',subject:'Science',requested:8,requestId:crypto.randomUUID()}));
  const start=performance.now();
  const responses=await Promise.all(requests.map(cmd=>save('lord',revision,cmd)));
  const elapsedMs=Math.round(performance.now()-start);
  expect(responses.filter(r=>r.status()===200)).toHaveLength(1);
  expect(responses.filter(r=>r.status()===409)).toHaveLength(requests.length-1);
  const winning=requests[responses.findIndex(r=>r.status()===200)];
  const retry=await save('lord',revision,winning);
  expect(retry.status()).toBe(200);
  expect((await retry.json()).replayed).toBe(true);
  const changing=await save('lord',revision+1,{...winning,requested:10});
  expect(changing.status()).toBe(409);
  const other=await save('lord',revision+1,{...winning,requestId:crypto.randomUUID()});
  expect(other.status()).toBe(400);
  expect((await other.json()).error).toMatch(/overlap/i);
  const mismatch=await save('lord',revision+1,winning,'different@gsps.edu.sg');
  expect(mismatch.status()).toBe(403);
  const final=await state('overlord');
  expect(final.revision).toBe(revision+1);
  expect(final.data.bookings.filter(b=>b.name===name)).toHaveLength(1);
  expect(final.data.events.filter(e=>e.requestId===winning.requestId)).toHaveLength(1);
  console.log(JSON.stringify({scenario:'LORD concurrent local HTTP attempts',writers:requests.length,elapsedMs,commits:1,conflicts:requests.length-1}));
});
