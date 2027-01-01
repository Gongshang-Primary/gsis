import test from 'node:test';
import assert from 'node:assert/strict';
import { historyFixture, lesson, rule, user, admin, date, times, staff, other } from './roster-personal-history-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { suiteRequest } from '../server/suite.mjs';

const ids=page=>page.entries.map(r=>r.publication);
const zero={entries:[],next:null};
const snapshots=sql=>['wa_ack','wa_jobs','roster_duty_basis','roster_visible_prior','roster_directions',
  'roster_logs','suite_roster_data','suite_documents'].map(name=>JSON.stringify(sql.exec('SELECT * FROM '+name)));

test('Only this account’s original periods, shared labels, matching directions, authorisation and clock survive projection',async t=>{
  const {publish,read,sql,suite}=historyFixture(t);
  const shared=lesson(0,'English',{members:[{className:'4A · Blue'},{className:'5B · Green'}],charge:0});
  const legacy=rule('old','Legacy exact',{classes:['4A']});
  delete legacy.groups;
  const id=publish([lesson(16,'Art',{className:'Blue',groupOnly:true}),shared,
    lesson(3,'Private lesson',{coverStaffId:other})],[
      rule('match','Use <b>books</b>',{classes:['4A'],levels:[4],groups:['Blue']}),
      rule('wrong','Private mismatch',{classes:['4A'],levels:[4],groups:['Green']}),
      rule('other','Private period',{periods:[3]}),rule('same','Use <b>books</b>',{periods:[0]}),
      rule('blue','Studio supplies',{groups:['Blue'],periods:[16]}),legacy,
    ],{accountLinks:false,publishedAt:1500});
  const before=snapshots(sql);
  const result=read();
  assert.deepEqual(result.entries.map(r=>r.period),[0,16]);
  assert.deepEqual(result.entries[0],{date,publication:id,latest:true,period:0,subject:'English',
    className:'4A · Blue + 5B · Green',venue:'Studio',combined:true,time:times[0],publishedAt:1500,
    directions:['Use <b>books</b>','Legacy exact']});
  assert.equal(result.entries[1].className,'TG Blue');
  assert.equal(result.entries[1].time,times[16]);
  assert.deepEqual(result.entries[1].directions,['Studio supplies']);
  assert.doesNotMatch(JSON.stringify(result),/Private|@|teacher|coverStaffId|staff|rules|2001-01/i);
  assert.deepEqual(read({},admin).entries.map(r=>r.period),[3]);
  const body={expectedActor:user.email,expectedRole:user.role,revision:1};
  const response=await suiteRequest({suite,ctx:{storage:{transactionSync:fn=>fn()}}},
    new Request('https://roster.test/api/personal-history',{method:'POST',body:JSON.stringify(body)}),
    {user},'roster','personal-history');
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),result);
  assert.deepEqual(snapshots(sql),before);
});

test('No actor, target or cursor override is accepted',t=>{
  const {read,publish}=historyFixture(t);
  assert.deepEqual(read(),{revision:0,...zero});
  const publication=publish([lesson(1)]);
  for (const patch of [{staff},{teacher:'Alex'},{email:user.email},{recipient:staff},{publication},
      {history:[]},{after:''},{after:42},{after:publication+':40'},{offset:-1}])
    assert.throws(()=>read(patch),{status:400});
  for (const patch of [{expectedActor:admin.email},{expectedRole:'admin'},{expectedRole:undefined}])
    assert.throws(()=>read(patch),{status:403});
  assert.throws(()=>read({}, {...user,role:'admin'}),{status:403});
  assert.throws(()=>read({after:publication+':2'}),{status:409});
  assert.throws(()=>read({revision:0}),{status:409});
});

test('A hidden intermediate draft is excluded, an explicit reveal is eligible and a hide removes every version',t=>{
  const f=historyFixture(t);
  const a=f.publish([lesson(0)]);
  const b=f.publish([lesson(1,'Never visible')],[],{visible:false});
  assert.deepEqual(f.read(),{revision:2,...zero});
  const c=f.publish([lesson(0,'Reassigned')]);
  assert.deepEqual(ids(f.read()),[c,a]);
  assert.ok(!JSON.stringify(f.read()).includes(b));
  const d=f.publish([lesson(16)],[],{visible:false});
  f.visible(true);
  assert.deepEqual(ids(f.read()),[d,c,a]);
  f.visible(false);
  assert.deepEqual(f.read(),{revision:f.revision,...zero});
});

test('A missing link, changed login, duplicate or inactive teacher cannot gain historical access through a current name',t=>{
  const f=historyFixture(t);
  f.publish([lesson(0)]);
  const alternate='replacement@gsps.edu.sg';
  const middle=f.publish([lesson(0)],[],{email:alternate});
  f.contact(staff,alternate);
  assert.deepEqual(f.read().entries,[]);
  assert.deepEqual(ids(f.read({},{...user,email:alternate})),[middle]);
  f.contact(staff,user.email);
  const latest=f.publish([lesson(0)]);
  assert.deepEqual(ids(f.read()),[latest]);
  f.contact(staff,user.email,'Active','Renamed');
  assert.deepEqual(ids(f.read()),[latest]);
  f.contact(other,user.email);
  assert.deepEqual(f.read().entries,[]);
  f.contact(other,admin.email);
  f.contact(staff,user.email,'Inactive');
  assert.deepEqual(f.read().entries,[]);
  f.contact(staff,admin.email);
  f.contact(other,user.email);
  assert.deepEqual(f.read().entries,[]);
  f.contact(other,admin.email);
  f.contact(staff,user.email);
  f.publish([lesson(2)],[],{email:null});
  f.sql.exec('INSERT INTO contact_legacy_accounts VALUES(?,?)',staff,user.email);
  assert.deepEqual(f.read().entries,[]);
});

for (const [label,damage] of Object.entries({
  'no account':(sql,a,b)=>sql.exec('DELETE FROM roster_personal_links WHERE publication=?',b),
  'no edge':(sql,a,b)=>sql.exec('DELETE FROM roster_visible_prior WHERE publication=?',b),
  'broken chunk':(sql,a,b)=>sql.exec('UPDATE suite_roster_data SET seq=1 WHERE part=?','snapshot/'+b),
  'wrong date':(sql,a,b)=>sql.exec("UPDATE roster_visible_prior SET day='2027-01-05' WHERE publication=?",b),
  cycle:(sql,a,b,c)=>sql.exec('UPDATE roster_visible_prior SET prior=? WHERE publication=?',c,b),
  'hidden log':(sql,a,b)=>sql.exec('UPDATE roster_logs SET shared=0 WHERE id=?',b),
  'skipped account':(sql,a,b,c)=>{
    sql.exec("UPDATE roster_personal_links SET email='other@gsps.edu.sg' WHERE publication=?",b);
    sql.exec('UPDATE roster_visible_prior SET prior=? WHERE publication=?',a,c);
  },
})) test('Earlier records stop at an unverified link · '+label,t=>{
  const f=historyFixture(t);
  const ids3=[0,1,2].map(p=>f.publish([lesson(p)]));
  damage(f.sql,...ids3);
  assert.deepEqual(ids(f.read()),[ids3[2]]);
});

test('The current manifest, basis, snapshot and visible rows must agree. A duplicate ID is not an additional publication',t=>{
  for (const patch of [
    f=>f.sql.exec("UPDATE roster_duty_basis SET publication='unknown'"),
    f=>f.sql.exec("UPDATE suite_roster_data SET content='[]' WHERE part LIKE 'publish/%'"),
    f=>f.sql.exec("UPDATE suite_roster_data SET content=json_set(content,'$.id','wrong') WHERE part LIKE 'snapshot/%'"),
    f=>f.sql.exec("UPDATE suite_roster_data SET content=json_set(content,'$.archive[1]',json_extract(content,'$.archive[0]')) WHERE part='index'"),
  ]) {
    const f=historyFixture(t);
    f.publish([lesson(0)]);
    f.publish([lesson(1)]);
    patch(f);
    assert.deepEqual(f.read().entries,[]);
  }
});

test('Clock and direction exceptions never substitute live notes or archived client times',t=>{
  const f=historyFixture(t);
  const id=f.publish([lesson(0)],[],{periodTimes:['Private invalid',...times.slice(1)],publishedAt:'unverified'});
  f.sql.exec("INSERT INTO roster_directions VALUES(?,'{')",id);
  f.data.exchange.notes.push({date,text:'Private editable notes'});
  writeRoster(f.sql,f.data);
  const before=f.read();
  assert.equal(before.entries[0].time,undefined);
  assert.equal(before.entries[0].publishedAt,undefined);
  assert.deepEqual(before.entries[0].directions,[]);
  assert.doesNotMatch(JSON.stringify(before),/Private|2001-01/);
  f.data.exchange.notes=[];
  writeRoster(f.sql,f.data);
  assert.deepEqual(f.read(),before);
});

test('Exact publication receipts survive equivalent row IDs only. A changed end bell, direction or lesson requires review',async t=>{
  const f=historyFixture(t);
  const a=f.publish([lesson(0)]);
  const ack=await f.ack(a);
  const b=f.publish([lesson(0)],[],{publishedAt:ack.acknowledgedAt+1});
  const second=f.read().entries;
  assert.equal(second[0].publication,b);
  assert.ok(second[0].acknowledgedAt<second[0].publishedAt);
  assert.equal(second[0].acknowledgedAt,second[1].acknowledgedAt);
  await assert.rejects(f.ack(a),{status:409});
  const clock={periodTimes:['07:00 to 07:25',...times.slice(1)]};
  const c=f.publish([lesson(0)],[],clock);
  assert.equal(f.read().entries[0].acknowledgedAt,undefined);
  await f.ack(c);
  const rules=[rule('notice','New direction')];
  const d=f.publish([lesson(0)],rules,clock);
  assert.equal(f.read().entries[0].acknowledgedAt,undefined);
  await f.ack(d);
  const e=f.publish([lesson(0,'Different')],rules,clock);
  assert.equal(f.read().entries[0].acknowledgedAt,undefined);
  assert.deepEqual(ids(f.read()),[e,d,c,b,a]);
});

test('Partial removal, full removal, continued absence of duties and later reassignment never create a cancellation receipt',async t=>{
  const f=historyFixture(t);
  const a=f.publish([lesson(0),lesson(16)]);
  await f.ack(a);
  const b=f.publish([lesson(16)]);
  const c=f.publish([]);
  const d=f.publish([]);
  const partial=f.read();
  assert.deepEqual(ids(partial),[b,a,a]);
  assert.ok(partial.entries.every(row=>!row.latest));
  assert.equal(partial.entries[0].acknowledgedAt,undefined);
  for (const id of [a,b,c,d]) await assert.rejects(f.ack(id),{status:409});
  const e=f.publish([lesson(0,'New')]);
  assert.deepEqual(ids(f.read()),[e,b,a,a]);
  assert.equal(f.read().entries[0].acknowledgedAt,undefined);
});

for (const count of [31,61]) test('Stable pagination is anchored to actor and revision across tied release times · '+count,t=>{
  const f=historyFixture(t);
  const expected=[];
  for (let i=0;i<count;i++) expected.unshift(f.publish([lesson(0)],[],{publishedAt:1000}));
  const pages=[f.read()];
  do { pages.push(f.read({after:pages.at(-1).next})); } while (pages.at(-1).next);
  assert.deepEqual(pages.map(p=>p.entries.length),count===31 ? [30,1] : [30,30,1]);
  assert.deepEqual(pages.flatMap(ids),expected);
  const {next,revision}=pages[0];
  assert.deepEqual(f.read({after:next}),pages[1]);
  f.contact(staff,'changed@gsps.edu.sg');
  assert.throws(()=>f.read({after:next}),{status:409});
  f.contact(staff,user.email);
  f.publish([lesson(2)]);
  assert.throws(()=>f.read({after:next,revision}),{status:409});
});

test('Pagination can resume inside one publication with unusually long directions',t=>{
  const f=historyFixture(t);
  const rules=Array.from({length:50},(_,i)=>rule('rule'+i,String(i)+'字'.repeat(490)));
  f.publish(Array.from({length:17},(_,p)=>lesson(p)),rules);
  const actual=[];
  let after;
  do {
    const page=f.read({after});
    assert.ok(Buffer.byteLength(JSON.stringify(page))<230*1024);
    actual.push(...page.entries.map(r=>r.period));
    after=page.next;
  } while(after);
  assert.deepEqual(actual,Array.from({length:17},(_,i)=>i));
});
