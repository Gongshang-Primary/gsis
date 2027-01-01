import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { dispatch, whatsapp } from '../server/wa.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { display, emptyDay } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const admin = {email:'admin@gsps.edu.sg', role:'admin'};
const duty = {email:'officer@gsps.edu.sg', role:'user'};
const teacher = {email:'teacher@gsps.edu.sg', role:'user'};
const quiet = () => ({id:crypto.randomUUID(), noticeMode:'quiet'});
const createDay = (...ids) => {
  const day = emptyDay(date);
  day.staff = ['a','b','c','x'].map(id => ({id,name:id.toUpperCase(),group:'EO',quota:'4',available:'1-12'}));
  day.lessons = [{id:'m',subject:'Math',className:'2A',periods:'1-3',teachers:['x']}];
  day.absences = [{id:'away',staff:'x',periods:'1-3',note:'PRIVATE'}];
  day.assignments = ids.map((staffId,i)=>({demandId:'m_'+(i+1)+':x',staffId,origin:'manual'}));
  return day;
};

// Exercise the same save transaction as the Worker. No credentials or network.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(q,...args){
    const rows = db.prepare(q).all(...args);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const env = {ADMIN_EMAILS:admin.email+',second@gsps.edu.sg',WHATSAPP_ACCESS_TOKEN:'fixture'};
  const suite = new Suite(sql,env);
  db.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT); CREATE TABLE publications(data TEXT); UPDATE wa_settings SET enabled=1');
  for (const [i,id] of ['a','b','c'].entries())
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({
      directoryName:id.toUpperCase(),email:id+'@gsps.edu.sg',mobile:'8000000'+i,
    }));
  const transactionSync = fn => {
    db.exec('BEGIN');
    try { const result=fn(); db.exec('COMMIT'); return result; }
    catch(err) { db.exec('ROLLBACK'); throw err; }
  };
  const school = {sql,env,suite,ctx:{storage:{transactionSync}},async scheduleExpiry(){}};
  const call = (operation,values={},user=admin) => whatsapp(school,user,
    {operation,date,expectedActor:user.email,...values},()=>assert.fail('No provider calls'));
  const read = () => readRoster(sql);
  writeRoster(sql,{days:{[date]:createDay('a','b')},runs:[],published:{},archive:[],onDuty:{[date]:[duty.email]}});
  const draft = (...ids) => writeRoster(sql,{...read(),days:{[date]:createDay(...ids)}});
  const save = (edit,user=admin) => {
    const {data,revision} = suite.run('roster','state',user);
    edit(data);
    return transactionSync(()=>suite.run('roster','save',user,{expectedActor:user.email,revision,data}));
  };
  const publish = (release,user=admin) => save(data=>{
    const rows = display(data.days[date]);
    data.published[date] = rows;
    (data.visibility ??= {})[date] = true;
    data.archive.push({...release,date,rows,at:new Date().toISOString()});
  },user);
  const show = visible => save(data=>{data.visibility[date]=visible;});
  const jobs = () => sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'").map(r=>JSON.parse(r.payload));
  const preview = (mode,user=admin) => call('publicationPreview',{mode},user);
  const drain = async (fail=false) => {
    const submitted = [];
    school.lastNoticeTick = Math.floor(Date.now()/60000);
    await dispatch(school, async (_,options) => {
      submitted.push(JSON.parse(options.body).to);
      if (fail) throw Error('Interrupted');
      return Response.json({messages:[{id:crypto.randomUUID()}]});
    });
    return submitted;
  };
  return {db,sql,env,read,draft,preview,call,show,publish,jobs,drain};
}

test('Quiet publishes without alerts. Changes include cancellations. All includes unchanged unsent recipients.',async t=>{
  const {read,draft,preview,publish,jobs,call} = fixture(t);
  publish(quiet());
  assert.equal(read().visibility[date],true);
  assert.equal(jobs().length,0);
  draft('a','c');
  const changed = await preview('changed',duty);
  assert.deepEqual(changed.messages.map(m=>m.name).sort(),['B','C']);
  assert.match(changed.messages.find(m=>m.name==='B').summary,/Cancelled P2/);
  assert.doesNotMatch(JSON.stringify(changed),/PRIVATE|8000000|@gsps/);
  const all = await preview('all');
  assert.deepEqual(all.messages.map(m=>m.name).sort(),['A','B','C']);
  assert.equal(jobs().length,0);
  publish(changed.release,duty);
  assert.deepEqual(jobs().map(j=>j.recipient.id).sort(),['b','c']);
  assert.throws(()=>publish(all.release),{status:409});
  const remaining = await preview('all');
  assert.deepEqual(remaining.messages.map(m=>m.name),['A']);
  publish(remaining.release);
  assert.equal(jobs().length,3);
  assert.equal((await call('dailyNotices')).messages.find(m=>m.id==='a').status,'queued');
  assert.equal((await preview('all')).messages.length,0);
  assert.throws(()=>publish(remaining.release));
});

test('Review binds the duty officer, contacts, notices, settings and assignments to this date. Failed saves roll back.',async t=>{
  const {preview,publish,read,draft,sql,db,jobs,call} = fixture(t);
  await assert.rejects(preview('all',teacher),{status:403});
  await assert.rejects(preview('bad'));
  await assert.rejects(call('categories',{enabled:[]},duty),{status:403});
  const {release} = await preview('all');
  assert.throws(()=>publish(release,duty),{status:409});
  assert.throws(()=>publish({...release,noticeMode:'changed'}),{status:409});
  assert.throws(()=>publish({...release,id:crypto.randomUUID()}),{status:409});
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','90000000') WHERE staff='a'");
  assert.throws(()=>publish(release),{status:409});
  const off = await preview('all');
  db.exec('UPDATE wa_settings SET enabled=0');
  assert.throws(()=>publish(off.release),{status:409});
  await assert.rejects(preview('all'),{status:409});
  db.exec('UPDATE wa_settings SET enabled=1');
  draft('b','a');
  assert.throws(()=>publish(off.release),{status:409});
  const current = await preview('all');
  db.exec("CREATE TRIGGER no_space BEFORE INSERT ON wa_jobs WHEN NEW.recipient LIKE '%0000' BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  assert.throws(()=>publish(current.release),/storage unavailable/);
  assert.equal(jobs().length,0);
  assert.equal(read().archive.length,0);
});

test('Hiding cancels queued notices immediately. Showing again requires a reviewed individual send.',async t=>{
  const {preview,publish,call,show,jobs,drain} = fixture(t);
  publish((await preview('changed')).release);
  assert.equal(jobs().length,2);
  show(false);
  assert.equal(jobs().length,0);
  show(true);
  assert.deepEqual(await drain(),[]);
  const {messages,publication} = await call('dailyNotices');
  assert.ok(messages.every(m=>m.status==='cancelled' && m.canSend && !m.review));
  const item = messages[0];
  const req = {publication,requestId:crypto.randomUUID(),staff:item.id,recipient:item.recipient,
    status:item.status,reviewId:item.reviewId};
  await call('dailySend',req);
  await assert.rejects(call('dailySend',req),{status:409});
  assert.equal((await drain()).length,1);
  assert.deepEqual(await drain(),[]);
});

test('Uncertain submissions and acknowledged duties cannot be replayed in later releases',async t=>{
  const {preview,publish,jobs,drain,sql,call} = fixture(t);
  const initial=quiet();
  publish(initial);
  const before=await preview('all');
  sql.exec('INSERT INTO wa_ack VALUES(?,?,?)',initial.id,'b',Date.now());
  assert.throws(()=>publish(before.release),{status:409});
  const next=await preview('all');
  assert.deepEqual(next.messages.map(m=>m.name),['A']);
  publish(next.release);
  assert.equal((await drain(true)).length,1);
  publish(quiet());
  const review=await preview('all');
  assert.equal(review.messages.length,0);
  assert.equal(jobs().length,0);
  const {messages}=await call('dailyNotices');
  assert.ok(messages.every(m=>!m.canSend && !m.review));
  assert.equal(messages.find(m=>m.id==='a').status,'uncertain');
  assert.equal(messages.find(m=>m.id==='b').acknowledged,true);
});

test('A class and group direction changes only the matching duty after reviewed publication',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-01-04T12:00:00+08:00')});
  const {read,sql,preview,publish,jobs} = fixture(t);
  const initial = read();
  const day = initial.days[date];
  day.policy.sharedCoverSubjects = ['Math'];
  Object.assign(day.lessons[0],{className:'4A, 5B · Blue',venue:'Hall'});
  day.lessons.push({...day.lessons[0],id:'second',teachers:['c'],className:'4C · Red'});
  day.absences.push({id:'away2',staff:'c',periods:'1-3'});
  day.assignments.forEach((entry,index)=>entry.demandId='m_'+(index+1)+':shared');
  writeRoster(sql,initial);
  publish(quiet());
  assert.equal(read().published[date][0].members.length,2);
  const rule = {id:'hall',text:'Meet in the hall',enabled:true,periods:[1],groups:['Blue'],levels:[4],classes:['5B']};
  writeRoster(sql,{...read(),customInstructions:[rule]});
  assert.deepEqual((await preview('changed')).messages,[]);
  writeRoster(sql,{...read(),customInstructions:[{...rule,groups:['Red'],levels:[5]}]});
  assert.deepEqual((await preview('changed')).messages,[]);
  writeRoster(sql,{...read(),customInstructions:[{...rule,levels:[5]}]});
  const next = await preview('changed');
  assert.deepEqual(next.messages.map(m=>m.name),['A']);
  assert.equal(next.messages[0].template,'conditional_relief_instruction');
  assert.match(next.messages[0].summary,/Meet in the hall/);
  assert.deepEqual(jobs(),[]);
  publish(next.release);
  assert.deepEqual(jobs().map(job=>job.recipient.id),['a']);
});

async function publishInstructions(t,time) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-01-04T'+time+'+08:00')});
  const {read,sql,preview,publish,drain,call,jobs} = fixture(t);
  publish((await preview('all')).release);
  assert.equal((await drain()).length,2);
  const rule = { id:'hall', levels:[2], classes:['2A'], periods:[1], enabled:true, text:'Meet in the hall' };
  writeRoster(sql,{...read(),customInstructions:[rule]});
  const next = await preview('all');
  assert.equal(next.messages.length,1);
  assert.equal(next.messages[0].template,'conditional_relief_instruction');
  assert.match(next.messages[0].summary,/Meet in the hall/);
  publish(next.release);
  return {preview,drain,call,jobs};
}

test('Instruction-only updates produce one notice. Uncertain delivery stays blocked for the same duties.',async t=>{
  const {preview,drain,call} = await publishInstructions(t,'12:00:00');
  assert.equal((await drain(true)).length,1);
  const after = (await call('dailyNotices')).messages.find(m=>m.id==='a');
  assert.equal(after.status,'uncertain');
  assert.equal(after.canSend,false);
  assert.equal((await preview('all')).messages.length,0);
});

test('Instruction updates at 21:30 Singapore time wait until 05:45 and dispatch once',async t=>{
  const {drain,jobs} = await publishInstructions(t,'21:30:00');
  const morning = Date.parse(date+'T05:45:00+08:00');
  assert.deepEqual(jobs().map(job=>job.dueAt),[morning]);
  assert.deepEqual(await drain(),[]);
  t.mock.timers.setTime(morning-1);
  assert.deepEqual(await drain(),[]);
  t.mock.timers.setTime(morning);
  assert.deepEqual(await drain(),['6580000000']);
  assert.deepEqual(await drain(),[]);
  assert.equal(jobs().length,0);
});

test('Dispatch preferences, missing templates and shared mobiles are respected, including after preview.',async t=>{
  const {db,call,preview,publish,jobs,read} = fixture(t);
  const initial = await preview('changed');
  await call('categories',{enabled:[],revision:0});
  assert.throws(()=>publish(initial.release),{status:409});
  const off = await preview('all');
  assert.equal(off.messages.length,0);
  assert.deepEqual(off.skipped.map(m=>m.reason),['Category off','Category off']);
  await call('categories',{enabled:['relief_assignment'],revision:1});
  db.exec("UPDATE wa_settings SET catalog='[]'");
  const noTemplate = await preview('changed');
  assert.equal(noTemplate.messages.length,0);
  assert.match(noTemplate.skipped[0].reason,/approved/);
  db.exec("UPDATE wa_settings SET catalog=NULL; UPDATE contact_profiles SET data=json_set(data,'$.mobile','80000000') WHERE staff='b'");
  const shared = await preview('changed');
  assert.equal(shared.messages.length,0);
  assert.equal(shared.skipped.length,2);
  assert.doesNotMatch(JSON.stringify(shared),/80000000/);
  publish(shared.release);
  assert.equal(jobs().length,0);
  assert.equal(read().visibility[date],true);
});

test('Manual review of an unchanged duty cannot silently follow a time change or be replayed after another release.',async t=>{
  const {call,publish,jobs,drain,preview} = fixture(t);
  publish(quiet());
  publish(quiet());
  const request = ({messages,publication}) => {
    const item=messages.find(m=>m.id==='a');
    return {publication,requestId:crypto.randomUUID(),staff:item.id,recipient:item.recipient,
      status:item.status,reviewId:item.reviewId};
  };
  const before=request(await call('dailyNotices'));
  const {timing,categories,revision} = await call('state');
  timing.periodStarts[1]='07:35';
  await call('categories',{enabled:categories.filter(c=>c.enabled).map(c=>c.key),revision,timing});
  await assert.rejects(call('dailySend',before),{status:409});
  const after=await call('dailyNotices');
  assert.match(after.messages.find(m=>m.id==='a').summary,/07:35/);
  await call('dailySend',request(after));
  assert.equal(jobs().length,1);
  assert.equal((await drain(true)).length,1);
  publish(quiet());
  assert.deepEqual((await preview('all')).messages.map(m=>m.name),['B']);
  const item=(await call('dailyNotices')).messages.find(m=>m.id==='a');
  assert.equal(item.status,'uncertain');
  assert.equal(item.canSend,false);
});

test('An interrupted provider call stays uncertain if the roster is hidden while the request is in flight.',async t=>{
  const {publish,preview,show,call,jobs,sql,drain} = fixture(t);
  publish((await preview('all')).release);
  sql.exec("UPDATE wa_jobs SET status='sending',payload=NULL WHERE recipient LIKE '%0000'");
  show(false);
  show(true);
  assert.equal(jobs().length,0);
  assert.deepEqual(await drain(),[]);
  assert.equal((await call('dailyNotices')).messages.find(m=>m.id==='a').status,'sending');
  sql.exec("UPDATE wa_jobs SET at=? WHERE status='sending'",Date.now()-120000);
  await call('state');
  const pending = (await call('dailyNotices')).messages.find(m=>m.id==='a');
  assert.equal(pending.status,'uncertain');
  assert.equal(pending.canSend,false);
  assert.equal((await preview('all')).messages.length,0);
});

test('Only a unique school login receives standard ad hoc duty links. A private link needs a separate review.',async t=>{
  const {preview,publish,jobs,call,read,sql,db} = fixture(t);
  const values = read();
  for (const person of values.days[date].staff.slice(0,2)) person.group='Daily ad hoc';
  writeRoster(sql,values);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','') WHERE staff='a'");
  const review = await preview('all');
  assert.deepEqual(review.messages.map(m=>m.name),['B']);
  assert.match(review.skipped[0].reason,/Private duties/);
  publish(review.release);
  assert.deepEqual(jobs().map(j=>j.recipient.id),['b']);
  const {messages,publication} = await call('dailyNotices');
  const a = messages.find(m=>m.id==='a');
  assert.match(a.problem,/Private duties/);
  assert.equal(a.canSend,false);
  assert.equal(a.needsPrivateLink,true);
  assert.equal(a.review,undefined);
  await assert.rejects(call('dailySend',{staff:a.id,publication,requestId:crypto.randomUUID()}),{status:409});
  assert.equal(sql.exec("SELECT COUNT(*) n FROM sqlite_master WHERE name='roster_external_links'")[0].n,0);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','b@gsps.edu.sg') WHERE staff='a'");
  const duplicate = await preview('all');
  assert.equal(duplicate.messages.length,0);
  assert.equal(duplicate.skipped.length,2);
  assert.ok(duplicate.skipped.every(m=>m.reason.includes('Private duties')));
});

test('A new email collision after queueing blocks ad hoc handoff without blocking other staff',async t=>{
  const {preview,publish,jobs,drain,read,sql,db} = fixture(t);
  const values=read();
  values.days[date].staff[0].group='Daily ad hoc';
  writeRoster(sql,values);
  publish((await preview('changed')).release);
  assert.equal(jobs().length,2);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','a@gsps.edu.sg') WHERE staff='c'");
  assert.deepEqual(await drain(),['6580000001']);
});
