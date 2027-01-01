import test from 'node:test';
import assert from 'node:assert/strict';
import { quotaFixture,monday,tuesday,wednesday,owner,admin } from './roster-quota-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';

function fixture(t) {
  const source=quotaFixture();
  t.after(source.close);
  return source;
}

test('Own result uses the current Deploy calculation and the actual opening frozen at each visible publication',t=>{
  const {publish,read,data,sql}=fixture(t);
  publish('2098-12-29','1');
  publish(monday,'8');
  publish(monday,'7.5',true,'2');
  publish(tuesday,'0',true,'');
  publish(wednesday,'4',false);
  publish('2099-01-12','');
  data.days[monday].staff[0].quota='88';
  writeRoster(sql,data);
  const result=read(tuesday);
  assert.equal(result.date,tuesday);
  assert.equal(result.edition,'edition:1');
  assert.deepEqual([result.average,result.calculation.teaching,result.calculation.siuePercent,
    result.calculation.allowance,result.calculation.weight,result.calculation.quota],[5,10,100,0.5,21,45]);
  assert.deepEqual(result.week,[
    {date:monday,opening:7.5,duties:1,charges:1},
    {date:tuesday,opening:0,duties:0,charges:0},
  ]);
  assert.deepEqual(result.coverage,{from:monday,through:'2099-01-12',dates:3,weeks:2,openings:2});
  assert.doesNotMatch(JSON.stringify(result),/Private marker|98989898|contact|@|1T|Math|2099-01-07|88|completed/i);
  assert.deepEqual(read(monday,admin).week,[]);
  assert.equal(read(monday,admin).calculation,null);
});

test('Personal review rejects other staff selectors and stale sessions',t=>{
  const {read}=fixture(t);
  for (const override of [{teacher:'other'},{email:owner.email},{staffId:'other'},{date:'2099-02-29'},
    {expectedActor:admin.email},{expectedRole:'power'},{expectedRole:undefined},{revision:17}])
    assert.throws(()=>read(monday,owner,override));
});

test('A hidden, superseded, unlinked or reassigned publication cannot contribute personal charges',t=>{
  const {sql,contact,read,publish}=fixture(t);
  const first=publish(monday,'4');
  publish(tuesday,'3');
  publish(tuesday,'5',false);
  sql.exec('DELETE FROM roster_personal_links WHERE publication=?',first);
  assert.equal(read().week.length,0);
  assert.equal(read().coverage,null);
  publish(wednesday,'1');
  contact('contact0','changed@gsps.edu.sg');
  for (const user of [owner,{...owner,email:'changed@gsps.edu.sg'}]) {
    assert.deepEqual(read(monday,user).week,[]);
    assert.equal(read(monday,user).coverage,null);
  }
  assert.equal(read().calculation,null);
});

test('No inferred teacher from an email duplicate, display name, inactive row or local Deploy ID',t=>{
  const {contact,plan,deploy,read,sql}=fixture(t);
  contact('extra',owner.email.toUpperCase());
  assert.equal(read().calculation,null);
  sql.exec("DELETE FROM contact_profiles WHERE staff='extra'");
  const person=plan.teachers[0];
  const other=plan.teachers[1];
  person.status='Inactive';
  deploy();
  assert.equal(read().calculation,null);
  person.status='Deploy';
  other.staffId=person.staffId;
  deploy();
  assert.equal(read().calculation,null);
  other.staffId='contact1';
  person.id=person.staffId;
  delete person.staffId;
  deploy();
  assert.equal(read().calculation,null);
});

test('Unreviewed charges stay unknown, a clean combined duty stays zero, and older links keep a missing opening',t=>{
  const {publish,read,data,sql}=fixture(t);
  const id=publish(monday,'2',true,'0');
  const [record]=sql.exec("SELECT detail FROM roster_personal_links WHERE publication=? AND staff='contact0'",id);
  const link=JSON.parse(record.detail);
  delete link.openingR;
  sql.exec("UPDATE roster_personal_links SET detail=? WHERE publication=? AND staff='contact0'",JSON.stringify(link),id);
  const row=data.published[monday][0];
  row.charge=0;
  writeRoster(sql,data);
  assert.deepEqual(read().week,[{date:monday,opening:null,duties:1,charges:0}]);
  for (const flag of ['accountingUnconfirmed','actualReviewRequired','status']) {
    row[flag]=flag==='status'?'unconfirmed':true;
    writeRoster(sql,data);
    assert.deepEqual(read().week,[{date:monday,opening:null,duties:null,charges:null}]);
    delete row[flag];
  }
  data.published[monday].push({...row});
  writeRoster(sql,data);
  assert.equal(read().week[0].charges,null);
});

test('A release carries the verified opening forward and cannot publish later draft changes',async t=>{
  const {publish,read,data,sql}=fixture(t);
  const {saveTimetable}=await import('../server/roster-public-timetable.mjs');
  publish(monday,'3');
  const previous=structuredClone(data);
  data.days[monday].staff[0].quota='12';
  const rows=data.published[monday].slice(0,1);
  data.published[monday]=rows;
  data.archive.push({date:monday,id:crypto.randomUUID(),rows,at:new Date().toISOString()});
  saveTimetable(sql,previous,data,true);
  writeRoster(sql,data);
  assert.deepEqual(read().week,[{date:monday,opening:3,duties:1,charges:1}]);
});

test('Only linked releases in the selected week contribute charges across a year boundary',t=>{
  const {publish,read}=fixture(t);
  publish('2098-12-29','4');
  publish('2098-12-31','2',true,'2');
  publish('2099-01-01','1',true,'0');
  publish(monday,'8');
  const selected=read('2099-01-01');
  assert.deepEqual(selected.week.map(row=>row.date),['2098-12-29','2098-12-31','2099-01-01']);
  assert.deepEqual(selected.coverage,{from:'2099-01-01',through:monday,dates:2,weeks:2,openings:2});
});

test('Later inactive and duplicate account links cannot expose a dated opening or any personal totals',t=>{
  const {read,publish,plan,deploy,contact,sql}=fixture(t);
  publish(monday,'7');
  const unavailable={date:monday,calculation:null,week:[],coverage:null};
  plan.teachers[0].status='Inactive';
  deploy();
  assert.deepEqual(read(),unavailable);
  plan.teachers[0].status='Deploy';
  deploy();
  contact('duplicate',owner.email.toUpperCase());
  assert.deepEqual(read(),unavailable);
  sql.exec("DELETE FROM contact_profiles WHERE staff='duplicate'");
  assert.equal(read().week[0].opening,7);
  sql.exec('DROP TABLE roster_personal_links');
  assert.deepEqual(read().week,[]);
});
