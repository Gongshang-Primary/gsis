import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { externalApi, externalAsset, manageExternal } from '../server/roster-external.mjs';

const origin = 'https://roster.test';
const date = '2099-01-05';
const staff = 'relief1', mobile = '89990001';
const admin = {email:'admin@gsps.edu.sg',role:'admin'};
const officer = {email:'duty@gsps.edu.sg',role:'user'};
const manager = {email:'manager@gsps.edu.sg',role:'power'};
const publication = crypto.randomUUID();
const command = {date, staff, publication, action:'issue', expectedActor:admin.email};
const actor = {directoryName:'Fixture helper',directoryStatus:'Active',mobile};

function fixture(t) {
  t.mock.method(Date, 'now', () => Date.parse(date + 'T07:00:00+08:00'));
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {exec(q,...args) {
    const rows=db.prepare(q).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const school = {
    sql, suite:new Suite(sql,{ADMIN_EMAILS:admin.email + ',other@gsps.edu.sg'}),
    ctx:{ storage:{transactionSync(fn) {
      db.exec('BEGIN');
      try { const result=fn(); db.exec('COMMIT'); return result; }
      catch (err) { db.exec('ROLLBACK'); throw err; }
    }}},
    lookupSession: () => admin,
  };
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",manager.email);
  const profile = (p,id=staff) => sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,JSON.stringify(p));
  profile(actor);
  const day = {date,staff:[{id:staff,group:'Daily ad hoc',available:'1-5'}],
    lessons:[{id:'l'}],absences:[],assignments:[]};
  const rows = [
    {id:'a',coverStaffId:staff,cover:'Fixture helper',absent:'Private',period:2,
      subject:'EL',className:'4A',venue:'Room 5',overrideReason:'Private reason',mobile},
    {id:'b',coverStaffId:'other',subject:'Different',period:1,className:'4B'},
  ];
  const state = {days:{[date]:day},onDuty:{[date]:[officer.email]},visibility:{[date]:true},
    published:{[date]:rows},archive:[{id:publication,date,rows}]};
  const persist = () => writeRoster(sql,state);
  persist();
  const manage = (overrides={}, user=admin) => manageExternal(school,user,
    {...command,expectedActor:user.email,...overrides});
  const issue = async () => (await manage()).path.split('#')[1];
  const request = (body, options={}) => externalApi(school,new Request(origin + '/v2/roster/api/external', {
    method:'POST', headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify(body), ...options,
  }));
  const call = (token, action='view', extra={}) => request({token,action,mobile,...extra});
  return {sql,school,state,day,rows,manage,issue,call,request,persist,profile};
}

test('one date and recipient only, no credentials in URLs, no sends and one acknowledgement', async t => {
  const {manage,call,sql} = fixture(t);
  const {path,expiresAt}=await manage({},officer);
  assert.match(path,/^\/v2\/roster\/external#[A-Za-z0-9_-]{43}$/);
  assert.equal(expiresAt,Date.parse(date+'T16:00:00Z'));
  const token=path.split('#')[1];
  assert.equal((await call(token,'ack')).status,403);
  const view=await call(token,'view',{mobile:'+65 8999 0001'});
  assert.equal(view.status,200);
  assert.equal(view.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await view.json(),{date,acknowledged:false,
    periods:[{period:2,className:'4A',subject:'EL',venue:'Room 5'}]});
  assert.equal((await call(token,'ack',{staff:'other'})).status,400);
  for (let i=0;i<2;i++) assert.deepEqual(await (await call(token,'ack')).json(),{acknowledged:true});
  assert.equal((await (await call(token)).json()).acknowledged,true);
  assert.deepEqual(sql.exec('SELECT publication,staff FROM wa_ack').map(r=>({...r})),[{publication,staff}]);
  assert.equal(sql.exec('SELECT * FROM wa_jobs').length,0);
  const rows=JSON.stringify(sql.exec('SELECT * FROM roster_external_links'));
  for (const value of [token,mobile,'Fixture helper','Private']) assert.equal(rows.includes(value),false);
});

test('only a current publisher may issue, rotate or revoke a private duty link',async t=>{
  const {school,manage,issue,call,profile}=fixture(t);
  await assert.rejects(manage({},manager),{status:403});
  await assert.rejects(manage({expectedActor:officer.email}),{status:403});
  await assert.rejects(manageExternal(school,officer,{...command,expectedActor:officer.email},'bad'),{status:403});
  await assert.rejects(manage({publication:crypto.randomUUID()}),{status:409});
  await assert.rejects(manage({date:'2099-01-06'}));
  const old=await issue(), current=await issue();
  assert.notEqual(old,current);
  assert.equal((await call(old)).status,403);
  await assert.rejects(manage({action:'revoke'},manager),{status:403});
  assert.equal((await call(current)).status,200);
  profile({...actor,directoryStatus:'Inactive'});
  assert.deepEqual(await manage({action:'revoke'},officer),{revoked:true});
  profile(actor);
  assert.equal((await call(current)).status,403);
});

test('a stale revoke cannot remove a link issued for a newer publication',async t=>{
  const {manage,issue,call,state,rows,persist}=fixture(t);
  await issue();
  const replacement=crypto.randomUUID();
  state.archive.push({id:replacement,date,rows});
  persist();
  const token=(await manage({publication:replacement})).path.split('#')[1];
  await assert.rejects(manage({action:'revoke'},officer),{status:409});
  assert.equal((await call(token)).status,200);
  for (let i=0;i<2;i++)
    assert.deepEqual(await manage({action:'revoke',publication:replacement},officer),{revoked:true});
  assert.equal((await call(token)).status,403);
});

test('wrong numbers lock the issued token across requests, and changing mobile requires reissue',async t=>{
  const {issue,call,profile}=fixture(t);
  const token=await issue();
  for (let i=0;i<5;i++) assert.equal((await call(token,'view',{mobile:'89990002'})).status,403);
  assert.equal((await call(token)).status,403);
  const next=await issue();
  assert.equal((await call(next)).status,200);
  profile({...actor,mobile:'89990002'});
  assert.equal((await call(next,'ack')).status,403);
  assert.equal((await call(next,'view',{mobile:'89990002'})).status,403);
  profile(actor);
  profile(actor,'another');
  await assert.rejects(issue(),{status:409});
});

for (const [label,change] of [
  ['hide',f=>f.state.visibility[date]=false],
  ['republish',f=>f.state.archive.push({id:crypto.randomUUID(),date,rows:f.rows})],
  ['reduced availability',f=>f.day.staff[0].available='4-5'],
  ['changed group',f=>f.day.staff[0].group='EO'],
  ['new absence',f=>f.day.absences.push({staff,periods:'2'})],
  ['withdrawal',f=>f.rows[0].coverStaffId='other'],
  ['inactivity',f=>f.profile({...actor,directoryStatus:'Inactive'})],
  ['expiry',()=>Date.now.mock.mockImplementation(()=>Date.parse(date+'T16:00:00Z'))],
]) test('existing and proposed access both fail after '+label,async t=>{
  const f=fixture(t);
  const token=await f.issue();
  assert.equal((await f.call(token)).status,200);
  change(f);
  f.persist();
  assert.equal((await f.call(token,'ack')).status,403);
  assert.equal((await f.call(token)).status,403);
  await assert.rejects(f.issue(),{status:409});
  assert.equal(f.sql.exec('SELECT * FROM wa_ack').length,0);
});

test('reject cross origin and oversized submissions and isolate the public page',async t=>{
  const {request,issue}=fixture(t);
  const body={action:'view',token:await issue(),mobile};
  assert.equal((await request(body,{headers:{Origin:'https://elsewhere.test','Content-Type':'application/json'}})).status,403);
  assert.equal((await request(body,{headers:{Origin:origin,'Content-Type':'text/plain'}})).status,403);
  assert.equal((await request({...body,extra:'x'.repeat(4096)})).status,413);
  const env={ASSETS:{fetch:async r=>{
    assert.equal(new URL(r.url).pathname,'/roster-external');
    return new Response(await readFile(new URL('../public/roster-external.html',import.meta.url)));
  }}};
  const page=await externalAsset(env,new Request(origin+'/v2/roster/external'));
  assert.equal(page.headers.get('Referrer-Policy'),'no-referrer');
  assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
  assert.equal((await page.text()).includes(body.token),false);
});

test('Hiding and revealing a publication permanently revokes an unvisited private link without erasing acknowledgement', async t=>{
  const {sql,state,issue,persist,call}=fixture(t);
  const {changeNotices}=await import('../server/wa.mjs');
  const token=await issue();
  sql.exec('INSERT INTO wa_ack VALUES(?,?,?)',publication,staff,Date.now());
  for (const visible of [false,true]) {
    const before=structuredClone(state);
    state.visibility[date]=visible;
    persist();
    changeNotices(sql,'roster',state,before,admin.email,1);
  }
  assert.equal((await call(token)).status,403);
  const fresh=await issue();
  assert.equal((await (await call(fresh)).json()).acknowledged,true);
  assert.equal(sql.exec('SELECT count(*) n FROM wa_jobs')[0].n,0);
});

test('Ad hoc links cannot follow a duty from a recorded login to a new or missing school account',async t=>{
  const {sql,issue,call,profile}=fixture(t);
  const email='relief@gsps.edu.sg';
  profile({...actor,email});
  sql.exec('INSERT INTO roster_personal_links VALUES(?,?,?,?)',publication,staff,email,JSON.stringify({absent:[]}));
  const token=await issue();
  assert.equal((await call(token)).status,200);
  profile({...actor,email:'replacement@gsps.edu.sg'});
  assert.equal((await call(token,'ack')).status,403);
  await assert.rejects(issue(),{status:409});
  profile(actor);
  await assert.rejects(issue(),{status:409});
  assert.equal(sql.exec('SELECT 1 FROM wa_ack').length,0);
});

test('An older ad hoc duty with no frozen email cannot follow a replacement mobile or login',async t=>{
  const {sql,issue,call,profile}=fixture(t);
  const token=await issue();
  sql.exec('INSERT INTO contact_legacy_accounts VALUES(?,?)',staff,'');
  profile({...actor,email:'changed@gsps.edu.sg'});
  assert.equal((await call(token)).status,403);
  await assert.rejects(issue(),{status:409});
  profile({...actor,mobile:'89990002'});
  await assert.rejects(issue(),{status:409});
});
