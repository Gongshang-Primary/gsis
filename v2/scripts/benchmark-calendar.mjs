// In memory only. No Helper, network requests, school records or Google writes.
import { strict as assert } from 'node:assert';
import { feed, reviewChanges, plannedChanges } from '../public/suite-calendar-google.js';
import { snapshot } from '../public/suite-calendar-policy.js';

const day=i=>new Date(Date.UTC(2027,0,1+i%365)).toISOString().slice(0,10);
const draft = {events:Array.from({length:1501},(_,i)=>({
  id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),
  title:'Assembly '+i, tag:'OPS', start:day(i), end:day(i), from:'08:30',to:'09:00',
  audience:i%2===0?'Staff and parents':'Staff', parentText:'Programme '+i, hidden:i===1500,
}))};
const publication=snapshot(draft);
for(const target of ['school','parent']){
  const wanted=feed(publication,target,2027);
  assert.equal(wanted.length,target==='school'?1500:750);
  const external=wanted.slice(0,500).map(({start,end,summary},i)=>({
    id:'other'+i, start,end,etag:'other',summary:i<250?summary:summary.replace('[OPS] ',''),
  }));
  const remote=wanted.slice(500,600).map(event=>({...event,etag:'v1'})).concat(external);
  while(remote.length<1500)remote.push({...external[0],id:'public'+remote.length,summary:'Community '+remote.length});
  const times=[];
  let rows;
  for(let i=0;i<5;i++){
    const start=performance.now();
    rows=reviewChanges(wanted,remote,target,2027);
    times.push(Math.round((performance.now()-start)*10)/10);
    assert.deepEqual(plannedChanges(rows).map(r=>r.event.id),wanted.slice(600,650).map(e=>e.id));
    assert.equal(rows.filter(r=>r.action==='Existing external event').length,target==='school'?250:500);
    assert.equal(rows.filter(r=>r.action==='Legacy title match').length,target==='school'?250:0);
    assert.equal(rows.filter(r=>r.action==='Unchanged').length,100);
    assert.equal(rows.filter(r=>r.action==='Create').length,wanted.length-600);
  }
  const first=plannedChanges(rows).map(r=>({...r.event,etag:'saved'}));
  const next=plannedChanges(reviewChanges(wanted,[...remote,...first],target,2027));
  assert.deepEqual(next.map(r=>r.event.id),wanted.slice(650,700).map(e=>e.id));
  console.log(JSON.stringify({target,wanted:wanted.length,remote:remote.length,times,medianMs:[...times].sort((a,b)=>a-b)[2]}));
}
