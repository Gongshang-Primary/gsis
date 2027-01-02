// Run after npm run build. Local Worker, two test roles, in memory only.
import { Miniflare,convertV4MiniflareOptions,Response } from 'miniflare';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { emptyDay,schedule } from '../public/suite-roster-policy.js';

const origin='http://localhost',endpoint=origin+'/v2/roster/api/';
const first='first@gsps.edu.sg',second='other@gsps.edu.sg';
const mf=new Miniflare(convertV4MiniflareOptions({
  script:readFileSync('.wrangler/build/index.js','utf8'),modules:true,compatibilityDate:'2026-06-01',
  bindings:{LOCAL_EMAIL:first,ADMIN_EMAILS:first+',backup@gsps.edu.sg',KP_EMAILS:second},
  durableObjects:{SCHOOL:{className:'School',useSQLite:true}},d1Databases:['EQUIPMENT'],
  serviceBindings:{ASSETS:()=>new Response('')},
  outboundService:()=>{ throw Error('Unexpected external request.'); },
}));
const date='2099-01-05';
const actor=async(other=false)=>{
  const headers={origin,...(other && {cookie:'gsis_local_role=kp'})};
  async function state() {
    const res=await mf.dispatchFetch(endpoint+'state',{headers});
    assert.equal(res.status,200);
    return res.json();
  }
  const {user}=await state();
  async function save(data,revision,status=200) {
    const response=await mf.dispatchFetch(endpoint+'save',{method:'POST',
      headers:{...headers,'content-type':'application/json'},
      body:JSON.stringify({expectedActor:user.email,expectedRole:user.role,data,revision})});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result).slice(0,200));
    return result;
  }
  const res=await mf.dispatchFetch(endpoint+'live',{headers:{...headers,upgrade:'websocket'}});
  assert.equal(res.status,101);
  const ws=res.webSocket,events=[];
  function next(test) {
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('No matching event. Received '+events.map(e=>e.type).join(','))),5000);
      function handle(raw) {
        const event=JSON.parse(raw.data);
        events.push(event);
        if (!test(event)) return;
        clearTimeout(timeout);
        ws.removeEventListener('message',handle);
        resolve(event);
      }
      ws.addEventListener('message',handle);
    });
  }
  const connected=next(m=>m.type==='roster');
  ws.accept();
  await connected;
  function send(action,fields={}) { ws.send(JSON.stringify({type:'cell',date,action,...fields})); }
  async function acquire(demandId,ok=true) {
    const id=crypto.randomUUID();
    const answer=next(e=>e.type==='cellReply' && e.id===id);
    send('acquire',{demandId,id});
    assert.equal((await answer).ok,ok);
    return {date,id,demandId,action:'assign',staffId:'B'};
  }
  return {state,save,user,send,next,acquire,ws};
};
try {
  const a=await actor(),b=await actor(true);
  assert.equal(a.user.email,first);
  assert.equal(b.user.email,second);
  const initial=await a.state();
  const day={...emptyDay(date),
    staff:['A','B'].map(id=>({id,name:'Teacher '+id,group:'EO',available:'0-12',quota:'0'})),
    lessons:[{id:'one',subject:'EL',teachers:['A'],periods:'1-2',className:'2A'}],
    absences:[{id:'report',staff:'A',periods:'1-2',note:'Private absence details'}]};
  const [one,two]=schedule(day).demands.map(d=>d.id);
  const dated=await a.save({...initial.data,days:{[date]:day},published:{},runs:[]},initial.revision);
  const {revision}=await a.save({onDuty:{[date]:[second]}},dated.revision);
  const watching=b.next(m=>m.type==='cellLocks');
  b.send('watch');
  await watching;
  const visible=b.next(m=>m.type==='cellLocks' && m.locks.length);
  const x=await a.acquire(one);
  const shown=await visible;
  assert.equal(shown.locks[0].editor,'first');
  assert.ok(!JSON.stringify(shown).includes(x.id));
  await b.acquire(one,false);
  const y=await b.acquire(two);
  const changed=b.next(m=>m.type==='cellSaved' && m.change.id===x.id);
  const saved=await a.save({manualCell:x},revision);
  assert.equal((await changed).change.revision,revision+1);
  assert.equal((await b.save({manualCell:y},revision)).revision,revision+2);
  const retry=await a.save({manualCell:x},revision);
  assert.deepEqual(retry.manualReceipt,saved.manualReceipt);
  assert.equal(retry.replay,true);
  const current=await b.state();
  assert.equal(current.data.days[date].assignments.length,2);
  assert.equal(current.allocationTrail[date].length,2);
  const clear=await a.acquire(one);
  const free=b.next(m=>m.type==='cellLocks' && m.locks.length===0);
  a.ws.close(1000,'Leaving');
  await free;
  await a.save({manualCell:{...clear,staffId:null,action:'clear'}},current.revision,409);
  b.ws.close(1000,'Done');
  console.log('PASS Worker: two editors, contention, concurrent disjoint saves, loss recovery, two entries, disconnect');
} finally { await mf.dispose(); }
