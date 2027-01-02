import {reviewItems} from './reviewed-plan.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { exchangeCurrent, instructions } from '../server/roster-exchange.mjs';
import { arrangementPreview } from '../server/roster-arrangements.mjs';
import { lessonDetails } from '../public/roster-arrangements.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const date='2099-01-05';
const user=id=>({role:id==='admin'?'admin':'user',email:id+'@gsps.edu.sg'});
const lesson=(period,text,staffId)=>({date,email:user('source').email,period,lessonId:'math',
  lessonDetails:['Math','2A','Room',''],...(text && {text}),...(staffId && {staffId})});

function school(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:user('admin').email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['source','peer','other','spare'].map(id=>({id,name:id,group:'EO',available:'0-16',quota:'6'}));
  for (const {id} of day.staff)
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:'Same name',email:user(id).email}));
  day.lessons=[{id:'math',subject:'Math',className:'2A',venue:'Room',periods:'2-4',teachers:['source']}];
  writeRoster(sql,{days:{[date]:day},published:{},archive:[],runs:[]});
  const read=()=>readRoster(sql);
  const update=fn=>{const data=read();fn(data.days[date],data);writeRoster(sql,data);};
  const state=id=>suite.run('roster','state',user(id));
  const exchange=id=>state(id).exchange[date];
  const call=(id,operation,body)=>suite.run('roster',operation,user(id),{
    expectedActor:user(id).email,revision:state(id).revision,...body});
  const save=(data,id='admin')=>call(id,'save',{data});
  const act=(actor,action,id,extra={})=>save({lessonAction:{action,id,date,...extra}},actor);
  const post=(absenceEntry,before)=>call('source','report',{requestId:crypto.randomUUID(),absenceEntry,before});
  const report=(periods=[3],plan=[])=>post({date,alias:'source',periods,plan:reviewItems(sql,user('source'),plan)}).rows.find(r=>r.email===user('source').email);
  const cancel=row=>post({id:row.id,cancel:true},row);
  const confirm=(row,periods=row.periods,staffId='source')=>save({confirmRelief:{id:row.id,date,staffId,periods,confirmed:true}});
  const release=(periods=[3],id=read().days[date].absences[0].id,who='admin')=>
    save({releaseAbsence:{id,date,periods,confirmed:true}},who);
  const active=period=>{
    const data=read(), current=display(data.days[date]).find(r=>r.period===period);
    return current ? instructions(data,date,current).map(n=>n.text) : [];
  };
  const publish=()=>{
    const data=read(), rows=display(data.days[date]);
    data.visibility={[date]:true};
    data.published={[date]:rows};
    data.archive.push({date,rows,id:crypto.randomUUID(),at:new Date().toISOString(),noticeMode:'quiet'});
    return save(data);
  };
  const contact=(staff,login,status='Active')=>sql.exec(
    "UPDATE contact_profiles SET data=json_set(data,'$.email',?,'$.directoryStatus',?) WHERE staff=?",
    user(login).email,status,staff);
  return {sql,read,update,state,exchange,act,post,report,cancel,confirm,release,active,publish,contact};
}

for (const replacement of ['same','new','blank']) test('Only the current absence supplies instructions on reconfirmation · '+replacement,t=>{
  const {report,confirm,release,cancel,active,read,exchange}=school(t);
  const original=report([3],[lesson(3,'First plan','peer')]);
  confirm(original);
  const [old]=exchange('source').proposals;
  assert.deepEqual(active(3),['First plan']);
  release();
  assert.deepEqual(active(3),[]);
  if (replacement!=='same') cancel(original);
  const row=replacement==='same' ? original : report([3],replacement==='new'?[lesson(3,'New plan')]:[]);
  confirm(row);
  const expected=replacement==='blank' ? [] : [replacement==='new' ? 'New plan' : 'First plan'];
  assert.deepEqual(active(3),expected);
  assert.equal(exchange('source').blocks[0].instruction,expected[0] || '');
  assert.equal(exchange('source').proposals.find(p=>p.id===old.id).outcome,'changed');
  release();
  confirm(row);
  assert.deepEqual(active(3),expected);
  assert.equal(read().days[date].assignments.length,0);
});

test('A release permanently expires a direct request and its queued notice even after an identical new confirmation',t=>{
  const {report,confirm,release,cancel,act,read,exchange}=school(t);
  const row=report();
  confirm(row);
  const [{id}]=exchange('source').blocks;
  const [request]=act('source','ask',id,{recipientId:'peer'}).exchange[date].requests;
  const job={date,templateKey:'mutual_request',exchangeId:request.id,recipient:{id:'peer'}};
  const profiles=['source','peer'].map(id=>({id,email:user(id).email}));
  assert.equal(exchangeCurrent(read(),job,defaultPeriodStarts,Date.now(),profiles),true);
  release();
  cancel(row);
  confirm(report());
  assert.equal(exchange('peer').requests[0].status,'expired');
  assert.equal(exchangeCurrent(read(),job,defaultPeriodStarts,Date.now(),profiles),false);
  assert.equal(read().days[date].peerReservations,undefined);
  assert.throws(()=>act('peer','accept',request.id),/expired/);
});

test('Releasing the middle of an adjacent block keeps only the untouched lessons and agreed cover',t=>{
  const {report,confirm,release,act,read,exchange,active,publish,state}=school(t);
  const row=report([2,3,4]);
  confirm(row);
  const [{id}]=exchange('source').blocks;
  act('source','instruct',id,{text:'Use the original book'});
  const [request]=act('source','ask',id,{recipientId:'peer'}).exchange[date].requests;
  act('peer','accept',request.id);
  publish();
  const before=read();
  const original=before.exchange.notes[0];
  const job={date,templateKey:'conditional_relief_instruction',exchangeId:original.id,
    rowIds:original.rows,recipient:{id:'peer'}};
  assert.equal(exchangeCurrent(before,job),true);
  release();
  assert.deepEqual(active(2),['Use the original book']);
  assert.deepEqual(active(4),['Use the original book']);
  assert.equal(exchangeCurrent(read(),job),false);
  assert.deepEqual(read().days[date].assignments.map(a=>a.demandId),['math_2:source','math_4:source']);
  assert.deepEqual(read().archive[0],before.archive[0]);
  assert.equal(state('peer').waDuties[date].periods.length,2);
  confirm(row,[3]);
  assert.deepEqual(active(3),[]);
  assert.deepEqual([2,4].map(active),[['Use the original book'],['Use the original book']]);
  assert.equal(exchange('peer').requests[0].status,'replaced');
});

test('An overlapping absence keeps coverage without inheriting the removed report instruction',t=>{
  const {report,confirm,release,read,update,active,cancel}=school(t);
  const owner=report([3],[lesson(3,'Only my report')]);
  confirm(owner);
  update(day=>{
    day.absences.push({id:'unrelated',staff:'source',periods:'3'});
    day.assignments=[{demandId:'math_3:source',staffId:'peer',origin:'manual'}];
  });
  assert.deepEqual(active(3),['Only my report']);
  release();
  assert.deepEqual(active(3),[]);
  assert.equal(read().days[date].assignments[0].staffId,'peer');
  assert.throws(()=>release([3],'unrelated'),/Another absence report/);
  assert.equal(read().days[date].assignments[0].staffId,'peer');
  cancel(owner);
  release([3],'unrelated');
  assert.deepEqual(read().days[date].assignments,[]);
});

test('Removing a calendar row preserves confirmed instructions and lets only the original teacher clear them',t=>{
  const {report,confirm,cancel,exchange,act,contact,active,release}=school(t);
  const row=report([3],[lesson(3,'Keep for existing cover')]);
  confirm(row);
  const [{id}]=exchange('source').blocks;
  cancel(row);
  assert.deepEqual(active(3),['Keep for existing cover']);
  contact('source','replacement');
  assert.doesNotMatch(JSON.stringify(exchange('replacement') || {}),/Keep for existing cover/);
  assert.throws(()=>act('replacement','instruct',id,{text:''}),/Refresh/);
  assert.throws(()=>release([3],undefined,'replacement'),{status:403});
  contact('source','source');
  assert.equal(exchange('source').blocks[0].instruction,'Keep for existing cover');
  act('source','instruct',id,{text:''});
  assert.deepEqual(active(3),[]);
});

for (const kind of ['changed','inactive','duplicate']) test('A reviewed colleague cannot be rebound at confirmation · '+kind,t=>{
  const {report,confirm,contact,exchange,act,state,sql}=school(t);
  const row=report([3],[lesson(3,'Instructions','peer')]);
  if (kind==='changed') contact('peer','replacement');
  if (kind==='inactive') contact('peer','peer','Inactive');
  if (kind==='duplicate') contact('other','peer');
  confirm(row);
  const [proposal]=exchange('source').proposals;
  assert.equal(proposal.outcome,'unlinked');
  assert.throws(()=>act('source','requestProposal',proposal.id),/unavailable/);
  contact('peer','peer');
  contact('other','other');
  assert.equal(exchange('source').proposals[0].outcome,'unlinked');
  assert.doesNotMatch(JSON.stringify([proposal,row,state('other')]),/peer@|replacement@/);
  assert.equal(sql.exec('SELECT 1 FROM wa_jobs').length,0);
});

test('Changing the teacher ID under an identical lesson cannot move an earlier plan to the new teacher',t=>{
  const {report,confirm,contact,update,read}=school(t);
  const row=report([3],[lesson(3,'Only original teacher')]);
  contact('source','other');
  contact('other','source');
  update(day=>{day.lessons[0].teachers=['other'];});
  assert.throws(()=>confirm(row,[3],'other'),/teacher|account/i);
  assert.equal(read().days[date].absences.length,0);
});

test('The first started period locks a grouped direct instruction without replacing its text',t=>{
  const {report,confirm,exchange,act,update,active}=school(t);
  confirm(report([2,3]));
  const [{id}]=exchange('source').blocks;
  act('source','instruct',id,{text:'Original'});
  update(day=>{day.started='2';});
  assert.throws(()=>act('source','instruct',id,{text:'Changed'}),/start/i);
  assert.deepEqual(active(2),['Original']);
});

test('A changed colleague can be withdrawn while the teacher writes new instructions in one review',t=>{
  const {report,confirm,contact,post,active,exchange}=school(t);
  const row=report([3],[lesson(3,'Old agreement','peer')]);
  contact('peer','replacement');
  const change=withdraw=>post({id:row.id,instructions:{staffId:'source',generalNote:'',withdraw,
    lessons:[{period:3,lessonId:'math',lessonDetails:['Math','2A','Room',''],text:'Fresh instructions'}]}},row);
  assert.throws(()=>change([]),/withdraw/i);
  const [updated]=change([3]).rows;
  assert.equal(updated.plan[0].staffId,undefined);
  confirm(updated);
  assert.deepEqual(active(3),['Fresh instructions']);
  assert.equal(exchange('source').proposals,undefined);
});

test('Historical plans without reviewed accounts do not disclose text or become new cover requests',t=>{
  const {report,sql,confirm,active,exchange,act}=school(t);
  const row=report([3],[lesson(3,'Old private text','peer')]);
  sql.exec('DROP TABLE roster_arrangement_links');
  confirm(row);
  assert.deepEqual(active(3),[]);
  const [proposal]=exchange('admin').proposals;
  assert.equal(proposal.outcome,'unlinked');
  assert.equal(proposal.demandId,undefined);
  assert.throws(()=>act('admin','requestProposal',proposal.id),/unavailable/);
  assert.doesNotMatch(JSON.stringify(proposal),/@|private text/);
});

for (const action of ['ask','instruct']) test('An unpublished '+action+' also protects the original absence against account changes',t=>{
  const {report,confirm,act,exchange,contact,release,state}=school(t);
  confirm(report());
  const [{id}]=exchange('source').blocks;
  act('source',action,id,{recipientId:'peer',text:'Sensitive plan'});
  contact('source','replacement');
  assert.equal(exchange('replacement')?.blocks?.length || 0,0);
  assert.throws(()=>release([3],undefined,'replacement'),{status:403});
  assert.doesNotMatch(JSON.stringify(state('replacement')),/Sensitive plan/);
  contact('source','source');
  release([3],undefined,'source');
});

for (const route of ['direct','proposal']) test('An accepted '+route+' agreement cannot publish duties to a replacement account',t=>{
  const {report,confirm,exchange,act,publish,contact,read}=school(t);
  confirm(report([3],route==='proposal' ? [lesson(3,'Private instructions','peer')] : []));
  const {blocks,proposals}=exchange('source');
  const result=route==='direct' ? act('source','ask',blocks[0].id,{recipientId:'peer'}) :
    act('source','requestProposal',proposals[0].id);
  const [request]=result.exchange[date].requests;
  act('peer','accept',request.id);
  const original=read();
  for (const id of ['peer','source']) {
    contact(id,'replacement');
    assert.throws(publish,/account|agreement/);
    assert.deepEqual(read(),original);
    contact(id,id);
  }
  publish();
  assert.equal(read().archive.length,1);
});

test('Historical direct notes without a verified author require an officer to release them',t=>{
  const {report,confirm,exchange,act,update,contact,release,state,active,sql}=school(t);
  const row=report();
  confirm(row);
  const [{id}]=exchange('source').blocks;
  act('source','instruct',id,{text:'Private material'});
  update((_,data)=>{
    delete data.exchange.notes[0].senderRevision;
    delete data.exchange.notes[0].bindings;
  });
  sql.exec('DROP TABLE roster_absence_accounts');
  contact('source','replacement');
  const snapshot=state('replacement');
  assert.equal(snapshot.exchange[date],undefined);
  assert.equal(snapshot.timetableAbsences?.length || 0,0);
  assert.doesNotMatch(JSON.stringify(snapshot),/Private material/);
  assert.throws(()=>act('replacement','instruct',id,{text:'New text'}),/Refresh/);
  assert.throws(()=>release([3],undefined,'replacement'),{status:403});
  release();
  contact('source','source');
  confirm(row);
  assert.deepEqual(active(3),[]);
});

test('The remaining periods of accepted peer cover keep account checks after a partial release',t=>{
  const {report,confirm,act,exchange,contact,publish,release,read}=school(t);
  confirm(report([2,3,4]));
  const [{id}]=exchange('source').blocks;
  const [request]=act('source','ask',id,{recipientId:'peer'}).exchange[date].requests;
  act('peer','accept',request.id);
  release([3]);
  contact('peer','replacement');
  assert.throws(publish,/agreement/);
  contact('peer','peer');
  publish();
  release([4]);
  publish();
  assert.deepEqual(read().archive.at(-1).rows.map(r=>r.period),[2]);
});

for (const kind of ['duplicate','inactive','missing evidence']) test('Peer publication requires two verified accounts · '+kind,t=>{
  const {report,confirm,act,exchange,contact,publish,update,read}=school(t);
  confirm(report());
  const [{id}]=exchange('source').blocks;
  const [request]=act('source','ask',id,{recipientId:'peer'}).exchange[date].requests;
  act('peer','accept',request.id);
  if (kind==='duplicate') contact('other','peer');
  else if (kind==='inactive') contact('peer','peer','Inactive');
  else update((_,data)=>{delete data.exchange.requests[0].toEmail;});
  assert.equal(exchange('admin').requests[0].status,'unlinked');
  assert.throws(publish,/agreement/);
  assert.equal(read().archive.length,0);
  assert.equal(read().days[date].assignments[0].origin,'peer');
});

test('A plain confirmation without lesson text remains with its original account even after cancellation',t=>{
  const {report,confirm,exchange,cancel,contact,release}=school(t);
  const row=report();
  confirm(row);
  cancel(row);
  contact('source','replacement');
  assert.equal(exchange('replacement'),undefined);
  assert.throws(()=>release([3],undefined,'replacement'),{status:403});
  contact('source','source');
  release([3],undefined,'source');
});

for (const change of ['before','after']) test('Upgrading an older bare draft never assigns ownership to a replacement login · '+change,t=>{
  const {report,confirm,contact,sql,state,release,act,exchange}=school(t);
  confirm(report());
  const [{id}]=exchange('source').blocks;
  sql.exec('DROP TABLE roster_absence_accounts');
  if (change==='before') contact('source','replacement');
  const upgraded=new Suite(sql,{ADMIN_EMAILS:user('admin').email+',second@gsps.edu.sg'});
  if (change==='after') contact('source','replacement');
  const result=upgraded.run('roster','state',user('replacement'));
  assert.equal(result.exchange[date],undefined);
  assert.equal(result.timetableAbsences.length,0);
  assert.throws(()=>act('replacement','instruct',id,{text:'New text'}),/Refresh/);
  assert.throws(()=>release([3],undefined,'replacement'),{status:403});
  contact('source','source');
  assert.equal(state('source').timetableAbsences.length,0);
  assert.equal(state('admin').timetableAbsences.length,1);
  release();
});

test('A published absence can retain its original verified owner when the older draft had no account record',t=>{
  const {report,confirm,publish,sql,contact,release,state}=school(t);
  confirm(report());
  publish();
  sql.exec('DROP TABLE roster_absence_accounts');
  contact('source','replacement');
  assert.equal(state('replacement').timetableAbsences.length,0);
  contact('source','source');
  assert.equal(state('source').timetableAbsences.length,1);
  release([3],undefined,'source');
});

test('A colleague with a lesson but no login is for SMC combination review only, never a later account',t=>{
  const {report,confirm,update,sql,exchange,act}=school(t);
  sql.exec("DELETE FROM contact_profiles WHERE staff='peer'");
  update(day=>day.lessons.push({id:'english',subject:'English',className:'2B',venue:'Hall',periods:'3',teachers:['peer']}));
  confirm(report([3],[{...lesson(3,'Bring both classes','peer'),combine:true,
    combineDetails:['english','English','2B','Hall','']}]));
  const [proposal]=exchange('admin').proposals;
  assert.equal(proposal.outcome,'review');
  assert.equal(proposal.demandId,'math_3:source');
  assert.throws(()=>act('admin','requestProposal',proposal.id),/unavailable/);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','peer',
    JSON.stringify({directoryName:'Same name',email:user('newstaff').email}));
  const [stale]=exchange('admin').proposals;
  assert.equal(stale.outcome,'unlinked');
  assert.equal(stale.demandId,undefined);
});

for (const change of ['before','after']) test('Equal class labels cannot disguise different teachers in a shared lesson · '+change,t=>{
  const {report,confirm,update,sql,exchange,active}=school(t);
  update(day=>{
    day.policy.sharedCoverSubjects=['Math'];
    day.lessons[0].periods='3';
    day.lessons.push({...day.lessons[0],id:'second',teachers:['other']});
    day.absences.push({id:'otherabsent',staff:'other',periods:'3'});
  });
  const {lessons}=arrangementPreview(sql,user('source'),{date,email:user('source').email,periods:[3]});
  assert.equal(lessons[0].shared,true);
  const row=report([3],[{...lesson(3,'Original team only','peer'),lessonDetails:lessonDetails(lessons[0])}]);
  const replace=()=>update(day=>{
    day.lessons[1].teachers=['spare'];
    day.absences[0]={id:'replacement',staff:'spare',periods:'3'};
  });
  if (change==='before') replace();
  confirm(row);
  if (change==='after') {
    assert.deepEqual(active(3),['Original team only']);
    replace();
  }
  assert.deepEqual(active(3),[]);
  const [proposal]=exchange('admin').proposals;
  assert.equal(proposal.outcome,'changed');
  assert.equal(proposal.demandId,undefined);
});
