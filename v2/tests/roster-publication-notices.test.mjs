import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { recordAbsenceAccounts } from '../server/roster-arrangement-links.mjs';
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
  const publish = (release,user=admin,visible=true) => save(data=>{
    const rows = display(data.days[date]);
    data.published[date] = rows;
    (data.visibility ??= {})[date] = visible;
    data.archive.push({...release,date,rows,at:new Date().toISOString()});
  },user);
  const show = visible => save(data=>{data.visibility[date]=visible;});
  const jobs = () => sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'").map(r=>JSON.parse(r.payload));
  const preview = (mode,user=admin) => call('publicationPreview',{mode},user);
  const drain = async (fail=false,wake=false) => {
    const submitted = [];
    if (!wake) school.lastNoticeTick = Math.floor(Date.now()/60000);
    await dispatch(school, async (_,options) => {
      submitted.push(JSON.parse(options.body).to);
      if (fail==='reject') return Response.json({error:{code:100}},{status:400});
      if (fail) throw Error('Interrupted');
      return Response.json({messages:[{id:crypto.randomUUID()}]});
    });
    return submitted;
  };
  return {db,sql,env,read,draft,preview,call,show,publish,jobs,drain};
}

async function bells(call, changes) {
  const {timing,categories,revision} = await call('state');
  Object.assign(timing.periodStarts,changes);
  await call('categories',{enabled:categories.filter(c=>c.enabled).map(c=>c.key),revision,timing});
}
const at = time => Date.parse(date+'T'+time+':00+08:00');
const acknowledge = (call,id,publication) => call('ack',{publication},{email:id+'@gsps.edu.sg',role:'user'});
const manualRequest = (daily,id) => {
  const {recipient,status,reviewId} = daily.messages.find(row=>row.id===id);
  return {publication:daily.publication,requestId:crypto.randomUUID(),staff:id,recipient,status,reviewId};
};

test('Bell comparison uses the assigned start and end only, binds review, and leaves old receipts intact',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {call,publish,draft,preview,sql,jobs,drain}=fixture(t);
  draft('a','b','c');
  const original=quiet();
  publish(original);
  for (const id of ['a','b','c']) await acknowledge(call,id,original.id);
  await bells(call,{2:'08:10'});
  const changed=await preview('changed',duty);
  assert.deepEqual(changed.messages.map(m=>[m.name,m.template]),[['A','relief_updated'],['B','relief_updated']]);
  assert.match(changed.messages[0].summary,/P1.*07:30 to 08:00.*07:30 to 08:10/);
  assert.match(changed.messages[1].summary,/P2.*08:00 to 08:30.*08:10 to 08:30/);
  assert.doesNotMatch(JSON.stringify(changed.messages),/Cancelled|PRIVATE|8000000|@gsps/);
  assert.deepEqual((await preview('all')).messages.map(m=>m.name),['A','B']);
  await bells(call,{2:'08:05'});
  assert.throws(()=>publish(changed.release,duty),{status:409});
  const reviewed=await preview('changed');
  publish(reviewed.release);
  const receipts=id=>sql.exec('SELECT staff FROM wa_ack WHERE publication=? ORDER BY staff',id).map(r=>r.staff);
  assert.deepEqual(receipts(original.id),['a','b','c']);
  assert.deepEqual(receipts(reviewed.release.id),['c']);
  assert.deepEqual(jobs().map(j=>j.recipient.id),['a','b']);
  assert.deepEqual((await preview('changed')).messages,[]);
  publish(quiet());
  assert.equal((await drain()).length,2);
  assert.deepEqual((await preview('all')).messages,[]);
});

test('A quiet bell update waits for an explicit reviewed recipient and survives a second quiet publication',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {call,publish,jobs,drain}=fixture(t);
  const first=quiet();
  publish(first);
  await acknowledge(call,'a',first.id);
  await bells(call,{1:'07:35'});
  publish(quiet());
  const before=await call('dailyNotices');
  assert.equal(before.messages.find(r=>r.id==='a').timingHeld,true);
  assert.equal(before.messages.find(r=>r.id==='b').timingHeld,undefined);
  publish(quiet());
  await assert.rejects(call('dailySend',manualRequest(before,'a')),{status:409});
  const daily=await call('dailyNotices'), target=daily.messages.find(r=>r.id==='a');
  assert.ok(target.review);
  assert.match(target.summary,/P1.*07:30 to 08:00.*07:35 to 08:00/);
  assert.equal(jobs().length,0);
  t.mock.timers.setTime(at('07:15'));
  assert.deepEqual(await drain(false,true),[]);
  await assert.rejects(call('dailySend',manualRequest(daily,'a'),teacher),{status:403});
  const current=await call('dailyNotices');
  const request=manualRequest(current,'a');
  await call('dailySend',request);
  await assert.rejects(call('dailySend',request),{status:409});
  assert.equal((await call('dailyNotices')).messages.find(r=>r.id==='a').timingHeld,undefined);
  assert.equal(jobs().length,1);
  assert.deepEqual(await drain(),['6580000000']);
  t.mock.timers.setTime(at('07:16'));
  assert.deepEqual(await drain(false,true),[]);
  t.mock.timers.setTime(at('07:40'));
  assert.deepEqual(await drain(false,true),['6580000001']);
});

test('A hidden bell update compares against the visible schedule and never broadcasts on reveal',async t=>{
  const {call,publish,preview,show,jobs}=fixture(t);
  const old=quiet();
  publish(old);
  await acknowledge(call,'a',old.id);
  await bells(call,{1:'07:35'});
  publish({id:crypto.randomUUID()},admin,false);
  await bells(call,{1:'07:45'});
  const fresh=await preview('changed');
  assert.match(fresh.messages[0].summary,/07:30 to 08:00.*07:45 to 08:00/);
  assert.doesNotMatch(fresh.messages[0].summary,/07:35/);
  show(true);
  assert.deepEqual(jobs(),[]);
  const daily=await call('dailyNotices');
  const target=daily.messages.find(r=>r.id==='a');
  assert.equal(target.timingHeld,true);
  assert.match(target.summary,/07:30 to 08:00.*07:35 to 08:00/);
  assert.doesNotMatch(target.summary,/07:45/);
});

test('Older publications without clock evidence need fresh review and never trigger a mass update on upgrade',async t=>{
  const {sql,call,publish,preview,jobs}=fixture(t);
  const first=quiet();
  publish(first);
  await acknowledge(call,'a',first.id);
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes')");
  const before=await call('dailyNotices');
  assert.equal(before.messages.find(r=>r.id==='a').acknowledged,true);
  assert.equal(jobs().length,0);
  const changes=await preview('changed');
  assert.equal(changes.messages.length,2);
  assert.match(changes.messages[0].summary,/unverified/i);
  publish({id:crypto.randomUUID()});
  assert.deepEqual(jobs(),[]);
  assert.ok((await call('dailyNotices')).messages.every(m=>m.timingHeld && !m.acknowledged));
  const mine=new Suite(sql,{}).run('roster','state',{email:'a@gsps.edu.sg',role:'user'}).waDuties[date];
  assert.equal(mine.earlierHours,undefined);
});

test('Earlier bells stay with the original teacher after review and never transfer to another login',async t=>{
  const {sql,env,call,publish,preview}=fixture(t);
  publish(quiet());
  await bells(call,{1:'07:35'});
  publish((await preview('changed')).release);
  const suite=new Suite(sql,env);
  const mine=id=>suite.run('roster','state',{role:'user',email:id+'@gsps.edu.sg'}).waDuties[date];
  assert.deepEqual(mine('a').earlierHours,{1:'07:30 to 08:00'});
  assert.equal(mine('b').earlierHours,undefined);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','other@gsps.edu.sg') WHERE staff='a'");
  assert.equal(mine('other'),undefined);
  await bells(call,{1:'07:40'});
  publish(quiet());
  assert.equal(mine('other').earlierHours,undefined);
});

test('Settings alone do not move a reminder or SMC warning for already published hours',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {call,publish,drain}=fixture(t);
  publish(quiet());
  await bells(call,{1:'07:45'});
  t.mock.timers.setTime(at('07:10'));
  assert.deepEqual(await drain(false,true),['6580000000']);
  t.mock.timers.setTime(at('07:20'));
  assert.deepEqual((await call('rosterWarnings')).pending,[{name:'A',period:1,minutes:10}]);
  t.mock.timers.setTime(at('07:25'));
  assert.deepEqual(await drain(false,true),[]);
});

for (const stale of [false,true]) test('Queued reminders from before the upgrade follow the frozen bell · stale '+stale,async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,publish,drain,jobs}=fixture(t);
  publish(quiet());
  sql.exec(`CREATE TRIGGER hold AFTER INSERT ON wa_jobs WHEN NEW.status='queued' BEGIN
    UPDATE wa_jobs SET due=due+60000 WHERE id=NEW.id;
  END`);
  t.mock.timers.setTime(at('07:10'));
  assert.deepEqual(await drain(false,true),[]);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].ruleKey,'relief_reminder');
  if (stale) sql.exec("UPDATE wa_jobs SET payload=json_set(payload,'$.expiresAt',?)",at('07:45'));
  t.mock.timers.setTime(at('07:11'));
  assert.deepEqual(await drain(),stale ? [] : ['6580000000']);
});

test('A partial absence release uses published bells for both cancellation and unchanged receipts',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,env,publish,call,jobs}=fixture(t);
  const original=quiet();
  publish(original);
  await acknowledge(call,'a',original.id);
  await bells(call,{2:'08:10'});
  const suite=new Suite(sql,env);
  const state=user=>suite.run('roster','state',user);
  suite.run('roster','save',admin,{revision:state(admin).revision,expectedActor:admin.email,
    data:{releaseAbsence:{date,id:'away',periods:[2],confirmed:true}}});
  const saved=state({role:'user',email:'a@gsps.edu.sg'}).waDuties[date];
  assert.equal(saved.acknowledged,true);
  assert.equal(saved.periodTimes[1],'07:30 to 08:00');
  assert.deepEqual(jobs().map(j=>j.recipient.id),['b']);
  assert.match(jobs()[0].fields.changed_or_cancelled_duties,/Cancelled.*P2.*08:00/);
  const current=await call('dailyNotices');
  assert.equal(current.messages.find(m=>m.id==='a').timingHeld,undefined);
  assert.match(current.messages.find(m=>m.id==='b').summary,/Cancelled.*P2.*08:00/);
});

test('Reviewing a held batch uses the original duty key after an unchanged republication',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {call,publish,preview,jobs,drain}=fixture(t);
  publish(quiet());
  await bells(call,{1:'07:35'});
  publish(quiet());
  publish(quiet());
  const daily=await call('dailyNotices',{},duty);
  const reviews=daily.messages.flatMap(m=>m.review ? [m.review] : []);
  assert.deepEqual(reviews.map(r=>r.staff),['a']);
  const request={publication:daily.publication,reviews,requestId:crypto.randomUUID()};
  await assert.rejects(call('dailyBatch',{...request,reviews:[]}),{status:409});
  await assert.rejects(call('dailyBatch',request,teacher),{status:403});
  await assert.rejects(call('dailyBatch',request,admin),{status:409});
  await call('dailyBatch',request,duty);
  await assert.rejects(call('dailyBatch',request,duty),{status:409});
  assert.equal(jobs().length,1);
  publish(quiet());
  assert.equal((await call('dailyNotices')).messages.find(r=>r.id==='a').status,'queued');
  assert.deepEqual((await preview('all')).messages.map(m=>m.name),['B']);
  assert.deepEqual(await drain(),['6580000000']);
  assert.deepEqual(await drain(),[]);
});

test('A new bell cannot authorize a second submission after uncertain delivery',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {call,publish,preview,drain}=fixture(t);
  publish((await preview('changed')).release);
  assert.equal((await drain(true)).length,2);
  await bells(call,{1:'07:35'});
  const next=await preview('changed');
  assert.deepEqual(next.messages,[]);
  assert.match(next.skipped[0].reason,/uncertain/);
  publish(next.release);
  publish(quiet());
  await bells(call,{1:'07:40'});
  publish(quiet());
  const daily=await call('dailyNotices');
  const a=daily.messages.find(m=>m.id==='a');
  assert.equal(a.canSend,false);
  assert.equal(a.status,'uncertain');
  assert.equal(a.timingHeld,true);
  assert.deepEqual((await preview('all')).messages,[]);
  t.mock.timers.setTime(at('07:20'));
  assert.deepEqual(await drain(false,true),[]);
});

test('After an early review, the current bell gives one reminder and one duty officer escalation',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,call,publish,preview,drain}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','officer',
    JSON.stringify({directoryName:'Officer',email:duty.email,mobile:'80000004'}));
  publish(quiet());
  await bells(call,{1:'07:35'});
  publish((await preview('changed')).release);
  assert.deepEqual(await drain(),['6580000000']);
  publish(quiet());
  t.mock.timers.setTime(at('07:10'));
  assert.deepEqual(await drain(false,true),[]);
  t.mock.timers.setTime(at('07:15'));
  assert.deepEqual(await drain(false,true),['6580000000']);
  t.mock.timers.setTime(at('07:25'));
  assert.deepEqual(await drain(false,true),['6580000004']);
  t.mock.timers.setTime(at('07:26'));
  assert.deepEqual(await drain(false,true),[]);
});

test('A held period stays quiet through an unrelated assignment while other alerts still work',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {draft,publish,call,jobs,drain,sql}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','officer',
    JSON.stringify({directoryName:'Officer',email:duty.email,mobile:'80000004'}));
  publish(quiet());
  await bells(call,{1:'07:35'});
  publish(quiet());
  draft('a','b','a');
  publish({id:crypto.randomUUID()});
  const [addition]=jobs().filter(job=>job.templateKey==='relief_assignment');
  assert.match(addition.fields.lessons_periods_venues,/P3/);
  assert.doesNotMatch(addition.fields.lessons_periods_venues,/P1/);
  await drain();
  assert.equal((await call('dailyNotices')).messages.find(r=>r.id==='a').timingHeld,true);
  t.mock.timers.setTime(at('07:25'));
  assert.deepEqual(await drain(false,true),[]);
  assert.deepEqual((await call('rosterWarnings')).pending,[{name:'A',period:1,minutes:10}]);
  t.mock.timers.setTime(at('07:40'));
  assert.deepEqual(await drain(false,true),['6580000001']);
  t.mock.timers.setTime(at('07:50'));
  assert.deepEqual(await drain(false,true),['6580000004']);
  t.mock.timers.setTime(at('08:10'));
  assert.deepEqual(await drain(false,true),['6580000000']);
});

for (const received of [true,false])
test('An unchanged period for the same teacher retains its original reminder eligibility · prior receipt '+received, async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {draft,publish,call,drain}=fixture(t);
  draft('a','a');
  const initial=quiet();
  publish(initial);
  if (received) await acknowledge(call,'a',initial.id);
  await bells(call,{1:'07:35'});
  publish(quiet());
  t.mock.timers.setTime(at('07:15'));
  assert.deepEqual(await drain(false,true),[]);
  t.mock.timers.setTime(at('07:40'));
  assert.deepEqual(await drain(false,true),received?[]:['6580000000']);
  t.mock.timers.tick(60000);
  assert.deepEqual(await drain(false,true),[]);
});

test('With timing messages disabled the teacher can acknowledge, and review does not override the setting',async t=>{
  const {call,publish,preview,jobs}=fixture(t);
  publish(quiet());
  await bells(call,{1:'07:35'});
  const {categories,revision}=await call('state');
  await call('categories',{revision,enabled:categories.filter(c=>c.enabled && c.key!=='relief_updated').map(c=>c.key)});
  const reviewed=await preview('changed');
  assert.deepEqual(reviewed.messages,[]);
  assert.equal(reviewed.skipped[0].reason,'Category off');
  publish(reviewed.release);
  const daily=await call('dailyNotices');
  const item=daily.messages.find(r=>r.id==='a');
  assert.equal(item.timingHeld,true);
  assert.equal(item.canSend,false);
  await acknowledge(call,'a',daily.publication);
  assert.equal((await call('dailyNotices')).messages.find(r=>r.id==='a').timingHeld,undefined);
  assert.deepEqual(jobs(),[]);
});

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
  // Changing settings invalidates the review, but only a publication can
  // change the times in the message a teacher actually receives.
  assert.match(after.messages.find(m=>m.id==='a').summary,/07:30/);
  assert.doesNotMatch(after.messages.find(m=>m.id==='a').summary,/07:35/);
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

test('Published private instructions, assignment receipts and acknowledgements stay with the published account', async t=>{
  const {publish,preview,call,db,read,sql,jobs,draft} = fixture(t);
  const data = read();
  data.customInstructions = [{id:'secure',text:'Only for this cover',enabled:true,periods:[1],levels:[],classes:['2A'],groups:[]}];
  writeRoster(sql,data);
  const initial = quiet();
  publish(initial);
  const user = email => ({email:email+'@gsps.edu.sg',role:'user'});
  const duties = id => new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'}).run('roster','state',user(id)).waDuties[date];
  assert.match(duties('a').periods[0].instruction,/Only for this cover/);
  await call('ack',{publication:initial.id},user('a'));
  await call('ack',{publication:initial.id},user('b'));
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','other@gsps.edu.sg') WHERE staff='a'");
  assert.equal(duties('a'),undefined);
  assert.equal(duties('other'),undefined);
  await assert.rejects(call('ack',{publication:initial.id},user('other')),{status:409});
  const status = (await call('dailyNotices')).messages.find(m=>m.id==='a');
  assert.equal(status.canSend,false);
  assert.equal(status.recipient,'');
  assert.match(status.problem,/account/i);
  const next = await preview('changed');
  assert.deepEqual(next.messages.map(r=>[r.name,r.template]),[
    ['A','relief_assignment'], ['A','conditional_relief_instruction']]);
  assert.doesNotMatch(JSON.stringify(next.messages),/Cancelled/);
  publish(next.release);
  assert.equal(duties('other').acknowledged,false);
  assert.equal(duties('b').acknowledged,true);
  assert.deepEqual(jobs().map(job=>job.recipient.email),[user('other').email,user('other').email]);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','again@gsps.edu.sg') WHERE staff='a'");
  draft('c','b');
  const replacement = await preview('changed');
  assert.deepEqual(replacement.messages.map(m=>[m.name,m.template]),[
    ['C','relief_assignment'], ['C','conditional_relief_instruction']]);
  assert.match(replacement.skipped.find(m=>m.name==='A').reason,/account/i);
  publish(quiet());
  const daily = await call('dailyNotices');
  assert.equal(daily.messages.some(m=>m.id==='a' && (m.recipient || m.canSend)),false);
});

test('A contact absent or ambiguous at publication cannot claim earlier duties by editing Contacts',async t=>{
  const {publish,call,db,sql,preview}=fixture(t);
  const user = {role:'user',email:'a@gsps.edu.sg'};
  const initial = quiet();
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','A@gsps.edu.sg') WHERE staff='b'");
  db.exec("DELETE FROM contact_profiles WHERE staff='c'");
  const before = await preview('all');
  assert.equal(before.messages.length,0);
  publish(initial);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','b@gsps.edu.sg') WHERE staff='b'");
  const response = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'}).run('roster','state',user);
  assert.equal(response.waDuties[date],undefined);
  await assert.rejects(call('ack',{publication:initial.id},user),{status:409});
  assert.ok((await call('dailyNotices')).messages.every(m=>!m.canSend));
});

test('A legacy upgrade protects only previously assigned accounts across replacement, deletion and restart',async t=>{
  const {sql,db,read,call,publish}=fixture(t);
  const record=read();
  record.days[date].staff.find(p=>p.id==='b').group='Daily ad hoc';
  const rows=display(record.days[date]);
  const id=crypto.randomUUID();
  // Simulate storage from the release before the restriction existed.
  db.exec('DROP TABLE contact_legacy_accounts');
  record.archive=[{id,date,rows,at:new Date().toISOString()}];
  record.published={[date]:rows};
  record.visibility={[date]:true};
  writeRoster(sql,record);
  db.exec("DELETE FROM contact_profiles WHERE staff='b'");
  const actor=name=>({email:name+'@gsps.edu.sg',role:'user'});
  const duties=name=>new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'}).run('roster','state',actor(name)).waDuties[date];
  assert.equal(duties('a').legacyAccount,true);
  assert.equal((await call('dailyNotices')).legacyAccount,true);
  const stored=()=>sql.exec('SELECT staff,email FROM contact_legacy_accounts ORDER BY staff').map(row=>[row.staff,row.email]);
  const first=stored();
  assert.deepEqual(first,[['a',actor('a').email],['b',''],['x','']]);
  await call('ack',{publication:id},actor('a'));
  db.exec("DELETE FROM contact_profiles WHERE staff='a'");
  for (const [staff,name] of [['a','replacement'],['b','b']])
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',staff,JSON.stringify({email:actor(name).email,
      directoryName:staff.toUpperCase(),mobile:staff==='a'?'80000000':'80000001'}));
  for (const name of ['replacement','b']) {
    assert.equal(duties(name),undefined);
    await assert.rejects(call('ack',{publication:id},actor(name)),{status:409});
  }
  assert.deepEqual(stored(),first);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','','$.mobile','89999999') WHERE staff='b'");
  const blocked=(await call('dailyNotices')).messages.find(row=>row.id==='b');
  assert.match(blocked.problem,/account/i);
  assert.equal(blocked.needsPrivateLink,undefined);
  publish(quiet());
  assert.equal(duties('replacement').acknowledged,false);
  assert.equal(duties('replacement').legacyAccount,undefined);
  assert.deepEqual(stored(),first);
});

test('A queued notice, later preview and scheduled reminder cannot follow a changed school login',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(date+'T06:00:00+08:00')});
  const {db,preview,publish,jobs,call,drain,draft,sql} = fixture(t);
  draft('a');
  publish((await preview('changed')).release);
  assert.equal(jobs().length,1);
  // Keep the same teacher name and number. Only the login changed.
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','another@gsps.edu.sg') WHERE staff='a'");
  assert.deepEqual(await drain(),[]);
  assert.equal(sql.exec("SELECT status FROM wa_jobs WHERE name='relief_assignment'")[0].status,'cancelled');
  t.mock.timers.setTime(Date.parse(date+'T07:10:00+08:00'));
  const review=await call('preview');
  assert.ok(review.messages.some(r=>r.templateKey==='relief_reminder' && r.status==='Blocked'));
  assert.doesNotMatch(JSON.stringify(review),/Math|2A|0000|another@/);
  const daily = await call('dailyNotices');
  assert.deepEqual(daily.messages.map(m=>[m.canSend,m.recipient]),[[false,'']]);
  assert.equal(jobs().length,0);
});

test('Changing an account between hidden publication and reveal cannot transfer a duty or its previous acknowledgement',async t=>{
  const {db,sql,publish,call,read,show,jobs}=fixture(t);
  const initial=quiet(), user=email=>({role:'user',email});
  const a=user('a@gsps.edu.sg'), other=user('changed@gsps.edu.sg');
  publish(initial);
  await call('ack',{publication:initial.id},a);
  show(false);
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  const state=who=>suite.run('roster','state',who);
  const data=read(), rows=data.published[date], hidden=crypto.randomUUID();
  data.archive.push({date,rows,id:hidden,at:new Date().toISOString()});
  suite.run('roster','save',admin,{data,expectedActor:admin.email,revision:state(admin).revision});
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','changed@gsps.edu.sg') WHERE staff='a'");
  show(true);
  for (const who of [a,other]) {
    assert.equal(state(who).waDuties[date],undefined);
    await assert.rejects(call('ack',{publication:hidden},who),{status:409});
  }
  assert.equal(jobs().some(job=>job.recipient.id==='a'),false);
  assert.equal(sql.exec('SELECT staff FROM wa_ack WHERE publication=?',hidden).length,0);
  const replacement=quiet();
  publish(replacement);
  assert.equal(state(other).waDuties[date].acknowledged,false);
  assert.equal(sql.exec('SELECT staff FROM wa_ack WHERE publication=?',replacement.id).length,0);
});

test('Existing personal links without a marker stay authoritative through upgrade and partial release',async t=>{
  const {sql,db,publish,env,call}=fixture(t);
  const first=quiet();
  publish(first);
  // Storage from a version that saved timetable links without the log flag.
  db.exec("DROP TABLE contact_legacy_accounts; UPDATE roster_logs SET detail=json_remove(detail,'$.accountLinks')");
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','replacement@gsps.edu.sg') WHERE staff='a'");
  const upgraded=new Suite(sql,env);
  const replacement={email:'replacement@gsps.edu.sg',role:'user'};
  const state=user=>upgraded.run('roster','state',user);
  assert.equal(state(replacement).waDuties[date],undefined);
  assert.equal(sql.exec('SELECT staff FROM contact_legacy_accounts').length,0);
  upgraded.run('roster','save',admin,{revision:state(admin).revision,expectedActor:admin.email,
    data:{releaseAbsence:{date,id:'away',periods:[2],confirmed:true}}});
  const latest=state(admin).data.archive.at(-1);
  assert.notEqual(latest.id,first.id);
  assert.equal(state(replacement).waDuties[date],undefined);
  await assert.rejects(call('ack',{publication:latest.id},replacement),{status:409});
  assert.equal((await call('dailyNotices')).messages.find(m=>m.id==='a').canSend,false);
  assert.equal(sql.exec('SELECT email FROM roster_personal_links WHERE publication=? AND staff=?',latest.id,'a')[0].email,
    'a@gsps.edu.sg');
});

test('Legacy migration reads chunked shared absences, ignores recess keys and skips damaged records', t=>{
  const {sql,db,read,env}=fixture(t);
  const old=read(), id=crypto.randomUUID();
  const shared={id:'lesson_1:shared',coverStaffId:'a',period:1};
  const rows=[shared,{id:'recess:playground:2',coverStaffId:null,period:2}];
  old.archive=[{date,id,rows,sharedAbsences:{[shared.id]:['b','x']},padding:'x'.repeat(160000)}];
  old.published={[date]:rows};
  old.visibility={[date]:false};
  writeRoster(sql,old);
  assert.ok(sql.exec("SELECT seq FROM suite_roster_data WHERE part=?",'snapshot/'+id).length>1);
  db.exec("DROP TABLE contact_legacy_accounts; INSERT INTO suite_roster_data VALUES('snapshot/broken',1,'invalid')");
  new Suite(sql,env);
  const rowsFor=()=>sql.exec('SELECT staff,email FROM contact_legacy_accounts ORDER BY staff').map(r=>[r.staff,r.email]);
  assert.deepEqual(rowsFor(),[['a','a@gsps.edu.sg'],['b','b@gsps.edu.sg'],['x','']]);
  db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','changed@gsps.edu.sg') WHERE staff='a'");
  new Suite(sql,env);
  assert.equal(rowsFor()[0][1],'a@gsps.edu.sg');
});

test('A Contacts batch swapping two addresses cannot swap their existing duties or acknowledgements', async t=>{
  const {Contacts}=await import('../server/contacts.mjs');
  const {sql,db,env,publish,call}=fixture(t);
  db.exec('CREATE UNIQUE INDEX fixture_profile ON contact_profiles(staff)');
  const people=['a','b'].map((staff,index)=>({staff,id:crypto.randomUUID(),
    account:{role:'user',email:staff+'@gsps.edu.sg'},period:index+1}));
  for (const {id,staff} of people)
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryId',?) WHERE staff=?",id,staff);
  const contacts=new Contacts(sql,{sql},env);
  const suite=new Suite(sql,env);
  const mine=who=>suite.run('roster','state',who).waDuties[date];
  const initial=quiet();
  publish(initial);
  for (const {account,period} of people) {
    assert.equal(mine(account).periods[0].period,period);
    await call('ack',{publication:initial.id},account);
  }
  const changes=people.map(({id,account},i)=>({id,field:'GSPS email',expected:account.email,value:people[1-i].account.email}));
  contacts.run(admin,'save-data',{changes,expectedActor:admin.email,requestId:crypto.randomUUID()});
  for (const {account} of people) {
    assert.equal(mine(account),undefined);
    await assert.rejects(call('ack',{publication:initial.id},account),{status:409});
  }
  assert.ok((await call('dailyNotices')).messages.every(message=>!message.canSend));
  publish(quiet());
  for (const [i,{account}] of people.entries()) {
    assert.equal(mine(account).periods[0].period,people[1-i].period);
    assert.equal(mine(account).acknowledged,false);
  }
});

for (const mode of ['quiet','changed']) test('A teacher note follows the reviewed publication audience · '+mode,async t=>{
  const {sql,env,publish,preview,jobs,show}=fixture(t);
  const teacher={email:'x@gsps.edu.sg',role:'user'};
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','x',JSON.stringify({
    directoryName:'X',email:teacher.email,mobile:'80000003',
  }));
  const suite=new Suite(sql,env);
  const state=user=>suite.run('roster','state',user);
  recordAbsenceAccounts(sql,{},readRoster(sql));
  const before=state(teacher);
  const text='Private instructions only for current relief'.padEnd(8000,'x');
  suite.run('roster','save',teacher,{revision:before.revision,expectedActor:teacher.email,data:{
    lessonAction:{date,id:before.exchange[date].blocks[0].id,action:'instruct',text},
  }});
  const review=mode==='quiet' ? {release:quiet(),messages:[]} : await preview(mode);
  publish(review.release);
  assert.ok(state({email:'a@gsps.edu.sg',role:'user'}).waDuties[date].periods[0].instruction.includes(text));
  assert.equal(jobs().length,review.messages.length);
  assert.equal(jobs().filter(job=>job.exchangeId).length,mode==='quiet'?0:2);
  assert.doesNotMatch(JSON.stringify([review.messages,jobs()]),/Private instructions only|xxxx/);
  if (mode==='changed') for (const job of jobs().filter(job=>job.exchangeId)) {
    assert.match(job.fields.conditional_instruction,/My Relief Duties/);
    assert.ok(job.fields.absent_teacher_contact.endsWith('publication='+review.release.id+'#Duties'));
  }
  show(false);
  assert.equal(jobs().length,0);
});

test('A later bell cannot release a started lesson, even for an officer, or send a cancellation', async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,env,publish,call,jobs,read}=fixture(t);
  const first=quiet();
  publish(first);
  await acknowledge(call,'a',first.id);
  await bells(call,{1:'07:45',2:'08:10'});
  const suite=new Suite(sql,env);
  const state=user=>suite.run('roster','state',user);
  const release=(user,periods)=>suite.run('roster','save',user,{
    revision:state(user).revision,expectedActor:user.email,
    data:{releaseAbsence:{date,id:'away',periods,confirmed:true}},
  });
  t.mock.timers.setTime(at('07:30'));
  for (const user of [admin,duty]) {
    assert.deepEqual(state(user).timetableAbsences[0].periods,[2,3]);
    assert.throws(()=>release(user,[1,2]),{status:409});
  }
  assert.deepEqual(jobs(),[]);
  assert.equal(read().archive.length,1);
  release(duty,[2]);
  const result=state({role:'user',email:'a@gsps.edu.sg'});
  assert.deepEqual(read().published[date].map(r=>r.period),[1,3]);
  assert.equal(result.waDuties[date].acknowledged,true);
  assert.equal(result.waDuties[date].periodTimes[1],'07:30 to 08:00');
  assert.deepEqual(jobs().map(j=>j.recipient.id),['b']);
  assert.match(jobs()[0].fields.changed_or_cancelled_duties,/Cancelled.*P2.*08:00/);
  assert.throws(()=>release(admin,[1]),{status:409});
});

test('A started duty retains its whole published clock while a later assignment is reviewed', async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,env,publish,draft,preview,call,jobs}=fixture(t);
  const first=quiet();
  publish(first);
  await acknowledge(call,'a',first.id);
  await bells(call,{1:'07:45',2:'08:10',3:'08:50'});
  const earlier=await preview('changed');
  t.mock.timers.setTime(at('07:35'));
  assert.throws(()=>publish(earlier.release),{status:409});
  const suite=new Suite(sql,env);
  const state=user=>suite.run('roster','state',user);
  const {clockReview}=await import('../public/roster-issued-hours.js');
  const officer=state(duty);
  assert.match(clockReview(date,officer.periodStarts,officer.issuedClock),/whole day.*P3 08:30 to 09:00/);
  assert.equal(state(teacher).issuedClock,undefined);
  draft('c','b');
  await assert.rejects(preview('changed'),/P1 has started/);
  assert.throws(()=>publish(quiet()),/P1 has started/);
  draft('a','b','c');
  const reviewed=await preview('changed');
  assert.deepEqual(reviewed.messages.map(m=>m.name),['C']);
  assert.match(reviewed.messages[0].summary,/P3.*08:30/);
  publish(reviewed.release);
  assert.deepEqual(jobs().map(j=>j.recipient.id),['c']);
  const saved=state({role:'user',email:'a@gsps.edu.sg'}).waDuties[date];
  assert.equal(saved.periodTimes[1],'07:30 to 08:00');
  assert.equal(saved.periodTimes[3],'08:30 to 09:00');
  assert.equal(saved.acknowledged,true);
  assert.deepEqual((await preview('changed')).messages,[]);
});

test('Changing only later bells still permits a reviewed clock update for later duties', async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {publish,draft,preview,call}=fixture(t);
  draft('a','b','c');
  publish(quiet());
  t.mock.timers.setTime(at('07:35'));
  await bells(call,{3:'08:40'});
  const reviewed=await preview('changed');
  assert.deepEqual(reviewed.messages.map(m=>m.name),['B','C']);
  assert.match(reviewed.messages[1].summary,/08:30.*08:40/);
  publish(reviewed.release);
});

test('A changed login cannot inherit an already started duty through republication',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {publish,sql,preview,call,jobs}=fixture(t);
  publish(quiet());
  await bells(call,{1:'07:45'});
  t.mock.timers.setTime(at('07:35'));
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='a'");
  await assert.rejects(preview('changed'),/changed login/);
  assert.throws(()=>publish(quiet()),/changed login/);
  assert.deepEqual(jobs(),[]);
});

const recipient=id=>({email:id+'@gsps.edu.sg',role:'user'});
const releaseReview=t=>{
  const fixtureState=fixture(t);
  const suite=new Suite(fixtureState.sql,fixtureState.env);
  const state=user=>suite.run('roster','state',user);
  const review=user=>suite.run('roster','review',user,{expectedActor:user.email,expectedRole:user.role,reviewDate:date});
  const cancel=(id='b')=>state(recipient(id)).waCancellations[date];
  return {...fixtureState,suite,state,review,cancel};
};

test('A visible cancellation survives quiet releases without inventing an acknowledgement or revealing old lessons',async t=>{
  const {state,draft,publish,show,call,sql,cancel,jobs}=releaseReview(t);
  const first=quiet(), replacement=quiet();
  publish(first);
  const ack=await acknowledge(call,'b',first.id);
  draft('a','c');
  publish(replacement);
  assert.equal(state(recipient('b')).waDuties[date],undefined);
  const notice=cancel();
  assert.equal(notice.publication,replacement.id);
  assert.deepEqual(notice.removed.map(row=>row.period),[2]);
  assert.equal(notice.removed[0].earlierAcknowledgedAt,ack.acknowledgedAt);
  assert.ok(notice.removed[0].publishedAt);
  assert.doesNotMatch(JSON.stringify(notice),/PRIVATE|Math|2A|@gsps|staff|venue|instruction/);
  assert.equal(cancel('c'),undefined);
  assert.equal(cancel('a'),undefined);
  await assert.rejects(acknowledge(call,'b',replacement.id),{status:409});
  assert.equal(sql.exec("SELECT * FROM wa_ack WHERE staff='b'").length,1);
  show(false);
  assert.equal(cancel(),undefined);
  show(true);
  assert.deepEqual(cancel(),notice);
  draft('c','a');
  publish(quiet());
  assert.deepEqual(cancel().removed,notice.removed);
  draft('c','b');
  publish(quiet());
  assert.equal(cancel(),undefined);
  draft('c','a');
  publish(quiet());
  assert.deepEqual(cancel().removed.map(r=>r.period),[2]);
  assert.equal(cancel().removed[0].earlierAcknowledgedAt,undefined);
  assert.equal(jobs().length,0);
});

test('A partial cancellation keeps the remaining unacknowledged duties and ignores hidden intermediate periods',async t=>{
  const {draft,publish,state,call,cancel,jobs}=releaseReview(t);
  draft('b','b');
  const first=quiet();
  publish(first);
  await acknowledge(call,'b',first.id);
  draft('a','c','b');
  publish({id:crypto.randomUUID()},admin,false);
  assert.equal(cancel(),undefined);
  draft('b','a','c');
  const release=quiet();
  publish(release);
  assert.deepEqual(cancel().removed.map(row=>row.period),[2]);
  const remaining=state(recipient('b')).waDuties[date];
  assert.deepEqual(remaining.periods.map(row=>row.period),[1]);
  assert.equal(remaining.acknowledged,false);
  await acknowledge(call,'b',release.id);
  assert.ok(cancel().removed[0].earlierAcknowledgedAt);
  assert.equal(jobs().length,0);
});

for (const missing of ['linked original','linked replacement','visible edge','shared log','current basis','cancellation origin','duplicate','new account'])
  test('An unverified cancellation must be omitted · '+missing,t=>{
    const {draft,publish,cancel,db,sql}=releaseReview(t);
    const first=quiet(),replacement=quiet();
    publish(first);
    draft('a','c');
    if (missing==='new account') db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='b'");
    publish(replacement);
    if (missing==='duplicate') db.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','B@gsps.edu.sg') WHERE staff='c'");
    if (missing.startsWith('linked')) sql.exec("DELETE FROM roster_personal_links WHERE staff='b' AND publication=?",
      missing==='linked original' ? first.id : replacement.id);
    if (missing==='visible edge') sql.exec('DELETE FROM roster_visible_prior WHERE publication=?',replacement.id);
    if (missing==='shared log') sql.exec('UPDATE roster_logs SET shared=0 WHERE id=?',first.id);
    if (missing==='cancellation origin') sql.exec("UPDATE roster_duty_basis SET origins='[]' WHERE day=?",date);
    if (missing==='current basis') sql.exec('DELETE FROM roster_duty_basis WHERE day=?',date);
    assert.equal(cancel(),undefined);
    assert.equal(cancel('new'),undefined);
  });

test('Cancellation evidence follows publication, never a queued job or uncertain provider response',async t=>{
  const {draft,publish,preview,drain,cancel,sql}=releaseReview(t);
  publish(quiet());
  draft('a','c');
  publish((await preview('changed')).release);
  const queued=cancel();
  assert.deepEqual(queued.removed.map(row=>row.period),[2]);
  await drain(true);
  assert.ok(sql.exec("SELECT * FROM wa_jobs WHERE status='uncertain'").length);
  assert.deepEqual(cancel(),queued);
  assert.equal(queued.removed[0].earlierAcknowledgedAt,undefined);
});

test('Relief Assignments uses the date’s released hours for both ends of a changed bell, including brief mode',async t=>{
  const {dailyAssignments}=await import('../public/suite-absence-calendar.js');
  const {publish,call,state,review,jobs,show,sql}=releaseReview(t);
  publish(quiet());
  await bells(call,{2:'08:10'});
  for (const user of [admin,duty]) for (const get of [state,review]) {
    const ctx=get(user),result=dailyAssignments(ctx,date);
    assert.equal(result.unpublished,2);
    assert.equal(result.changedTimes,2);
    assert.equal(result.changedRows,0);
    assert.deepEqual(result.draft.slice(0,2).map(r=>[r.issuedHours,r.draftHours]),[
      ['07:30 to 08:00','07:30 to 08:10'],['08:00 to 08:30','08:10 to 08:30']]);
    assert.equal(result.publication[1].issuedHours,'08:00 to 08:30');
  }
  const power={...teacher,role:'power'};
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",power.email);
  for (const get of [state,review]) {
    const ctx=get(power);
    assert.equal(ctx.issuedByDate?.[date],undefined);
    assert.doesNotMatch(JSON.stringify(dailyAssignments(ctx,date)),/issuedHours|draftHours|PRIVATE|@gsps/);
  }
  show(false);
  assert.equal(dailyAssignments(review(power),date),null);
  assert.equal(dailyAssignments(review(duty),date).changedTimes,2);
  assert.equal(dailyAssignments(state(admin),date).unpublished,3);
  assert.equal(jobs().length,0);
});

test('The daily comparison keeps an already started day intact and distinguishes unknown and damaged clocks',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {dailyAssignments}=await import('../public/suite-absence-calendar.js');
  const {publish,call,state,review,sql}=releaseReview(t);
  const first=quiet();
  publish(first);
  t.mock.timers.setTime(at('07:35'));
  await bells(call,{2:'08:10'});
  for (const get of [state,review]) {
    const result=dailyAssignments(get(duty),date);
    assert.equal(result.unpublished,0);
    assert.equal(result.changedTimes,0);
    assert.match(result.clockWarning,/keeps the previous bell times/);
    assert.deepEqual(result.draft.slice(0,2).map(row=>row.draftHours),['07:30 to 08:00','08:00 to 08:30']);
  }
  sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.periodTimes[2]','11:00 to 09:00') WHERE id=?",first.id);
  const damaged=dailyAssignments(review(duty),date);
  assert.match(damaged.clockWarning,/incomplete/);
  assert.equal(damaged.draft[0].draftHours,'Unavailable');
  assert.equal(damaged.draft[0].timeChange,'Unknown');
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes') WHERE id=?",first.id);
  const older=dailyAssignments(state(admin),date);
  assert.match(older.clockWarning,/not recorded/);
  assert.equal(older.draft[0].issuedHours,'Not recorded');
  assert.equal(older.draft[0].draftHours,'07:30 to 08:10');
  assert.equal(older.draft[0].timeChange,'Unknown');
});

test('A normal release of a previously published period shows its cancellation, while a hidden release stays hidden',t=>{
  const {publish,show,suite,state,cancel,jobs}=releaseReview(t);
  publish(quiet());
  show(false);
  suite.run('roster','save',admin,{revision:state(admin).revision,expectedActor:admin.email,
    data:{releaseAbsence:{date,id:'away',periods:[2],confirmed:true}}});
  assert.equal(cancel(),undefined);
  show(true);
  const before=jobs();
  assert.deepEqual(cancel().removed.map(row=>row.period),[2]);
  assert.deepEqual(jobs(),before);
});

test('An assignment after complete cancellation starts a new history even for a different period',async t=>{
  const {publish,draft,call,cancel}=releaseReview(t);
  const initial=quiet();
  publish(initial);
  await acknowledge(call,'b',initial.id);
  draft('a','c');
  publish(quiet());
  assert.ok(cancel().removed[0].earlierAcknowledgedAt);
  draft('b','c');
  publish(quiet());
  assert.equal(cancel(),undefined);
  draft('a','c');
  publish(quiet());
  assert.deepEqual(cancel().removed.map(r=>r.period),[1]);
  assert.equal(cancel().removed[0].earlierAcknowledgedAt,undefined);
});

test('The saving officer and the recipient’s other tab see the same cancellation. A later hide clears both.',t=>{
  const {publish,show,draft,sql,suite,jobs}=releaseReview(t);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='b'",duty.email);
  const first=publish(quiet(),duty);
  assert.equal(first.waDuties[date].periods[0].period,2);
  const refresh=revision=>suite.run('roster','updates',duty,{revision,expectedActor:duty.email,expectedRole:duty.role});
  draft('a','c');
  const saved=publish(quiet(),duty);
  assert.deepEqual(saved.waCancellations[date].removed.map(row=>row.period),[2]);
  assert.deepEqual(refresh(first.revision).waCancellations,saved.waCancellations);
  show(false);
  const hidden=refresh(saved.revision);
  assert.deepEqual(hidden.waCancellations,{});
  assert.equal(hidden.waDuties[date],undefined);
  assert.equal(jobs().length,0);
});
for(const manual of [false,true]) for(const uncertain of [false,true]) {
  test('Daily Notify follows the one retry through '+(uncertain?'a timeout':'a read receipt')+
    ' after '+(manual?'manual':'automatic')+' submission',async t=>{
    t.mock.timers.enable({apis:['Date'],now:at('06:00')});
    const {sql,call,publish,preview,drain,draft}=fixture(t);
    draft('a');
    publish(manual?quiet():(await preview('changed')).release);
    const daily=async()=>(await call('dailyNotices')).messages.find(r=>r.id==='a');
    if(manual) await call('dailySend',manualRequest(await call('dailyNotices'),'a'));
    assert.deepEqual(await drain('reject'),['6580000000']);
    const rejected=(await call('state')).history.find(row=>row.retryable);
    const action={id:rejected.id,requestId:crypto.randomUUID()};
    await call('retry',action);
    await call('retry',action);
    assert.equal((await daily()).status,'queued');
    assert.deepEqual(await drain(uncertain),['6580000000']);
    if (!uncertain) {
      assert.equal((await daily()).status,'accepted');
      sql.exec("UPDATE wa_jobs SET status='read' WHERE status='accepted'");
      sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','90002222') WHERE staff='a'");
      const item=await daily();
      assert.equal(item.status,'read');
      assert.equal(item.recipient,'•••• 0000');
      assert.match((await preview('all')).skipped[0].reason,/read/);
    } else {
      await bells(call,{1:'07:35'});
      const next=await preview('changed');
      assert.deepEqual(next.messages,[]);
      assert.match(next.skipped[0].reason,/uncertain/);
      publish(next.release);
      assert.equal((await daily()).status,'uncertain');
      assert.equal((await daily()).canSend,false);
      assert.deepEqual(await drain(),[]);
    }
    assert.equal(sql.exec("SELECT count(*) AS n FROM wa_jobs WHERE status='rejected'")[0].n,1);
    assert.equal((await call('state')).history.filter(row=>row.retryable).length,0);
  });
}

test('A reviewed resend distinguishes the failed destination from the new number',async t=>{
  t.mock.timers.enable({apis:['Date'],now:at('06:00')});
  const {sql,call,publish,preview,drain,draft}=fixture(t);
  draft('a');
  publish((await preview('changed')).release);
  await drain();
  sql.exec("UPDATE wa_jobs SET status='failed' WHERE status='accepted'");
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','90002222') WHERE staff='a'");
  const daily=await call('dailyNotices');
  assert.equal(daily.messages[0].recipient,'•••• 2222');
  assert.equal(daily.messages[0].previousRecipient,'•••• 0000');
  await call('dailySend',manualRequest(daily,'a'));
  assert.deepEqual(await drain(),['6590002222']);
  assert.equal((await call('dailyNotices')).messages[0].recipient,'•••• 2222');
});
