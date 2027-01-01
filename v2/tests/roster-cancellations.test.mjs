import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { setupDispatch } from '../server/wa.mjs';
import { ownCancellations } from '../server/roster-cancellations.mjs';
import { reviewClocks } from '../server/roster-duty-times.mjs';
import { currentCancellations } from '../public/roster-cancellations.js';
import { schoolInterval } from '../public/roster-period-time.js';

const id='synthetic', email='recipient@gsps.edu.sg', date='2099-01-05';
const times=Array.from({length:17},(_,p)=>schoolInterval(defaultPeriodStarts,p));
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...params) {
    assert.ok(params.length<=100);
    return db.prepare(query).all(...params);
  }};
  setupDispatch(sql);
  const data={archive:[],published:{},visibility:{},onDuty:{}};
  let serial=0;
  function publish(day,periods,account=email,prior=data.archive.findLast(row=>row.date===day)?.id) {
    const publication='release'+(++serial);
    const rows=periods.map(period=>({period,coverStaffId:id,subject:'PRIVATE'}));
    data.archive.push({date:day,id:publication,rows});
    data.published[day]=rows;
    data.visibility[day]=true;
    sql.exec('INSERT INTO roster_visible_prior VALUES (?,?,?)',publication,day,prior ?? null);
    sql.exec('INSERT INTO roster_logs VALUES (?,?,?)',publication,1,JSON.stringify({periodTimes:times,publishedAt:serial}));
    sql.exec('INSERT INTO roster_personal_links VALUES (?,?,?,?)',publication,id,account,'{}');
    sql.exec('INSERT OR REPLACE INTO roster_duty_basis VALUES (?,?,?)',day,publication,JSON.stringify([
      [id,{id:publication,...(!periods.length && {cancelled:true})}]]));
    return publication;
  }
  return {sql,data,publish,read:()=>ownCancellations(sql,data,email,[{id,email}])};
}

test('Several removed periods keep their own earlier receipts. A later reinstatement suppresses only that period',t=>{
  const {sql,publish,read}=fixture(t);
  const a=publish(date,[0,3,4,16]), b=publish(date,[3,4]);
  sql.exec('INSERT INTO wa_ack VALUES (?,?,?)',a,id,8);
  const c=publish(date,[4]);
  sql.exec('INSERT INTO wa_ack VALUES (?,?,?)',b,id,9);
  assert.deepEqual(read()[date],{publication:c,removed:[
    {period:0,publishedAt:2,earlierAcknowledgedAt:8},
    {period:3,publishedAt:3,earlierAcknowledgedAt:9},
    {period:16,publishedAt:2,earlierAcknowledgedAt:8}]});
  publish(date,[0,4,16]);
  assert.deepEqual(read()[date].removed,[{period:3,publishedAt:3,earlierAcknowledgedAt:9}]);
  assert.doesNotMatch(JSON.stringify(read()),/PRIVATE|@gsps|synthetic/);
});

test('A changed account on an intervening visible release breaks the chain even if the old login returns',t=>{
  const {publish,read}=fixture(t);
  publish(date,[3,4]);
  publish(date,[4],'other@gsps.edu.sg');
  publish(date,[4]);
  assert.deepEqual(read(),{});
  publish(date,[0]);
  assert.deepEqual(read()[date].removed.map(row=>row.period),[4]);
});

test('Cancellations cannot cross a date, missing snapshot or inconsistent current projection',t=>{
  const {publish,read,data,sql}=fixture(t);
  const a=publish(date,[4,5]);
  const b=publish('2099-01-06',[5]);
  const c=publish(date,[4],email,b);
  assert.deepEqual(read(),{});
  sql.exec('UPDATE roster_visible_prior SET prior=? WHERE publication=?',a,c);
  assert.equal(read()[date].removed[0].period,5);
  data.published[date]=[];
  assert.deepEqual(read(),{});
  data.published[date]=data.archive.at(-1).rows;
  data.archive.shift();
  assert.deepEqual(read(),{});
});

test('A large range keeps clock access scoped to each date and uses bounded publication and cancellation reads',t=>{
  const {publish,read,data,sql}=fixture(t);
  const dates=Array.from({length:173},(_,i)=>new Date(Date.UTC(2098,0,1+i)).toISOString().slice(0,10));
  const officer={role:'user',email};
  for (const day of dates) {
    publish(day,[1,2]);
    publish(day,[2]);
    data.onDuty[day]=[email];
  }
  data.visibility[dates[1]]=false;
  data.onDuty[dates[0]]=[];
  const changes=read();
  assert.equal(Object.keys(changes).length,172);
  assert.equal(changes[dates[1]],undefined);
  const clocks=reviewClocks(sql,data,officer);
  assert.equal(clocks[dates[0]],undefined);
  assert.deepEqual(clocks[dates[1]],times);
  assert.equal(Object.keys(clocks).length,172);
  assert.deepEqual(reviewClocks(sql,data,officer,dates[2]),{[dates[2]]:times});
  assert.deepEqual(reviewClocks(sql,data,{role:'power',email:'other@gsps.edu.sg'}),{});
  assert.deepEqual(reviewClocks(sql,data,{role:'guest',email}),{});
});

test('Stale cancellation entries cannot override an active assignment or a different current publication',()=>{
  const duty={publication:'latest',periods:[{period:3}]};
  const notice={publication:'latest',removed:[{period:2},{period:3}]};
  const ctx={waCancellations:{[date]:notice},waDuties:{[date]:duty}};
  assert.deepEqual(currentCancellations(ctx,date).removed,[{period:2}]);
  duty.publication='another';
  assert.equal(currentCancellations(ctx,date),undefined);
});
