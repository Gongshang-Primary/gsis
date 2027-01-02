import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSchool,date,admin,duty,provider,absent,colleague} from './roster-default-school.mjs';
import {reconcileRelief} from '../server/stapler-relief.mjs';
import {preferences,savePreferences} from '../server/wa-settings.mjs';
import {schedule,display} from '../public/suite-roster-policy.js';
const sender={role:'user',email:'absent@gsps.edu.sg'};
function fixture(t,options) {
 const f=defaultSchool(t,options);
 const day=()=>f.read().days[date];
 const call=(action,body={})=>f.suite.run('roster','stapler',admin,{expectedActor:admin.email,expectedRole:admin.role,date,action,revision:f.state().revision,...body});
 function draft(change) {
   const {initialised,version}=call('read');
   const start=call('acquire',{version,...(!initialised?{copyLessons:true}:{})});
   const {token}=start,lessons=structuredClone(start.lessons);
   change?.(lessons,start);
   const saved=call('save',{token,version,lessons});
   const confirmed=call('confirm',{token,version:saved.version});
   const apply=()=>f.send({applyStapler:{token,date,version:confirmed.version,revision:f.state().revision,reviewedStarts:confirmed.schoolPeriodStarts,venueReview:confirmed.venueImpact}});
   return {start,confirmed,apply};
 }
 const ids=()=>schedule(day()).demands.map(d=>d.id);
 function manual(action,index=0,staffId=(action==='assign'||action==='combine')?provider:null) {
   const cmd={manualCell:{date,action,staffId,demandId:ids()[index],id:crypto.randomUUID()}};
   const ctx=f.state(duty);
   const run=()=>f.send(cmd,ctx);
   const receipt=run().manualReceipt;
   return {receipt,run,cmd};
 }
 function peer(accept=true,withNote=false){
   const block=f.state(sender).exchange[date].blocks[0];
   if (withNote) f.send({lessonAction:{date,id:block.id,action:'instruct',text:'Synthetic lesson notes'}},f.state(sender));
   f.send({lessonAction:{date,id:block.id,action:'ask',recipientId:provider}},f.state(sender));
   const request=f.read().exchange.requests.at(-1);
   const agree=()=>f.send({lessonAction:{date,id:request.id,action:'accept'}},f.state(colleague));
   if (accept) agree();
   return agree;
 }
return {...f,day,draft,manual,ids,call,peer};
}

const mixed=t=>{
  const f=fixture(t,{stapler:true,required:'1-4',busy:5});
  const receipt=f.manual('assign',0);
  f.manual('clear',1);
  f.manual('skip',2);
  f.allocate();
  assert.deepEqual(display(f.day()).map(r=>r.origin),['smc','Manual blank','No relief','automatic']);
  return {...f,receipt};
};

test('A venue move keeps the officer receipt, automatic selection, holds and reasons',t=>{
  const f=mixed(t), before=f.read();
  const {apply,confirmed}=f.draft(rows=>rows[0].venue='Garden');
  assert.equal(confirmed.blocked,'');
  assert.deepEqual(confirmed.reliefImpact,{kept:2,reopened:0,ended:0,removedHolds:0,unfilled:1});
  apply();
  const old=before.days[date], updated=f.day();
  assert.equal(updated.lessons[0].venue,'Garden');
  for (const field of ['assignments','manualBlank','manualNoCover','noCoverReasons','absences'])
    assert.deepEqual(updated[field],old[field]);
  assert.deepEqual(f.read().runs,before.runs);
  assert.deepEqual(f.receipt.run().manualReceipt,f.receipt.receipt);
  assert.throws(apply,/latest confirmed|changed|Refresh/);
  assert.deepEqual(f.day(),updated);
});

test('A clash frees only the affected period and leaves it eligible for Auto',t=>{
  const f=mixed(t);
  const previous=f.day();
  const first=f.ids()[0];
  const {apply,confirmed}=f.draft(rows=>rows[1].periods='1');
  assert.equal(confirmed.blocked,'');
  assert.deepEqual(confirmed.reliefImpact,{kept:1,reopened:1,ended:0,removedHolds:0,unfilled:2});
  apply();
  assert.deepEqual(f.day().assignments,previous.assignments.filter(a=>a.demandId!==first));
  assert.deepEqual(f.day().manualBlank,previous.manualBlank);
  assert.equal(f.day().manualBlank.includes(first),false);
  assert.deepEqual(f.receipt.run().manualReceipt,f.receipt.receipt);
  assert.equal(f.day().assignments.some(a=>a.demandId===first),false);
  f.draft(rows=>rows[1].periods='5').apply();
  f.allocate(duty,'fill-only');
  assert.equal(f.day().assignments.find(a=>a.demandId===first).origin,'automatic');
  assert.deepEqual(f.day().manualBlank,previous.manualBlank);
});

test('A changed subject with reused IDs retires only the obsolete decisions',t=>{
  const f=mixed(t);
  const {apply,confirmed}=f.draft(rows=>rows[0].subject='Art');
  // A placement check independently prevents a new commitment during
  // an absence. Test demand identity even if that outer check passed.
  assert.match(confirmed.blocked,/Reassign new lessons/);
  assert.throws(apply,/Reassign new lessons/);
  const before=f.day();
  const proposed={...before,lessons:before.lessons.map((l,i)=>i ? l : {...l,subject:'Art'})};
  const {day,impact}=reconcileRelief(f.sql,before,proposed);
  assert.deepEqual(impact,{kept:0,reopened:2,ended:0,removedHolds:2,unfilled:4});
  for (const field of ['assignments','manualBlank','manualNoCover']) assert.deepEqual(day[field],[]);
  assert.deepEqual(day.noCoverReasons,{});
  assert.equal(f.sql.exec('SELECT COUNT(*) n FROM roster_manual_receipts')[0].n,3);
});

test('Suspending a lesson removes the demand instead of reporting a gap',t=>{
  const f=mixed(t);
  const {apply,confirmed}=f.draft(rows=>rows[0].suspended=true);
  assert.equal(confirmed.blocked,'');
  assert.deepEqual(confirmed.reliefImpact,{kept:0,reopened:0,ended:2,removedHolds:2,unfilled:0});
  apply();
  assert.deepEqual(f.ids(),[]);
  assert.deepEqual(f.day().assignments,[]);
});

test('A later report removes invalid Auto cover on first Apply over a baseline',t=>{
  const f=fixture(t);
  f.allocate();
  assert.equal(f.day().assignments.length,1);
  f.report();
  const {apply,confirmed}=f.draft();
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.reopened,1);
  apply();
  assert.deepEqual(f.day().assignments,[]);
  assert.equal(f.ids().length,1);
});
test('Combined cover keeps a zero charge on a room move and reopens if its base lesson vanishes',t=>{
  const f=fixture(t,{stapler:true,required:2,busy:2});
  const manual=f.manual('combine');
  const prior=f.day().assignments;
  assert.equal(prior[0].charge,0);
  f.draft(rows=>rows[1].venue='New room').apply();
  assert.deepEqual(f.day().assignments,prior);
  const second=f.draft(rows=>rows[1].suspended=true);
  assert.equal(second.confirmed.reliefImpact.reopened,1);
  second.apply();
  assert.deepEqual(f.day().assignments,[]);
  assert.deepEqual(manual.run().manualReceipt,manual.receipt);
});

test('Apply rolls back a failed audit and repeats once with the original review',t=>{
  const f=mixed(t);
  const {apply}=f.draft(rows=>rows[1].periods='1');
  const old=f.read();
  f.sql.exec("CREATE TRIGGER fail_review BEFORE INSERT ON suite_history WHEN NEW.module='roster' BEGIN SELECT RAISE(ABORT,'review interrupted'); END");
  assert.throws(apply,/review interrupted/);
  assert.deepEqual(f.read(),old);
  f.sql.exec("DROP TRIGGER fail_review");
  apply();
  const audit=f.sql.exec("SELECT action FROM suite_history WHERE module='roster' ORDER BY rowid DESC")[0];
  assert.match(audit.action,/Relief kept 1 .*Reopened 1 .*Ended 0 .*Holds removed 0 .*Unfilled 2/);
  const edit=JSON.parse(f.sql.exec('SELECT detail FROM roster_edits ORDER BY rowid DESC')[0].detail);
  assert.match(edit.heading,/STAPLER relief review/);
  assert.equal(edit.reset,true);
  assert.equal(edit.text,undefined);
  assert.deepEqual(f.read().archive,old.archive);
  assert.deepEqual(f.read().published,old.published);
});

test('A stale relief preview cannot discard a decision made before Apply',t=>{
  const f=fixture(t,{stapler:true});
  f.allocate();
  const {confirmed,start}=f.draft(rows=>rows[1].periods='2');
  f.manual('skip');
  const changed=f.read();
  assert.throws(()=>f.send({applyStapler:{date,revision:confirmed.revision,token:start.token,
    version:confirmed.version,reviewedStarts:confirmed.schoolPeriodStarts,venueReview:confirmed.venueImpact}}),
    /latest confirmed|changed|Refresh/);
  assert.deepEqual(f.read(),changed);
});

test('A real published decision keeps its Auto selection evidence after a room change before release',t=>{
  const f=fixture(t);
  f.allocate();
  const previous=f.day().assignments;
  f.draft(rows=>rows[0].venue='Another room').apply();
  assert.deepEqual(f.day().assignments,previous);
  f.publish();
  const record=f.read().archive.at(-1);
  assert.equal(record.rows[0].venue,'Another room');
  assert.equal(record.rows[0].coverStaffId,provider);
  assert.match(JSON.stringify(f.state().allocationLogs),/Automatic selection/);
});
test('Only the clashing period of accepted peer relief reopens and never revives',t=>{
  const f=fixture(t,{stapler:true,required:'2-4',busy:5});
  f.peer(true,true);
  const previous=f.read(), ids=f.ids();
  const [original]=previous.exchange.requests;
  const {confirmed,apply}=f.draft(rows=>rows[1].periods='3');
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.kept,2);
  assert.equal(confirmed.reliefImpact.reopened,1);
  apply();
  const current=f.read(), [updated]=current.exchange.requests;
  assert.deepEqual(current.exchange.notes,previous.exchange.notes);
  assert.deepEqual(updated.rows,original.rows);
  assert.equal(updated.status,'replaced');
  assert.equal(updated.decidedAt,original.decidedAt);
  assert.deepEqual(updated.retainedRows,[ids[0],ids[2]]);
  const survivors=previous.days[date].assignments.filter(a=>a.demandId!==ids[1]);
  assert.deepEqual(f.day().assignments,survivors);
  const receipt=f.state(colleague).exchange[date].requests[0];
  assert.deepEqual(receipt.retainedPeriods,[2,4]);
  assert.equal(receipt.status,'replaced');
  f.draft(rows=>rows[1].periods='5').apply();
  assert.deepEqual(f.read().exchange.requests,[updated]);
  assert.deepEqual(f.day().assignments,survivors);
  f.allocate(duty,'fill-only');
  assert.equal(f.day().assignments.find(a=>a.demandId===ids[1]).origin,'automatic');
  f.publish();
  assert.deepEqual(f.read().published[date].map(row=>row.origin),['peer','automatic','peer']);
});

test('A room change preserves accepted peer consent and note scope through publication',t=>{
  const f=fixture(t,{stapler:true});
  f.peer(true,true);
  const previous=f.read(),[record]=previous.exchange.requests;
  const {apply,confirmed}=f.draft(rows=>rows[0].venue='Room B');
  assert.equal(confirmed.blocked,'');
  apply();
  assert.deepEqual(f.day().assignments,previous.days[date].assignments);
  const revised=f.read().exchange.requests[0];
  assert.equal(revised.block,record.block);
  assert.equal(revised.decidedAt,record.decidedAt);
  assert.equal(f.state(colleague).exchange[date].requests[0].status,'accepted');
  assert.equal(f.state(sender).exchange[date].blocks[0].instruction,'Synthetic lesson notes');
  f.publish();
  assert.equal(f.read().published[date][0].origin,'peer');
});

test('A changed pending block expires in full and is never resurrected or shortened',t=>{
  const f=fixture(t,{stapler:true,required:'2-4',busy:5});
  const accept=f.peer(false);
  const request=f.read().exchange.requests[0];
  assert.ok(f.state().data.days[date].peerReservations.length);
  f.draft(rows=>rows[1].periods='3').apply();
  const retired=f.read().exchange.requests[0];
  assert.equal(retired.id,request.id);
  assert.equal(retired.status,'expired');
  assert.deepEqual(retired.rows,request.rows);
  assert.equal(f.state().data.days[date].peerReservations,undefined);
  f.draft(rows=>rows[1].periods='5').apply();
  assert.deepEqual(f.read().exchange.requests,[retired]);
  assert.throws(accept,/expired/);
  assert.deepEqual(f.day().assignments,[]);
});

test('An untouched pending offer keeps its initial reply deadline across Apply',t=>{
  const f=fixture(t,{stapler:true});
  const accept=f.peer(false);
  const previous=f.read().exchange.requests;
  f.draft(rows=>rows[1].venue='Another room').apply();
  assert.deepEqual(f.read().exchange.requests,previous);
  assert.ok(f.state().data.days[date].peerReservations.length);
  accept();
  assert.equal(f.day().assignments[0].origin,'peer');
});

test('Removed lessons retire old instructions and agreements even if the same cards return',t=>{
  const f=fixture(t);
  f.peer(true,true);
  f.draft(rows=>rows[0].suspended=true).apply();
  assert.equal(f.read().exchange.requests[0].status,'replaced');
  assert.deepEqual(f.read().exchange.notes,[]);
  assert.equal(f.read().exchange.retiredNotes[0].text,undefined);
  f.draft(rows=>rows[0].suspended=false).apply();
  assert.equal(f.state(sender).exchange[date].blocks[0].instruction,'');
  assert.equal(f.day().assignments.length,0);
});
test('The second change cannot bring back a previously retired peer period',t=>{
  const f=fixture(t,{required:'2-4',busy:5});
  f.peer();
  const ids=f.ids();
  f.draft(rows=>rows[1].periods='3').apply();
  const original=f.read().exchange.requests[0];
  f.draft(rows=>rows[1].periods='4').apply();
  const revised=f.read().exchange.requests[0];
  assert.deepEqual(revised.retainedRows,[ids[0]]);
  assert.equal(revised.retiredAt,original.retiredAt);
  assert.equal(f.day().assignments.length,1);
  assert.deepEqual(f.state(colleague).exchange[date].requests[0].retainedPeriods,[2]);
  f.draft(rows=>rows[1].periods='5').apply();
  assert.deepEqual(f.read().exchange.requests,[revised]);
});

test('A changed recipient account cannot inherit a peer duty or the agreement',t=>{
  const f=fixture(t);
  f.peer();
  f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','changed@gsps.edu.sg') WHERE staff=?",provider);
  const {confirmed,apply}=f.draft();
  assert.equal(confirmed.reliefImpact.reopened,1);
  apply();
  assert.deepEqual(f.day().assignments,[]);
  assert.equal(f.read().exchange.requests[0].status,'replaced');
  const replacement={role:'user',email:'changed@gsps.edu.sg'};
  assert.equal(f.state(replacement).exchange[date]?.requests?.length || 0,0);
});

test('Keeping an accepted period does not require positive weekly R',t=>{
  const f=fixture(t);
  f.edit(day=>{day.staff.find(p=>p.id===provider).quota='0';});
  f.peer();
  const before=f.day().assignments;
  f.draft(rows=>rows[1].venue='Court').apply();
  f.allocate();
  assert.deepEqual(f.day().assignments,before);
  assert.equal(f.day().staff.find(p=>p.id===provider).quota,'0');
});
const clock=(t,time)=>t.mock.timers.setTime(Date.parse(date+'T'+time+':00+08:00'));

for (const visible of [true,false]) test('Apply keeps '+(visible?'visible':'hidden')+' releases separate until the next Daily Notify',t=>{
  const f=fixture(t);
  f.allocate();
  f.publish();
  if (!visible) f.edit((_,data)=>data.visibility[date]=false);
  const before=f.read(), release=before.archive.at(-1);
  const {confirmed,apply}=f.draft(rows=>rows[1].periods='2');
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.reopened,1);
  assert.equal(confirmed.reliefImpact.releasedChanges,1);
  apply();
  const current=f.read();
  assert.deepEqual(current.published,before.published);
  assert.deepEqual(current.visibility,before.visibility);
  assert.deepEqual(current.archive,before.archive);
  assert.deepEqual(current.days[date].assignments,[]);
  assert.equal(current.published[date][0].coverStaffId,provider);
  assert.equal(current.published[date][0].origin,'automatic');
  f.publish();
  const updated=f.read();
  assert.deepEqual(updated.archive[0],release);
  assert.equal(updated.archive.length,2);
  assert.equal(updated.published[date][0].coverStaffId,null);
});

test('An earlier bell does not close later lessons or release an unrelated started duty',t=>{
  const f=fixture(t,{required:'2-4',busy:5});
  f.peer();
  f.publish();
  const before=f.read();
  clock(t,'08:01');
  const {apply,confirmed}=f.draft(rows=>rows[1].periods='4');
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.reopened,1);
  apply();
  assert.deepEqual(f.day().assignments,before.days[date].assignments.slice(0,2));
  assert.deepEqual(f.read().archive,before.archive);
  assert.deepEqual(f.read().published,before.published);
  assert.deepEqual(f.read().exchange.requests[0].retainedRows,f.ids().slice(0,2));
  f.publish();
  assert.deepEqual(f.read().published[date][0],before.published[date][0]);
});

test('A plan reviewed before the bell cannot change a room once that period starts',t=>{
  const f=fixture(t);
  f.allocate();
  f.publish();
  clock(t,'07:59');
  const {confirmed,apply}=f.draft(rows=>rows[0].venue='Outdoor court');
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.releasedChanges,1);
  const before=f.read();
  clock(t,'08:00');
  assert.match(f.call('read').blocked,/P2.*started/);
  assert.throws(apply,/P2.*started/);
  assert.deepEqual(f.read(),before);
});

test('A later edit can preserve the started half of an ordinary teaching block',t=>{
  const f=fixture(t,{required:5,busy:'2-3'});
  clock(t,'08:01');
  const {apply,confirmed}=f.draft(rows=>rows[1].periods='2');
  assert.equal(confirmed.blocked,'');
  apply();
  assert.equal(f.day().lessons[1].periods,'2');
  const bad=f.draft(rows=>rows[1].periods='3');
  assert.match(bad.confirmed.blocked,/P2.*started/);
  assert.throws(bad.apply,/P2.*started/);
});
test('Revised bells cannot retime an earlier issued teacher duty through Apply',t=>{
  const f=fixture(t);
  f.allocate();
  f.publish();
  const settings=preferences(f.sql);
  settings.timing.periodStarts[2]='08:05';
  savePreferences(f.sql,settings);
  const {confirmed,apply}=f.draft();
  assert.match(confirmed.blocked,/P2.*published duty times/);
  assert.throws(apply,/P2.*published duty times/);
});

test('A started period stays fixed on the earlier applied bell without a release',t=>{
  const f=fixture(t,{stapler:true});
  const settings=preferences(f.sql);
  settings.timing.periodStarts[2]='08:05';
  savePreferences(f.sql,settings);
  clock(t,'08:01');
  const {confirmed,apply}=f.draft(rows=>rows[0].venue='Changed room');
  assert.match(confirmed.blocked,/P[12].*started/);
  assert.throws(apply,/P[12].*started/);
});

test('The unchanged duty keeps its issued charge when a later availability report arrives',t=>{
  const f=fixture(t);
  f.allocate();
  f.publish();
  const previous=f.read();
  f.report();
  clock(t,'08:01');
  const {confirmed,apply}=f.draft(rows=>rows[1].venue='Updated room');
  assert.equal(confirmed.blocked,'');
  apply();
  assert.deepEqual(f.day().assignments,previous.days[date].assignments);
  assert.deepEqual(f.read().published,previous.published);
  assert.equal(f.day().lessons[1].venue,'Updated room');
});
import model from '../../shared/roster-stapler.js';
import {toClassic,fromClassic} from '../public/classic-plan.js';

function splitRoom(rows,start) {
  const plan=toClassic(start,model);
  const tile=plan.tiles.find(t=>t.period===3);
  const changed=model.apply(plan,{type:'edit',tileId:tile.id,patch:{venue:'Garden'}});
  rows.splice(0,rows.length,...fromClassic(changed,start,model).lessons);
}

for (const choice of ['manual','peer','automatic','hold','combined']) test('Splitting one card keeps '+choice+' decisions by original period',t=>{
  const combined=choice==='combined';
  const f=fixture(t,{stapler:true,required:'2-3',busy:combined?'2-3':5});
  if (choice==='peer') f.peer(true,true);
  else if (choice==='automatic') f.allocate();
  else if (choice==='hold') { f.manual('skip',0);f.manual('clear',1); }
  else for (const i of [0,1]) f.manual(combined?'combine':'assign',i);
  f.publish();
  const before=f.day(), original=f.ids();
  const {confirmed,apply}=f.draft(combined ? rows=>{
    const source=rows[1];
    rows.splice(1,1,{...source,periods:'2'},{...source,periods:'3',venue:'Garden',id:crypto.randomUUID()});
  } : splitRoom);
  assert.equal(confirmed.blocked,'');
  assert.equal(confirmed.reliefImpact.ended,0);
  apply();
  assert.equal(f.day().lessons.find(l=>l.venue==='Garden').periods,'3');
  assert.deepEqual(f.ids(),original);
  for (const key of ['assignments','manualNoCover','manualBlank','noCoverReasons'])
    assert.deepEqual(f.day()[key],before[key]);
  f.draft().apply();
  assert.deepEqual(f.ids(),original);
  assert.deepEqual(f.day().assignments,before.assignments);
  f.publish();
  assert.equal(f.read().published[date][1].origin,display(before)[1].origin);
});

test('The first Apply after an imported baseline split keeps the same assignments',t=>{
  const f=fixture(t,{required:'2-3',busy:5});
  f.allocate();
  const before=f.day();
  f.draft(splitRoom).apply();
  assert.deepEqual(f.day().assignments,before.assignments);
  const applied=f.day();
  assert.throws(()=>f.edit(d=>delete d.staplerOrigins),/STAPLER/);
  assert.deepEqual(f.day(),applied);
});
test('A mixed room split gives each period the correct venue and note',t=>{
  const f=fixture(t,{required:'2-3',busy:5});
  f.peer(true,true);
  f.draft(splitRoom).apply();
  const view=f.state(sender).exchange[date];
  assert.equal(view.blocks.length,2);
  assert.ok(view.blocks.every(b=>b.instruction==='Synthetic lesson notes'));
  assert.equal(f.read().exchange.requests[0].appliedBlocks.length,2);
  assert.equal(f.state(colleague).exchange[date].requests[0].status,'accepted');
  assert.deepEqual(display(f.day()).map(r=>[r.period,r.venue]),[[2,''],[3,'Garden']]);
});

test('An incomplete partition with a plausible Classic name is not enough to inherit decisions',t=>{
  const f=fixture(t,{required:'2-4',busy:5});
  f.allocate();
  f.draft(rows=>{
    rows[0].periods='2';
    rows.push({...rows[0],periods:'4',id:'classic_split_'+date+'_0_0_4'});
  }).apply();
  assert.equal(f.day().staplerOrigins,undefined);
  assert.deepEqual(f.day().assignments.map(a=>a.demandId),[f.ids()[0]]);
});

test('An assignment cannot be made to follow a detached lesson using a supplied period map',t=>{
  const f=fixture(t);
  const draft=f.draft();
  draft.apply();
  assert.throws(()=>f.edit(d=>{d.staplerOrigins={version:2,from:0,slots:[['absent',2,'different']]};}),/STAPLER/);
  assert.equal(f.day().staplerOrigins,undefined);
});
