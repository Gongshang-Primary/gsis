import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../scripts/lord-gateway.mjs';
test('legacy passthrough, freeze, then clean redirect without exposing tokens',async t=>{
  t.mock.method(globalThis,'fetch',async req=>new Response('legacy'));
  const req=(MODE,app='lord',path='/',method='GET')=>worker.fetch(new Request('https://'+app+'.gsps.edu.sg'+path,{method}),{MODE});
  for(const app of ['lord','overlord','starlord']){
    for(const method of ['GET','POST']){
      assert.equal(await (await req('bridge',app,'/api/transaction',method)).text(),'legacy');
      for(const mode of ['freeze','live']) assert.equal((await req(mode,app,'/api/transaction',method)).status,503);
    }
    assert.equal((await req('live',app,'/?token=private')).headers.get('Location'),'https://gsis.gsps.edu.sg/v2/'+app+'/');
    assert.equal((await req('freeze',app)).status,503);
    assert.equal((await req('live',app,'/','POST')).status,503);
  }
  const id=crypto.randomUUID();
  for(const flow of ['view','collect','return','collection-response','return-response']){
    const path='/?v2=1&bookingId='+id+'&flow='+flow;
    const r=await req('bridge','lord',path);
    assert.equal(r.status,302);
    assert.equal(r.headers.get('Location'),'https://gsis.gsps.edu.sg/v2/lord/?bookingId='+id+'&flow='+flow);
    for(const other of [path+'&flow=view',path+'&token=x',path.replace(id,'other'),path.replace('v2=1','v2=0')])
      assert.equal(await (await req('bridge','lord',other)).text(),'legacy');
  }
});
test('consented ad hoc reminder opens only the matching return form',async()=>{
  const id=crypto.randomUUID();
  const request=new Request('https://lord.gsps.edu.sg/?v2=1&bookingId='+id+'&flow=adhoc-return');
  const reply=await worker.fetch(request,{MODE:'live'});
  assert.equal(reply.headers.get('Location'),'https://gsis.gsps.edu.sg/v2/lord/adhoc#'+id);
});
