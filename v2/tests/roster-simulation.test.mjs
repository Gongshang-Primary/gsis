import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSchool,date,admin,duty,colleague} from './roster-default-school.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {suiteRequest} from '../server/suite.mjs';

const virtual='2027-01-11';
const absence={type:'absence',teacher:'T1',periods:[2,4,14,15]};
const tick=time=>({type:'check',time});
const evening=tick('2027-01-10T16:00');

function rehearsal(f){
  const {sql,suite}=f;
  const revision=f.revision ?? f.state().revision;
  const school={suite,ctx:{storage:{transactionSync:fn=>fn()}}};
  const exec=sql.exec;
  let mutations;
  sql.exec=(statement,...args)=>{
    if (mutations && !/^\s*SELECT\b/i.test(statement)) mutations.push(statement);
    return exec(statement,...args);
  };
  async function request(input={},user=admin,status=200){
    const req=new Request('https://example.invalid/v2/roster/api/simulate',{method:'POST',
      body:JSON.stringify({date,virtual,revision,source:'baseline',expectedActor:user.email,expectedRole:user.role,events:[],...input})});
    mutations=[];
    const response=await suiteRequest(school,req,{user},'roster','simulate');
    const result=await response.json();
    assert.deepEqual(mutations,[]);
    mutations=null;
    assert.equal(response.status,status,JSON.stringify(result).slice(0,200));
    assert.doesNotMatch(JSON.stringify(result),/@|staffA|staffB|private-marker|https?:|\btoken\b/);
    return result;
  }
  return request;
}

test('Only the real duty officer or admin can rehearse a source date',async t=>{
  const f=defaultSchool(t);
  const request=rehearsal(f);
  await request({},colleague,403);
  await request({expectedActor:colleague.email},admin,403);
  await request({expectedRole:undefined},admin,403);
  await request({date:'2027-02-29'},admin,400);
  await request({date:virtual},duty,403);
  await request({revision:-1},admin,409);
  await request({source:'applied'},admin,409);
  await request({events:[absence]},admin,409);
  const loaded=await request({},duty);
  assert.equal(loaded.date,date);
  assert.equal(loaded.virtual,virtual);
  assert.equal(loaded.simulation,true);
  assert.deepEqual(loaded.demands,[]);
  assert.equal(loaded.staff.length,2);
});

test('The clock uses Singapore windows, new absences and local receipts only',async t=>{
  const f=defaultSchool(t);
  const request=rehearsal(f);
  const {snapshot,staff}=await request();
  const run=events=>request({snapshot,events});
  const before=await run([absence,tick('2027-01-10T15:59')]);
  assert.deepEqual(before.demands.map(r=>r.period),[2]);
  assert.equal(before.demands[0].cover,null);
  const events=[absence,evening,evening,tick(virtual+'T06:29'),tick(virtual+'T06:30')];
  const result=await run(events);
  assert.deepEqual(result.log.map(row=>row.outcome),['absence added','draft','slot already checked','draft','outside schedule']);
  assert.equal(result.demands[0].cover,'T2');
  assert.equal(result.staff[1].remaining,staff[1].opening-1);
  assert.match(result.demands[0].why,/priority/i);
  assert.deepEqual((await run(events)).demands,result.demands);
  const cancelled=await run([absence,evening,{...absence,periods:[]}]);
  assert.deepEqual(cancelled.demands,[]);
  assert.equal(cancelled.staff[1].remaining,staff[1].opening);
  assert.deepEqual((await request()).demands,[]);
});

test('A stale projection, invalid target or invented period cannot replay',async t=>{
  const f=defaultSchool(t);
  const request=rehearsal(f);
  const {snapshot}=await request();
  for(const event of [{...absence,periods:[17]},{...absence,teacher:'staffA'},tick(virtual+'T25:10'),{type:'save'}])
    await request({snapshot,events:[event]},admin,400);
  await request({snapshot,events:[evening,tick('2027-01-10T15:59')]},admin,400);
  await request({snapshot,virtual:date,events:[absence]},admin,409);
  f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryMk',1) WHERE staff='staffB'");
  await request({snapshot,events:[absence]},admin,409);
});

// Uses Node's TestContext. The school fixture fixes now to Sunday 15:50 SGT.
// No live services, telephone numbers or actual contacts. SQLite is in memory.
function appliedSchool(t) {
  const f=defaultSchool(t,{required:2,busy:3,employment:'FAJT'});
  const {sql,suite}=f;
  // Leave no operational absence or open allocation to copy into the simulation.
  f.send({releaseAbsence:{date,id:'confirmed',periods:[2],confirmed:true}});
  const ctx=f.state();
  const call=body=>suite.run('roster','stapler',admin,{
    date,expectedActor:admin.email,expectedRole:admin.role,revision:ctx.revision,...body,
  });
  const opened=call({action:'acquire',version:0,copyLessons:true});
  const guard=state=>({version:state.version,token:opened.token});
  const lessons=opened.lessons.map(row=>row.className==='1A'?{...row,periods:'4',venue:'Synthetic Hall'}:row);
  const saved=call({action:'save',...guard(opened),lessons});
  const confirmed=call({action:'confirm',...guard(saved)});
  const result=f.send({applyStapler:{date,revision:ctx.revision,...guard(confirmed),
    reviewedStarts:confirmed.schoolPeriodStarts,venueReview:confirmed.venueImpact}});
  return {date,sql,suite,admin,revision:result.revision};
}
test('The uploaded timetable, applied grid and later draft stay distinct',async t=>{
  const f=appliedSchool(t);
  const {revision,sql,suite}=f;
  const call=body=>suite.run('roster','stapler',admin,{expectedActor:admin.email,expectedRole:admin.role,date,revision,...body});
  const locked=call({action:'acquire',version:2});
  const draft=call({action:'save',token:locked.token,version:locked.version,
    lessons:locked.lessons.map(row=>row.className==='1A'?{...row,periods:'6',venue:'Draft Room'}:row)});
  assert.equal(draft.version,3);
  const request=rehearsal(f);
  for (const [source,period] of [['baseline',2],['applied',4]]) {
    const {snapshot,appliedVersion}=await request({source});
    assert.equal(appliedVersion,2);
    const result=await request({source,snapshot,events:[{...absence,periods:[2,4,6]},evening]});
    assert.deepEqual(result.demands.map(row=>[row.period,row.cover]),[[period,'T2']]);
    assert.equal(result.staff[1].group,'FAJT');
    assert.equal(result.staff[1].opening,36);
    assert.equal(result.staff[1].remaining,35);
    assert.doesNotMatch(JSON.stringify(result),/Draft Room/);
  }
  assert.equal(sql.exec('SELECT count(*) n FROM wa_jobs')[0].n,0);
  assert.equal(sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")[0].revision,revision);
  sql.exec('DELETE FROM stapler_grid');
  await request({source:'applied'},admin,409);
});
test('An unrelated report preserves the first choice and its explanation',async t=>{
  const request=rehearsal(defaultSchool(t));
  const {snapshot}=await request();
  const events=[absence,evening];
  const before=await request({snapshot,events});
  const after=await request({snapshot,events:[...events,{...absence,teacher:'T2',periods:[5]},tick('2027-01-10T16:30')]});
  assert.deepEqual(after.demands,before.demands);
  assert.equal(after.staff[1].remaining,before.staff[1].remaining);
  assert.equal(after.log.at(-1).outcome,'no gaps');
});

test('Active recess follows the source date into the simulated week',async t=>{
  const f=defaultSchool(t);
  f.send({deployRevision:f.state().quotaInputs.revision,importBaseline:{
    date:virtual,week:'single',maxPeriod:16,staffIds:['staffA','staffB'],
    lessons:[{id:'virtual',teachers:['staffA'],className:'1A',subject:'EL',periods:'4'}],
  }});
  f.send({recess:{baseName:'Break',activations:[
    {id:'original',from:date,to:date,levels:[1],periodsByLevel:{1:[6]}},
    {id:'other',from:virtual,to:virtual,levels:[1],periodsByLevel:{1:[8]}},
  ]}});
  const request=rehearsal(f);
  const {snapshot}=await request();
  const result=await request({snapshot,events:[absence,evening]});
  assert.deepEqual(result.demands.map(d=>d.period).sort(),[2,6,6]);
});

test('Hidden weekly charges are withheld from a duty officer',async t=>{
  const f=defaultSchool(t,{employment:'UT',weeklyCap:25});
  const data=f.read(),later='2027-01-05';
  (data.published??={})[later]=[{id:'later',period:4,coverStaffId:'staffB',cover:'Teacher B',origin:'automatic'}];
  (data.visibility??={})[later]=false;
  writeRoster(f.sql,data);
  const request=rehearsal(f);
  const officer=await request({},duty);
  assert.equal(officer.staff[1].occupied,null);
  assert.equal(officer.withheld,true);
  const manager=await request();
  assert.equal(manager.staff[1].occupied,11);
  assert.equal(manager.withheld,false);
  const offers=await request({snapshot:manager.snapshot,events:[absence],actor:'T1'});
  assert.deepEqual(offers.peer.blocks,[]);
  await request({snapshot:manager.snapshot,events:[absence,ask]},admin,400);
});
const ask={type:'peer',actor:'T1',action:'ask',block:'B1',recipient:'T2'};
const reply=action=>({type:'peer',actor:action==='withdraw'?'T1':'T2',action,request:'Q1'});
const line={type:'lineup',officers:['T2']};

test('A rehearsal changes only its simulated officers and shows each peer the right choices',async t=>{
  const f=defaultSchool(t);
  const request=rehearsal(f);
  const {snapshot}=await request();
  const first=await request({snapshot,events:[absence,line],actor:'T1'});
  assert.deepEqual(first.officers,['T2']);
  assert.deepEqual(first.peer.blocks[0].choices,['T2']);
  assert.deepEqual(first.peer.requests,[]);
  const events=[absence,line,ask,evening];
  const mine=await request({snapshot,events,actor:'T1'});
  const theirs=await request({snapshot,events,actor:'T2'});
  assert.equal(mine.peer.requests[0].mine,true);
  assert.equal(theirs.peer.requests[0].incoming,true);
  assert.equal(theirs.peer.requests[0].deadline,virtual+'T06:00');
  assert.equal(theirs.peer.requests[0].holding,true);
  assert.equal(theirs.demands[0].cover,null);
  assert.equal(theirs.held,1);
  assert.equal(theirs.staff[1].remaining,first.staff[1].opening);
  await request({snapshot,events},colleague,403);
  await request({snapshot,events:[...events,{...reply('accept'),actor:'T1'}]},admin,400);
  await request({snapshot,events:[{...line,officers:['T2','T2']}]},admin,400);
  assert.deepEqual(f.read().onDuty[date],[duty.email]);
});

test('Accepted peer cover remains protected and can use R below zero exactly once',async t=>{
  const f=defaultSchool(t);
  f.edit(day=>{day.staff[1].quota='0';});
  const request=rehearsal(f);
  const {snapshot}=await request();
  const events=[absence,ask,reply('accept'),evening,tick(virtual+'T06:00'),tick(virtual+'T06:29')];
  const run=events=>request({snapshot,events,actor:'T2'});
  const result=await run(events);
  assert.equal(result.peer.requests[0].status,'accepted');
  assert.equal(result.demands[0].cover,'T2');
  assert.equal(result.demands[0].origin,'peer');
  assert.equal(result.staff[1].remaining,-1);
  assert.equal(result.held,0);
  assert.deepEqual(await run(events),result);
  await request({snapshot,events:[...events,reply('accept')]},admin,400);
  const cancelled=await run([...events,{...absence,periods:[]}]);
  assert.equal(cancelled.staff[1].remaining,0);
  assert.equal(cancelled.peer.requests[0].status,'replaced');
});

for (const action of ['decline','withdraw']) test('Peer '+action+' immediately reopens the gap',async t=>{
  const request=rehearsal(defaultSchool(t));
  const {snapshot}=await request();
  const events=[absence,ask,reply(action),evening];
  const result=await request({snapshot,events,actor:'T1'});
  assert.equal(result.peer.requests[0].status,action==='decline'?'declined':'withdrawn');
  assert.equal(result.held,0);
  assert.equal(result.demands[0].origin,'automatic');
});

test('Only the saved deadline and lesson start can end a pending hold',async t=>{
  const f=defaultSchool(t);
  f.edit(day=>{day.policy.peerCutoff='06:15';});
  const request=rehearsal(f);
  const {snapshot}=await request();
  const events=[absence,ask,evening,tick(virtual+'T06:00')];
  const before=await request({snapshot,events,actor:'T2'});
  assert.equal(before.held,1);
  assert.equal(before.peer.requests[0].deadline,virtual+'T06:15');
  events.push(tick(virtual+'T06:15'));
  const after=await request({snapshot,events,actor:'T2'});
  assert.equal(after.held,0);
  assert.equal(after.demands[0].origin,'automatic');
  assert.equal(after.peer.requests[0].status,'expired');
  await request({snapshot,events:[...events,reply('accept')]},admin,400);
});
test('A simulated officer can review, replace and undo agreed cover without a live receipt',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-01-04T15:00:00+08:00')});
  const {school,date:schoolDate}=await import('./relief-eligibility-fixture.mjs');
  const f=school(t),before=f.read(),request=rehearsal(f);
  const body={date:schoolDate,virtual:schoolDate};
  const {snapshot}=await request(body);
  const run=(events,review,actor='T3',status=200)=>
    request({...body,snapshot,events,review,actor},f.admin,status);
  const events=[{type:'lineup',officers:['T3']},{...absence,periods:[2]},ask,reply('accept')];
  const {manual,staff}=await run(events,'D1');
  assert.equal(manual.request,'Q1');
  assert.equal(manual.from,'T2');
  assert.equal(staff[1].remaining,5);
  assert.equal(manual.candidates.find(p=>p.key==='T3').after.remaining,4);
  assert.doesNotMatch(JSON.stringify(manual),/gsps|email|staffId|lessonId/);
  const decision={type:'manual',key:manual.key,actor:'T3',identity:manual.identity,action:'replacePeer',to:'T3'};
  await run(events,'D1','T2',400);
  for (const patch of [{actor:'T1'},{key:'D2'},{action:'skip',to:null},{action:'assign'},{to:'T2'},{to:'T1'}])
    await run([...events,{...decision,...patch}],undefined,'T3',400);
  const after=[...events,decision];
  const result=await run(after,undefined,'T2');
  assert.equal(result.peer.requests[0].status,'replaced');
  assert.deepEqual(result.demands.map(d=>[d.cover,d.origin]),[['T3','smc']]);
  assert.deepEqual(result.staff.map(p=>p.remaining),[7,6,4]);
  assert.equal(result.log.at(-1).manual.actor,'T3');
  assert.deepEqual(await run(after,undefined,'T2'),result);
  await run([...after,decision],undefined,'T3',400);
  assert.deepEqual((await run(events,'D1')).manual,manual);
  assert.deepEqual(f.read(),before);
});

test('Manual gaps keep their decisions on another absence and clear when the original absence is cancelled',async t=>{
  const f=defaultSchool(t);
  const request=rehearsal(f);
  const {snapshot}=await request();
  const run=(events,review,status=200)=>request({snapshot,events,actor:'T2',review},admin,status);
  const events=[line,absence],{manual}=await run(events,'D1');
  for (const action of ['skip','clear']) {
    const marked=[...events,{type:'manual',key:'D1',action,to:null,actor:'T2',identity:manual.identity}];
    const checked=await run([...marked,{...absence,teacher:'T2',periods:[12]},evening],'D1');
    assert.equal(checked.demands[0].origin,action==='skip'?'No relief':'Manual blank');
    assert.match(checked.demands[0].why,/simulated officer/);
    const cancelled=[...marked,{...absence,periods:[]}];
    const again=await run([...cancelled,absence,evening]);
    assert.equal(again.demands[0].origin,'automatic');
    await run([...marked,{type:'advance',time:virtual+'T08:00'}],'D1',400);
  }
});
