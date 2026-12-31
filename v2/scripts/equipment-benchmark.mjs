// Synthetic, in-memory benchmark only. No Worker account or network is used.
import assert from 'node:assert/strict';
import { fixture } from '../tests/lord-fixture.mjs';

const history=2000, live=64, writers=16;
const f=await fixture({history,live,spare:writers});
const round=n=>Math.round(n*100)/100;
function cpuMs(start) {
  const {user,system}=process.cpuUsage(start);
  return round((user+system)/1000);
}
async function measure(name,run,n=25) {
  await run();
  const series=[], cpu=[];
  const rows=f.rowCount();
  let bytes;
  for(let i=0;i<n;i++) {
    const start=performance.now(), usage=process.cpuUsage();
    const response=await run();
    bytes=Buffer.byteLength(JSON.stringify(response));
    series.push(performance.now()-start);
    cpu.push(cpuMs(usage));
  }
  series.sort((a,b)=>a-b);
  cpu.sort((a,b)=>a-b);
  console.log(JSON.stringify({name,n,rows:(f.rowCount()-rows)/n,bytes,
    medianMs:round(series[Math.floor(n/2)]),p95Ms:round(series[Math.ceil(n*.95)-1]),
    medianCpuMs:cpu[Math.floor(n/2)],p95CpuMs:cpu[Math.ceil(n*.95)-1]}));
}
try {
  console.log(JSON.stringify({history,live,writers,runtime:process.version}));
  await measure('LORD user',()=>f.state());
  await measure('STARLORD',f.board);
  await measure('Relief list',()=>f.guest({action:'list',name:'Fixture',mobile:'81234567'}));
  await measure('OVERLORD admin',()=>f.state(f.admin,'overlord'),10);
  const start=performance.now(), before=f.rowCount(), usage=process.cpuUsage();
  const requests=Array.from({length:writers},()=>f.command());
  const results=await Promise.allSettled(requests.map(cmd=>f.save(0,cmd)));
  const winner=results.findIndex(r=>r.status==='fulfilled');
  assert.ok(winner>=0);
  assert.equal(results.filter(r=>r.reason?.status===409).length,writers-1);
  const done=performance.now(), rows=f.rowCount()-before, burstCpuMs=cpuMs(usage);
  assert.equal((await f.save(0,requests[winner])).replayed,true);
  assert.equal(f.sql.exec('SELECT revision FROM equipment_version')[0].revision,1);
  console.log(JSON.stringify({name:'same cart burst',writers,commits:1,conflicts:writers-1,rows,elapsedMs:round(done-start),burstCpuMs}));
} finally { f.db.close(); }
