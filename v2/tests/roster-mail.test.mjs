import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generateKeyPair,SignJWT} from 'jose';
import {rosterMailConnected,rosterMailRequest} from '../server/roster-mail.mjs';
import {captureDailyReport,dailyReport} from '../server/roster-daily-report.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';

const url='https://gsis.gsps.edu.sg/v2/roster-mail';
const date='2099-01-05',now=Date.parse(date+'T08:00:00+08:00');
const sender='fixture-relay@gsps.edu.sg', admin={role:'admin',email:'fixture-admin@gsps.edu.sg'};
const audience='fixture-only.apps.googleusercontent.com';
const env={ROSTER_MAIL_ENABLED:'true',ROSTER_MAIL_AUDIENCE:audience,ROSTER_MAIL_EMAIL:sender,
  LORD_SCRIPT_AUDIENCE:'lord',GOOGLE_CLIENT_ID:'web',CALENDAR_CLIENT_ID:'calendar'};
const {privateKey,publicKey}=await generateKeyPair('RS256');
const seconds=Math.floor(now/1000);
const sign=(claims={})=>new SignJWT({iss:'https://accounts.google.com',aud:audience,
  sub:'synthetic',iat:seconds,exp:seconds+600,email:sender,hd:'gsps.edu.sg',email_verified:true,...claims})
  .setProtectedHeader({alg:'RS256'}).sign(privateKey);
const request=(token,body={op:'claim'},changes={})=>new Request(changes.url || url,{
  method:changes.method || 'POST',
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...changes.headers},
  ...(changes.method==='GET'?{}:{body:JSON.stringify(body)}),
});
function school(t) {
  t.mock.method(Date,'now',()=>now);
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const recipients=[{id:'1',email:'recipient@gsps.edu.sg'},{id:'2',email:sender}];
  for (const row of recipients) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',row.id,
    JSON.stringify({...row,directoryName:'Synthetic '+row.id}));
  const rows=[{id:'lesson',period:3,absent:'Synthetic A',cover:'Synthetic B',coverStaffId:'teacher'}];
  const data={days:{[date]:{date,staff:[]}},visibility:{[date]:true},published:{[date]:rows},
    archive:[{date,id:crypto.randomUUID(),rows,at:new Date(now).toISOString()}]};
  writeRoster(sql,data);
  captureDailyReport(sql,{},data,admin,now);
  dailyReport(sql,admin,{expectedActor:admin.email,action:'save',scope:'date',version:'initial',revision:1,
    date,settings:{automatic:true,time:'08:00',subject:'Fixture',recipients}},1,now,true);
  const state={sql,env:{...env},v2Workspace:true,calls:0,suite:{role:(app,email)=>
    app==='roster' && email===admin.email?'admin':'user'}};
  state.ctx={storage:{transactionSync(fn){
    state.calls++;
    db.exec('BEGIN');
    try { const result=fn();db.exec('COMMIT');return result; }
    catch(err) {db.exec('ROLLBACK');throw err;}
  }}};
  state.run=(token,body,changes)=>rosterMailRequest(state,request(token,body,changes),publicKey);
  return state;
}

test('Dedicated Roster mail identity only. Disabled or invalid configuration stays inert.',async t=>{
  assert.equal(rosterMailConnected(env),true);
  for (const patch of [{ROSTER_MAIL_ENABLED:true},{ROSTER_MAIL_ENABLED:'false'},{ROSTER_MAIL_EMAIL:'staff@example.test'},
    {ROSTER_MAIL_AUDIENCE:''},{LORD_SCRIPT_AUDIENCE:audience},{GOOGLE_CLIENT_ID:audience},{CALENDAR_CLIENT_ID:audience}])
    assert.equal(rosterMailConnected({...env,...patch}),false);
  const app=school(t);
  const token=await sign();
  app.env.ROSTER_MAIL_ENABLED='false';
  assert.equal((await app.run(token)).status,404);
  app.env={...env};app.v2Workspace=false;
  assert.equal((await app.run(token)).status,404);
  app.v2Workspace=true;
  for (const change of [{aud:'web'},{aud:[audience,'web']},{email:admin.email},{email_verified:false},
    {hd:'other.example'},{iss:'https://invalid.example'},{exp:seconds-30},{iat:seconds-8000}]) {
    const result=await app.run(await sign(change));
    assert.equal(result.status,403);
    assert.deepEqual(await result.json(),{ok:false});
  }
  assert.equal(app.calls,0);
});

test('Neither a session, redirected target, malformed body nor client-supplied recipients can initiate a claim.',async t=>{
  const app=school(t);
  const token=await sign();
  for (const changes of [{url:url+'?anything=1'},{url:url.replace('gsis.','other.')},{method:'GET'},
    {headers:{'Content-Type':'text/plain'}},{headers:{Authorization:'','X-Verified-User':'{}'}}])
    assert.ok(!(await app.run(token,undefined,changes)).ok);
  for (const body of [{op:'claim',bcc:[admin.email]},{op:'claim',jobId:'x'.repeat(4000)},{op:'send'},
    {op:'ack',id:'bad',status:'blocked'},{op:'ack',id:crypto.randomUUID(),status:'delivered'}])
    assert.ok(!(await app.run(token,body)).ok);
  assert.equal(app.calls,0);
});

test('One signed claim under concurrent polls. Only matching acknowledgements can repeat.',async t=>{
  const app=school(t),token=await sign();
  const results=await Promise.all([app.run(token),app.run(token),app.run(token)]);
  const reports=[];
  for (const r of results) {
    assert.equal(r.status,200);
    assert.match(r.headers.get('Cache-Control'),/no-store/);
    const {ok,job}=await r.json();
    assert.equal(ok,true);
    if (job) reports.push(job);
  }
  assert.equal(reports.length,1);
  const [job]=reports;
  assert.equal(job.date,date);
  assert.deepEqual(job.bcc,['recipient@gsps.edu.sg']);
  assert.equal(job.expiresAt,now+90000);
  const ack={op:'ack',id:job.id,status:'uncertain'};
  assert.deepEqual(await (await app.run(token,ack)).json(),{ok:true});
  assert.equal((await app.run(token,ack)).status,200);
  assert.equal((await app.run(token,{...ack,status:'accepted'})).status,409);
  assert.deepEqual(await (await app.run(token)).json(),{ok:true,job:null});
  assert.equal(app.calls,7);
});

test('A failed claim rolls back the reservation and withholds private errors.',async t=>{
  const app=school(t),token=await sign();
  app.sql.exec("CREATE TRIGGER reject_mail BEFORE INSERT ON roster_daily_activity WHEN NEW.action='Mail claimed' BEGIN SELECT RAISE(ABORT,'private error'); END");
  const result=await app.run(token);
  assert.equal(result.status,503);
  assert.deepEqual(await result.json(),{ok:false});
  assert.equal(app.sql.exec('SELECT count(*) n FROM roster_daily_mail')[0].n,0);
  app.sql.exec('DROP TRIGGER reject_mail');
  assert.ok((await (await app.run(token)).json()).job);
});
