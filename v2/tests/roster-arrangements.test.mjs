import {reviewItems} from './reviewed-plan.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { Problem } from '../server/classes.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { arrangementPreview, checkPlan } from '../server/roster-arrangements.mjs';
import { lessonDetails, combinationDetails, matchesReviewedLesson } from '../public/roster-arrangements.js';
import { instructions } from '../server/roster-exchange.mjs';

const date='2099-01-05';
const user=(name,role='user')=>({email:name+'@gsps.edu.sg',role});
const report={date,email:user('teacher').email,periods:[2,3,4]};
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...params) {
    const rows=db.prepare(query).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['teacher','peer','other','excluded'].map(id=>({id,name:id,group:id==='excluded'?'Excluded':'EO',quota:'5',available:'0-16'}));
  for (const p of day.staff) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
    JSON.stringify({directoryName:p.name,email:user(p.id).email,mobile:'private'}));
  day.lessons=[
    {id:'one',teachers:['teacher'],periods:'2-3',subject:'Math',className:'2A',venue:'Hall'},
    {id:'two',teachers:['peer'],periods:'2,5',subject:'Art',className:'3B'},
    {id:'three',teachers:['other'],periods:'3',subject:'BLK',className:'3C'},
  ];
  const data={days:{[date]:day},onDuty:{[date]:[user('duty').email]},
    absenceCalendar:[{id:'report',date,email:user('other').email,periods:[2],reason:'private'}]};
  writeRoster(sql,data);
  return {sql,day,data,suite};
}
test('Preview gives full timetable for eligible colleagues and limits choices to the selected lessons',t=>{
  const {sql}=fixture(t);
  const view=arrangementPreview(sql,user('teacher'),report);
  const visible = structuredClone(view);
  for (const row of [...visible.lessons,...visible.colleagues]) {
    assert.match(row.review,/^[0-9a-f-]{36}$/);
    delete row.review;
  }
  assert.deepEqual(visible,{name:'teacher',staffId:'teacher',lessons:[2,3].map(period=>({period,id:'one',subject:'Math',className:'2A',venue:'Hall'})),
    colleagues:[{id:'peer',name:'peer',lessons:[2,5].map(period=>({id:'two',period,subject:'Art',className:'3B',venue:''})),available:[3],combine:[2]}]});
  assert.doesNotThrow(()=>checkPlan(view,[{lessonId:'one',period:2,staffId:'peer',combine:true},
    {lessonId:'one',period:3,staffId:'peer'}]));
});
test('A missing employment limit withholds new cover but leaves a class combination for review',t=>{
  const {sql,day,data}=fixture(t);
  const peer=day.staff[1];
  const choices=()=>arrangementPreview(sql,user('teacher'),report).colleagues.find(p=>p.id==='peer');
  for (const quota of ['','0']) {
    peer.quota=quota;
    writeRoster(sql,data);
    assert.deepEqual(choices().available,[3]);
  }
  peer.group='UT';
  writeRoster(sql,data);
  assert.deepEqual(choices().available,[]);
  assert.deepEqual(choices().combine,[2]);
  assert.doesNotMatch(JSON.stringify(choices()),/actualWeekly|employmentCap|quota/);
});

test('Only self and authorised managers can inspect a school report',t=>{
  const {sql}=fixture(t);
  for (const actor of [user('power','power'),user('admin','admin'),user('duty')])
    assert.equal(arrangementPreview(sql,actor,report).name,'teacher');
  for (const actor of [user('other'),user('peer')])
    assert.throws(()=>arrangementPreview(sql,actor,report),{status:403});
  assert.throws(()=>arrangementPreview(sql,user('duty'),{...report,date:'2099-01-06'}),{status:403});
});

test('a teaching group with a reused class label needs fresh review on both sides of a combination',t=>{
  const {sql,data,day}=fixture(t);
  const current=()=>arrangementPreview(sql,user('teacher'),report);
  const pick=view=>({period:2,lessonId:'one',staffId:'peer',combine:true,
    lessonDetails:lessonDetails(view.lessons[0]),combineDetails:combinationDetails(view.colleagues[0],2)});
  const old=pick(current());
  day.lessons[1].groupOnly=true;
  writeRoster(sql,data);
  assert.throws(()=>checkPlan(current(),[old]),{status:409});
  const revised=pick(current());
  day.lessons[0].groupOnly=true;
  writeRoster(sql,data);
  const view=current();
  assert.equal(view.lessons[0].groupOnly,true);
  assert.throws(()=>checkPlan(view,[revised]),{status:409});
  assert.throws(()=>checkPlan(view,[{...revised,lessonDetails:undefined}]),{status:409});
  assert.throws(()=>checkPlan(view,[{...pick(view),combineDetails:undefined}]),{status:409});
  assert.doesNotThrow(()=>checkPlan(view,[pick(view)]));
});

test('shared lesson review compares each class and group, including identical summary labels',()=>{
  const members=[{className:'4A'},{className:'5B',groupOnly:true}];
  const lesson={id:'one',subject:'PAL',className:'4A + 5B',period:2,venue:'Hall',members};
  const demand={lessonId:lesson.id,period:2,subject:lesson.subject,classId:lesson.className,venueId:'Hall',members};
  const item={lessonId:lesson.id,period:2,lessonDetails:lessonDetails(lesson)};
  assert.equal(matchesReviewedLesson(item,demand),true);
  assert.equal(matchesReviewedLesson(item,{...demand,members:[members[0],{className:'5B'}]}),false);
  assert.equal(matchesReviewedLesson(item,{...demand,members:undefined}),false);
  assert.equal(matchesReviewedLesson({...item,lessonDetails:undefined},demand),false);
  assert.equal(matchesReviewedLesson({...item,lessonDetails:item.lessonDetails.slice(0,4)},demand),false);
});

test('removing a shared member with the same label retires proposals, requests and instructions',t=>{
  const {sql,data,day,suite}=fixture(t), actor=user('teacher'), admin=user('admin','admin');
  const base={...day.lessons[0],subject:'PAL',periods:'3'};
  day.lessons=[base,{...base,id:'two',teachers:['other']}];
  day.absences=[{id:'absent',staff:'other',periods:'3'}];
  writeRoster(sql,data);
  const preview=arrangementPreview(sql,actor,{...report,periods:[3]});
  assert.deepEqual(preview.lessons[0].members,[{className:'2A'},{className:'2A'}]);
  const item={date,email:actor.email,lessonId:'one',period:3,staffId:'peer',text:'Read both groups',
    lessonDetails:lessonDetails(preview.lessons[0])};
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[3],plan:reviewItems(sql,actor,[item])}});
  const {id}=saved.rows.find(row=>row.email===actor.email);
  const confirmed=suite.run('roster','save',admin,{expectedActor:admin.email,revision:saved.revision,
    data:{confirmRelief:{id,date,staffId:'teacher',periods:[3],confirmed:true}}});
  const [proposal]=confirmed.exchange[date].proposals;
  assert.equal(proposal.outcome,'ready');
  suite.run('roster','save',actor,{expectedActor:actor.email,revision:confirmed.revision,
    data:{lessonAction:{date,action:'requestProposal',id:proposal.id}}});
  const draft=readRoster(sql), original=display(draft.days[date])[0];
  assert.equal(instructions(draft,date,original).length,1);
  draft.days[date].lessons.reverse();
  assert.equal(instructions(draft,date,display(draft.days[date])[0]).length,1);
  draft.days[date].lessons.shift();
  const remaining=display(draft.days[date])[0];
  assert.equal(original.id,remaining.id);
  assert.equal(original.className,remaining.className);
  assert.deepEqual(instructions(draft,date,remaining),[]);
  writeRoster(sql,draft);
  const state=suite.run('roster','state',admin);
  assert.equal(state.exchange[date].requests[0].status,'expired');
  assert.equal(state.exchange[date].proposals[0].outcome,'changed');
  assert.equal(state.exchange[date].proposals[0].demandId,undefined);
  assert.equal(state.data.days[date].peerReservations,undefined);
});
test('No date, no linked teacher or free period yields no colleagues',t=>{
  const {sql}=fixture(t);
  for (const patch of [{date:'2099-01-06'},{email:user('unknown').email},{periods:[4]}]) {
    const view=arrangementPreview(sql,user('admin','admin'),{...report,...patch});
    assert.deepEqual(view.lessons,[]);
    assert.deepEqual(view.colleagues,[]);
  }
});
test('Stale lesson, availability changes and incorrect combine flag require new review',t=>{
  const {sql,day,data}=fixture(t);
  const current=()=>arrangementPreview(sql,user('teacher'),report);
  const item={period:3,lessonId:'one',staffId:'peer'};
  const conflict=e=>e instanceof Problem && e.status===409;
  for (const patch of [{combine:true},{period:2},{staffId:'other'},{lessonId:'missing'}])
    assert.throws(()=>checkPlan(current(),[{...item,...patch}]),conflict);
  day.staff[1].available='0-2';
  writeRoster(sql,data);
  assert.throws(()=>checkPlan(current(),[item]),conflict);
  assert.doesNotThrow(()=>checkPlan(current(),[{lessonId:'one',period:3,text:'Read'}]));
  day.lessons[0].id='replacement';
  writeRoster(sql,data);
  assert.throws(()=>checkPlan(current(),[{lessonId:'one',period:3,text:'Read'}]),conflict);
});

test('A batch is atomic and allows blank instructions, including an exact retry',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const input={date,alias:aliases[0],aliases,periods:[3]};
  const send=(actor,absenceEntry,requestId=crypto.randomUUID())=>suite.run('roster','report',actor,
    {expectedActor:actor.email,revision:0,requestId,absenceEntry});
  assert.throws(()=>send(user('teacher'),input),/own absence/);
  const item={date,email:aliases[0],period:3,lessonId:'one',staffId:'peer'};
  assert.throws(()=>send(admin,{...input,plan:[item]}),/cannot provide cover/);
  const id=crypto.randomUUID(), result=send(admin,input,id);
  assert.equal(result.rows.filter(r=>aliases.includes(r.email)).length,2);
  assert.equal(send(admin,input,id).applied,result.applied);
});

test('Lesson text belongs only to the selected teacher, period and date',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const item={date,email:aliases[0],period:3,lessonId:'one',text:'Read chapter 2'};
  const result=suite.run('roster','report',admin,{expectedActor:admin.email,revision:0,
    requestId:crypto.randomUUID(),absenceEntry:{date,alias:aliases[0],aliases,periods:[3],plan:reviewItems(suite.sql,admin,[item],aliases)}});
  assert.equal(result.rows.find(r=>r.email===aliases[0]).plan[0].text,item.text);
  assert.deepEqual(result.rows.find(r=>r.email===aliases[0]).plan[0].lessonDetails,['Math','2A','Hall','']);
  assert.equal(result.rows.find(r=>r.email===aliases[1]).plan,undefined);
});

test('teacher and date notes replace only their matching general note and reject unselected targets',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const {noteReview}=arrangementPreview(suite.sql,admin,{date,email:aliases[0],batch:aliases,periods:[3]});
  const send=generalNotes=>suite.run('roster','report',admin,{expectedActor:admin.email,revision:0,
    requestId:crypto.randomUUID(),absenceEntry:{date,alias:aliases[0],aliases,periods:[3],generalNote:'Common',noteReview,generalNotes}});
  const note={date,email:aliases[0],text:'Teacher only'};
  for(const invalid of [[note,note],[{...note,date:'2099-01-06'}],[{...note,email:user('other').email}]])
    assert.throws(()=>send(invalid),/general notes/);
  const {rows}=send([note]);
  assert.equal(rows.find(r=>r.email===aliases[0]).generalNote,note.text);
  assert.equal(rows.find(r=>r.email===aliases[1]).generalNote,'Common');
});

for (const action of ['save','report']) test(action+' preserves No relief and the teacher’s note after a date correction',t=>{
  const {suite}=fixture(t), actor=user('admin','admin'), teacher=user('teacher'), peer=user('peer');
  const run=(revision,absenceEntry,before)=>suite.run('roster',action,actor,{
    expectedActor:actor.email,revision,...(action==='save' ? {data:{absenceEntry}} :
      {absenceEntry,before,requestId:crypto.randomUUID()})});
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{alias:teacher.email,date,periods:[2],reliefRequired:false,
      generalNote:'Teacher only',otherReason:'Old date only'}});
  const old=saved.rows.find(r=>r.email===teacher.email);
  const entry={id:old.id,alias:'TEACHER',date:'2099-01-06',periods:[3]};
  const get=result=>(result.rows || result.data.absenceCalendar).find(r=>r.id===old.id);
  const result=run(saved.revision,entry,old), moved=get(result);
  assert.equal(moved.date,entry.date);
  assert.equal(moved.reliefRequired,false);
  assert.equal(moved.generalNote,'Teacher only');
  assert.equal(moved.otherReason,undefined);
  assert.doesNotMatch(JSON.stringify(suite.run('roster','state',peer)),/Teacher only/);
  const next=get(run(result.revision,{...entry,alias:peer.email},moved));
  assert.equal(next.email,peer.email);
  assert.equal(next.generalNote,undefined);
  assert.equal(next.reliefRequired,undefined);
  assert.doesNotMatch(JSON.stringify(suite.run('roster','state',peer)),/Teacher only|Old date only/);
});

test('lesson text and arrangements stay scoped to the original teacher and date when moving a report',t=>{
  const {suite}=fixture(t), admin=user('admin','admin'), teacher=user('teacher'), peer=user('peer');
  for (const [i,change] of [{date:'2099-01-06'},{alias:peer.email}].entries()) {
    const period=3;
    const entry={date,alias:teacher.email,periods:[period]};
    const save=(revision,absenceEntry,before)=>suite.run('roster','report',admin,{
      expectedActor:admin.email,revision,requestId:crypto.randomUUID(),absenceEntry,before});
    const saved=save(i*2,{...entry,plan:reviewItems(suite.sql,admin,[{date,email:teacher.email,lessonId:'one',period,staffId:'peer',text:'Lesson only'}])});
    const row=saved.rows.find(r=>r.email===teacher.email && r.date===date);
    assert.equal(row.plan[0].staffId,'peer');
    const moved=save(saved.revision,{...entry,id:row.id,...change},row);
    assert.equal(moved.rows.find(r=>r.id===row.id).plan,undefined);
  }
});

test('unchanged IDs cannot transfer notes or combinations to changed lessons after review',t=>{
  const {suite,day,data,sql}=fixture(t), actor=user('teacher');
  const item={date,email:actor.email,period:2,lessonId:'one',text:'At the hall',staffId:'peer',combine:true,
    lessonDetails:['Math','2A','Hall',''],combineDetails:['two','Art','3B','','']};
  reviewItems(sql,actor,[item]);
  const send=()=>suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[2],plan:[item]}});
  day.lessons[0].venue='New venue';
  writeRoster(sql,data);
  assert.throws(send,{status:409});
  day.lessons[0].venue='Hall';
  day.lessons[1].className='4A';
  writeRoster(sql,data);
  assert.throws(send,{status:409});
  day.lessons[1].className='3B';
  writeRoster(sql,data);
  const saved=send().rows.find(r=>r.email===actor.email).plan;
  assert.deepEqual(saved,[{period:2,lessonId:'one',lessonDetails:item.lessonDetails,combineDetails:item.combineDetails,text:'At the hall',staffId:'peer',combine:true}]);
});

for (const changed of [false,true]) test('SMC only forwards reviewed teaching text · changed class '+changed,t=>{
  const {suite,day,data,sql}=fixture(t), actor=user('teacher'), admin=user('admin','admin');
  const plan=[2,3].map(period=>({date,email:actor.email,period,lessonId:'one',text:'Read chapter '+period,
    lessonDetails:['Math','2A','Hall','']}));
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan:reviewItems(suite.sql,actor,plan),generalNote:'Private note',otherReason:'Private reason'}});
  const row=saved.rows.find(r=>r.email===actor.email);
  day.lessons[0].periods='2';
  day.lessons.push({...day.lessons[0],id:'new',periods:'3',className:'2B'});
  if (changed) day.lessons[0].className='2C';
  writeRoster(sql,{...data,absenceCalendar:[row]});
  suite.run('roster','save',admin,{expectedActor:admin.email,revision:saved.revision,
    data:{confirmRelief:{id:row.id,date,staffId:'teacher',periods:[2,3],confirmed:true}}});
  assert.deepEqual((readRoster(sql).exchange?.notes || []).map(n=>n.text),changed?[]:['Read chapter 2']);
});

function proposals(t,change=()=>{}) {
  const {sql,day,suite}=fixture(t), actor=user('teacher'), admin=user('admin','admin');
  const plan=[2,3].map(period=>({date,email:actor.email,period,lessonId:'one',staffId:'peer',combine:period===2}));
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan:reviewItems(suite.sql,actor,plan),generalNote:'Private note',otherReason:'Private reason'}});
  const report=saved.rows.find(r=>r.email===actor.email);
  const data=readRoster(sql);
  change(data.days[date],data);
  writeRoster(sql,data);
  const confirmed=suite.run('roster','save',admin,{expectedActor:admin.email,revision:saved.revision,
    data:{confirmRelief:{id:report.id,date,staffId:'teacher',periods:[2,3],confirmed:true}}});
  const state=person=>suite.run('roster','state',person);
  const act=(person,action,id,values={})=>suite.run('roster','save',person,{expectedActor:person.email,
    revision:state(person).revision,data:{lessonAction:{date,action,id,...values}}});
  return {confirmed,actor,admin,state,act,report,sql,suite};
}

test('A change to capped employment after confirmation blocks sending only the free proposal',t=>{
  const {actor,state,act,sql}=proposals(t);
  const data=readRoster(sql);
  data.days[date].staff[1].group='UT';
  writeRoster(sql,data);
  const review=state(actor).exchange[date].proposals;
  assert.deepEqual(review.map(p=>p.outcome),['review','unavailable']);
  assert.throws(()=>act(actor,'requestProposal',review[1].id),/unavailable/);
  assert.deepEqual(readRoster(sql).exchange.requests,[]);
});

test('confirmation preserves combination and free proposals for specific decisions without sending or assigning',t=>{
  const {confirmed,actor,state,act,report,sql}=proposals(t);
  assert.deepEqual(report.plan[0].combineDetails,['two','Art','3B','','']);
  const {proposals:review,requests}=confirmed.exchange[date];
  assert.equal(requests.length,0);
  assert.deepEqual(review.map(p=>[p.period,p.outcome]),[[2,'review'],[3,'ready']]);
  assert.deepEqual(review.map(p=>[p.venue,p.time]),[['Hall','08:00 to 08:30'],['Hall','08:30 to 09:00']]);
  assert.equal(review[0].demandId,'one_2:teacher');
  assert.equal(review[0].reportId,report.id);
  assert.equal(readRoster(sql).days[date].assignments.length,0);
  assert.equal(state(user('peer')).exchange[date]?.proposals,undefined);
  assert.doesNotMatch(JSON.stringify(state(user('duty')).exchange),/Private note|Private reason/);
  assert.equal(state(actor).exchange[date].proposals[0].demandId,undefined);
  assert.throws(()=>act(user('peer'),'requestProposal',review[1].id),/available/);
  assert.throws(()=>act(actor,'requestProposal',review[0].id),/available/);
  assert.equal(readRoster(sql).exchange.requests.length,0);
  const sent=act(user('duty'),'requestProposal',review[1].id);
  const [request]=sent.exchange[date].requests;
  assert.equal(request.status,'pending');
  const [incoming]=state(user('peer')).exchange[date].requests;
  assert.equal(incoming.venue,'Hall');
  assert.equal(incoming.time,'08:30 to 09:00');
  assert.doesNotMatch(JSON.stringify(incoming),/Private note|Private reason|one_3:teacher/);
  assert.equal(sent.exchange[date].proposals[1].outcome,'pending');
  assert.throws(()=>act(actor,'requestProposal',review[1].id),/available/);
  act(user('peer'),'decline',request.id,{reason:'Private reply'});
  assert.equal(state(actor).exchange[date].requests[0].reason,'Private reply');
  assert.doesNotMatch(JSON.stringify(state(user('duty'))),/Private reply/);
  assert.equal(state(actor).exchange[date].proposals[1].outcome,'declined');
  assert.equal(readRoster(sql).exchange.requests.length,1);
  assert.equal(readRoster(sql).days[date].assignments.length,0);
});

test('a changed colleague lesson and an unavailable colleague remain visible after confirmation',t=>{
  const {confirmed,actor,act,state,sql}=proposals(t,day=>{
    day.lessons[1].className='4C';
    day.staff[1].available='0-2';
  });
  const review=confirmed.exchange[date].proposals;
  assert.deepEqual(review.map(p=>p.outcome),['changed','unavailable']);
  assert.match(review[0].reason,/lesson changed/);
  assert.match(review[1].reason,/unavailable/);
  for(const item of review) assert.throws(()=>act(actor,'requestProposal',item.id),/available/);
  const block=state(actor).exchange[date].blocks[0];
  act(actor,'instruct',block.id,{text:'Teach chapter four'});
  assert.deepEqual(state(actor).exchange[date].proposals.map(p=>p.outcome),['changed','unavailable']);
  assert.equal(readRoster(sql).exchange.requests.length,0);
});

test('SMC combination decision is linked to only the proposed period',t=>{
  const {sql,admin,state}=proposals(t);
  const next=readRoster(sql);
  next.days[date].assignments=[{demandId:'one_2:teacher',staffId:'peer',origin:'smc',charge:0,overrideReason:'Supervise together'}];
  writeRoster(sql,next);
  const outcomes=state(admin).exchange[date].proposals;
  assert.deepEqual(outcomes.map(p=>p.outcome),['combined','ready']);
});

test('a reused demand cannot revive a proposal from a released absence',t=>{
  const {sql,confirmed,state,actor,act}=proposals(t);
  const item=confirmed.exchange[date].proposals[1];
  const next=readRoster(sql);
  next.days[date].absences[0].id='replacement';
  writeRoster(sql,next);
  const stale=state(user('duty')).exchange[date].proposals.find(p=>p.id===item.id);
  assert.equal(stale.outcome,'changed');
  assert.equal(stale.demandId,undefined);
  assert.equal(stale.atConfirmation.outcome,'ready');
  assert.throws(()=>act(actor,'requestProposal',item.id),/available/);
  assert.equal(readRoster(sql).exchange.requests.length,0);
});

test('confirming the remaining period never links an older absence to this proposal or its instructions',t=>{
  const {sql,suite,day,data}=fixture(t), actor=user('teacher'), admin=user('admin','admin');
  const plan=[2,3].map(period=>({date,email:actor.email,period,lessonId:'one',staffId:'peer',
    text:'Read chapter '+period,combine:period===2}));
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan:reviewItems(sql,actor,plan)}});
  const report=saved.rows.find(r=>r.email===actor.email);
  day.absences.push({id:'previous',staff:'teacher',periods:'2',individualRequests:true});
  writeRoster(sql,{...data,absenceCalendar:[report]});
  const confirmed=suite.run('roster','save',admin,{expectedActor:admin.email,revision:saved.revision,
    data:{confirmRelief:{id:report.id,date,staffId:'teacher',periods:[3],confirmed:true}}});
  const [prior,current]=confirmed.exchange[date].proposals;
  assert.equal(prior.outcome,'changed');
  assert.equal(prior.demandId,undefined);
  assert.equal(current.outcome,'ready');
  assert.deepEqual(readRoster(sql).exchange.notes.map(n=>n.text),['Read chapter 3']);
});

test('a request from My lessons for the same colleague also tracks the proposal decision',t=>{
  const {actor,act,state,sql}=proposals(t);
  const block=state(actor).exchange[date].blocks.find(b=>b.label.startsWith('P3'));
  const sent=act(actor,'ask',block.id,{recipientId:'peer'}).exchange[date];
  assert.equal(sent.proposals[1].outcome,'pending');
  assert.equal(sent.proposals[0].outcome,'review');
  act(user('peer'),'accept',sent.requests[0].id);
  assert.equal(state(actor).exchange[date].proposals[1].outcome,'accepted');
  assert.deepEqual(readRoster(sql).days[date].assignments.map(a=>a.demandId),['one_3:teacher']);
});

test('fresh dated review exposes proposal links only to an authorised duty officer for that date',t=>{
  const {admin,suite,confirmed}=proposals(t);
  const read=(person,reviewDate=date)=>suite.run('roster','review',person,
    {expectedActor:person.email,expectedRole:person.role,reviewDate});
  for(const person of [admin,user('duty')]){
    const {exchange,brief}=read(person);
    assert.equal(brief,true);
    assert.deepEqual(exchange[date],{proposals:confirmed.exchange[date].proposals});
    assert.doesNotMatch(JSON.stringify(exchange),/Private reason|Private note/);
    assert.deepEqual(read(person,'2099-01-06').exchange,{});
  }
  for(const person of [user('teacher'),user('peer'),user('other')]) assert.deepEqual(read(person).exchange,{});
});

test('direct save and report require the current reason detail without disclosing it on conflicts',t=>{
  const {suite,sql,data}=fixture(t), actor=user('teacher'), peer=user('peer');
  const type={id:'development',label:'Renamed reason',requiresDetail:true,allowSelectAll:true,
    todayOnly:false,allowedPeriods:null,afterMinutes:null,minStartMinutes:null};
  writeRoster(sql,{...data,absenceTypes:[type]});
  const base={date,alias:actor.email,periods:[2],typeId:type.id};
  function submit(person,action,entry,revision=0,before) {
    const body=action==='save'?{data:{absenceEntry:entry}}:{absenceEntry:entry,before,requestId:crypto.randomUUID()};
    return suite.run('roster',action,person,{expectedActor:person.email,revision,...body});
  }
  for(const action of ['save','report']) for(const extra of [{},{otherReason:'   '},{otherReason:'x'.repeat(251)}])
    assert.throws(()=>submit(actor,action,{...base,...extra}),/detail/i);
  const saved=submit(actor,'report',{...base,otherReason:'   confidential workshop   '});
  const [row]=saved.rows;
  assert.equal(row.otherReason,'confidential workshop');
  const edit={...base,id:row.id,periods:[2,3]};
  assert.throws(()=>submit(actor,'report',{...edit,otherReason:'   '},saved.revision,row),/detail/i);
  const merged=submit(actor,'report',edit,saved.revision,row);
  assert.equal(merged.rows[0].otherReason,row.otherReason);
  const changed=submit(actor,'report',{...edit,otherReason:' New details '},merged.revision,merged.rows[0]);
  assert.equal(changed.rows[0].otherReason,'New details');
  for(const action of ['save','report']) {
    assert.throws(()=>submit(peer,action,{...edit,otherReason:'attempt'},changed.revision),
      error=>!/(confidential workshop|New details)/.test(error.message));
    assert.throws(()=>submit(peer,action,{...base,otherReason:'attempt'},changed.revision),
      error=>!/(confidential workshop|New details)/.test(error.message));
  }
  assert.doesNotMatch(JSON.stringify(suite.run('roster','state',peer)),/confidential workshop|New details/);
  const own=submit(peer,'save',{...base,alias:peer.email,otherReason:'   Peer only   '},changed.revision);
  assert.equal(own.data.absenceCalendar[0].otherReason,'Peer only');
});

import { contacts, dispatch } from '../server/wa.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { noticeRoster } from '../server/suite-roster-storage.mjs';
import { providerAvailability } from '../server/roster-availability.mjs';
import { exchangeCurrent, withPeerReservations } from '../server/roster-exchange.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

function pendingProposal(t,indexed=false,queue=false) {
  const setup=proposals(t,(day,data)=>{
    day.lessons[2].subject='Science';
    if(indexed) for(let i=0;i<512;i++) data.absenceCalendar.push({
      id:'old'+i,email:'other@gsps.edu.sg',date:'2024-01-02',periods:[2],
    });
  });
  const {suite,sql,report,actor,state,act,confirmed}=setup;
  if (queue) {
    sql.exec("UPDATE wa_settings SET enabled=1");
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','8000000'||rowid)");
  }
  const sent=act(actor,'requestProposal',confirmed.exchange[date].proposals[1].id);
  const id=sent.exchange[date].requests[0].id;
  const peer=user('peer');
  const change=patch=>suite.run('roster','report',actor,{
    expectedActor:actor.email,requestId:crypto.randomUUID(),revision:state(actor).revision,before:report,
    absenceEntry:{id:report.id,...patch},
  });
  const current=()=>exchangeCurrent(readRoster(sql),{date,recipient:{id:'peer'},exchangeId:id,templateKey:'mutual_request'},
    defaultPeriodStarts,Date.now(),contacts(sql));
  const reserved=()=>withPeerReservations(noticeRoster(sql,date,date),defaultPeriodStarts,
    Date.now(),providerAvailability(sql)).days[date].peerReservations;
  const available=()=>arrangementPreview(sql,user('other'),{date,email:user('other').email,periods:[3]})
    .colleagues.some(c=>c.id==='peer' && c.available.includes(3));
  return {...setup,peer,id,change,current,reserved,available};
}

for(const indexed of [false,true]) for(const cancel of [true,false])
  test('pending proposal follows report cancellation or shortened periods · indexed '+indexed+' · cancel '+cancel,t=>{
    const {state,act,id,sql,peer,actor,admin,change,current,reserved,available}=pendingProposal(t,indexed);
    const claim=[{staffId:'peer',periods:[3],status:'pending',
      holds:[{demandId:'one_3:teacher',period:3,until:Date.parse(date+'T06:00:00+08:00')}]}];
    assert.equal(state(peer).exchange[date].requests[0].status,'pending');
    assert.equal(state(peer).data.absenceCalendar,undefined);
    assert.doesNotMatch(JSON.stringify(state(peer)),/Private note|Private reason|teacher@gsps/);
    assert.deepEqual(state(admin).data.days[date].peerReservations,claim);
    assert.deepEqual(reserved(),claim);
    assert.equal(current(),true);
    assert.equal(available(),false);
    change(cancel ? {cancel:true} : {date,alias:actor.email,periods:[2]});
    assert.equal(state(peer).exchange[date].requests[0].status,'expired');
    assert.equal(state(actor).exchange[date].proposals[1].outcome,'changed');
    assert.equal(state(admin).data.days[date].peerReservations,undefined);
    assert.equal(reserved(),undefined);
    assert.equal(current(),false);
    assert.equal(available(),true);
    assert.throws(()=>act(peer,'accept',id),/expired/);
    assert.deepEqual(readRoster(sql).days[date].assignments,[]);
  });

test('a changed report identity or changed P3 plan cannot approve an older pending proposal',t=>{
  const {state,act,id,sql,peer,report}=pendingProposal(t);
  const before=readRoster(sql);
  for(const mutate of [
    row=>row.email='different@gsps.edu.sg',row=>row.date='2099-01-06',row=>row.reliefRequired=false,
    row=>row.periods=[2],row=>row.plan[1].lessonDetails[0]='New subject',row=>row.plan[1].staffId='other',
    row=>row.plan[1].combine=true,row=>row.plan[1].lessonId='replacement',row=>row.plan[1].text='Different text',
  ]){
    const changed=structuredClone(before);
    mutate(changed.absenceCalendar.find(r=>r.id===report.id));
    writeRoster(sql,changed);
    assert.equal(state(peer).exchange[date].requests[0].status,'expired',mutate.toString());
    assert.throws(()=>act(peer,'accept',id),/expired/);
  }
});

test('cancelling the original report preserves a previously accepted duty and its history',t=>{
  const {state,act,id,sql,peer,actor,change}=pendingProposal(t);
  act(peer,'accept',id);
  const approved=readRoster(sql).days[date].assignments;
  change({cancel:true});
  assert.equal(state(peer).exchange[date].requests[0].status,'accepted');
  assert.equal(state(actor).exchange[date].proposals[1].outcome,'accepted');
  assert.deepEqual(readRoster(sql).days[date].assignments,approved);
});

for(const indexed of [false,true]) for(const staffId of ['teacher','peer'])
  test('an account reassignment cannot inherit a proposal or decide pending cover · '+staffId+' · indexed '+indexed,t=>{
    const {sql,peer,actor,admin,state,act,id,reserved,current}=pendingProposal(t,indexed);
    const other=user('replacement');
    const originalBlock=state(actor).exchange[date].blocks[0].id;
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff=?",other.email,staffId);
    const replacement=state(other).exchange[date];
    assert.equal(replacement?.proposals,undefined);
    assert.deepEqual(replacement?.requests || [],[]);
    assert.deepEqual(replacement?.blocks || [],[]);
    if (staffId==='teacher') assert.throws(()=>act(other,'instruct',originalBlock,{text:'New text'}),/lesson blocks/);
    const remaining=staffId==='teacher'?peer:actor;
    assert.equal(state(remaining).exchange[date].requests[0].status,'expired');
    assert.equal(state(admin).data.days[date].peerReservations,undefined);
    assert.equal(reserved(),undefined);
    assert.equal(current(),false);
    for(const login of [other,peer]) assert.throws(()=>act(login,'accept',id),/expired|school account/);
    assert.deepEqual(readRoster(sql).days[date].assignments,[]);
  });

for (const cancel of [true,false]) test('scheduled draft checks indexed source report · cancelled '+cancel,t=>{
  const {sql,change}=pendingProposal(t,true);
  if (cancel) change({cancel:true});
  assert.equal(runScheduledDraft(sql,Date.parse(date+'T06:29:00+08:00')),true);
  // The report can remain active, but the 06:00 reservation has ended.
  assert.equal(readRoster(sql).days[date].peerReservations,undefined);
});

for (const action of ['valid','cancel','reassign']) test('synthetic dispatch rechecks proposal source · '+action,async t=>{
  const {sql,change}=pendingProposal(t,true,true);
  if (action==='cancel') change({cancel:true});
  if (action==='reassign')
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='teacher'");
  const bodies=[];
  await dispatch({sql,env:{WHATSAPP_ACCESS_TOKEN:'synthetic'},ctx:{storage:{transactionSync:f=>f()}}},
    async (_,req)=>{
      bodies.push(req.body);
      return Response.json({messages:[{id:crypto.randomUUID()}]});
    });
  assert.equal(bodies.length,action==='valid'?1:0);
  assert.doesNotMatch(JSON.stringify(bodies),/Private note|Private reason|teacher@gsps/);
});

test('An activity without a class label can be proposed, but a duty or an empty slot cannot be combined',t=>{
  const {sql,data,day}=fixture(t);
  for (const [subject,className,allowed] of [['Learning Event','',true],['','4A',true],['','',false],
    ['Recess duty','3A',false],['AM DUTY','',false],['PD workshop','3A',false],['BLK','3A',false]]) {
    Object.assign(day.lessons[1],{subject,className,venue:'Hall'});
    writeRoster(sql,data);
    const view=arrangementPreview(sql,user('teacher'),report);
    const peer=view.colleagues.find(c=>c.id==='peer');
    assert.deepEqual(peer.combine,allowed?[2]:[],subject+' '+className);
    const plan=()=>checkPlan(view,[{period:2,lessonId:'one',staffId:'peer',combine:true}]);
    if (allowed) assert.doesNotThrow(plan);
    else assert.throws(plan,{status:409});
  }
});

test('SMC cannot combine into a duty, including after the proposed class has changed',t=>{
  const {sql,admin,suite,state}=proposals(t);
  const data=readRoster(sql);
  const day=data.days[date];
  Object.assign(day.lessons[1],{subject:'Recess duty',className:'3A'});
  writeRoster(sql,data);
  const current=state(admin);
  assert.equal(current.exchange[date].proposals[0].outcome,'changed');
  day.assignments=[{demandId:'one_2:teacher',staffId:'peer',origin:'smc',charge:0,overrideReason:'Supervise together'}];
  assert.throws(()=>suite.run('roster','save',admin,{expectedActor:admin.email,revision:current.revision,data}),/combine/i);
  assert.equal(readRoster(sql).days[date].assignments.length,0);
});

test('a teaching group label alone is not a class for Combine',t=>{
  const {sql,data,day}=fixture(t);
  for (const subject of ['', 'Art']) {
    Object.assign(day.lessons[1],{subject,className:'CL1',groupOnly:true});
    writeRoster(sql,data);
    const review=arrangementPreview(sql,user('teacher'),report);
    const peer=review.colleagues.find(c=>c.id==='peer');
    const choose=()=>checkPlan(review,[{period:2,lessonId:'one',staffId:'peer',combine:true,
      combineDetails:combinationDetails(peer,2)}]);
    assert.deepEqual(peer.combine,subject ? [2] : []);
    if (subject) assert.doesNotThrow(choose);
    else assert.throws(choose,{status:409});
  }
});

import { newSharedSources } from '../server/roster-shared-sources.mjs';

for (const indexed of [false,true]) test('A common note checks unvisited teachers before saving any row, indexed '+indexed,t=>{
  const f=batchSchool(t,{indexed});
  const baseline=f.read().absenceCalendar;
  const generalNote='All selected classes';
  const {noteReview}=f.review();
  assert.ok(noteReview);
  assert.equal(f.review(1).noteReview,noteReview);
  const entry={date,alias:f.aliases[0],aliases:f.aliases,periods:[2,3],generalNote};
  assert.throws(()=>f.post(entry),{status:409});
  assert.throws(()=>f.post({...entry,noteReview,until:'2099-01-06'}),{status:409});
  f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='peer'",user('elsewhere').email);
  assert.throws(()=>f.post({...entry,noteReview}),{status:409});
  assert.deepEqual(f.read().absenceCalendar,baseline);
  const refreshed=f.review().noteReview;
  assert.notEqual(refreshed,noteReview);
  const {rows}=f.post({...entry,noteReview:refreshed});
  assert.equal(rows.filter(row=>row.generalNote===generalNote).length,2);
  assert.ok(rows.every(row=>!Object.hasOwn(row,'noteReview')));
});

test('A whole date range shares one review even without relief lessons',t=>{
  const f=batchSchool(t);
  const until='2099-01-06',noteDates=[date,until];
  const {noteReview}=f.review(0,{periods:[],noteDates});
  assert.equal(f.review(1,{date:until,periods:[],noteDates}).noteReview,noteReview);
  const entry={date,until,alias:f.aliases[0],aliases:f.aliases,periods:[2,3],reliefRequired:false};
  assert.throws(()=>f.post({...entry,noteReview,instructionsNA:true}),/general note/);
  const {rows}=f.post({...entry,noteReview,generalNote:'No cover needed'});
  assert.equal(rows.filter(row=>row.generalNote==='No cover needed').length,4);
});

function batchSchool(t,{indexed=false,coTeaching=false}={}) {
  const {sql,day,data,suite}=fixture(t), admin=user('admin','admin');
  const aliases=['teacher','peer'].map(id=>user(id).email);
  const periods=[2,3];
  day.lessons=aliases.map((_,i)=>({id:['one','two'][i],teachers:[['teacher','peer'][i]],
    periods:'2-3',subject:'FORM',className:['4A','4B'][i],venue:'Hall'}));
  if (coTeaching) day.lessons=[{...day.lessons[0],teachers:['teacher','peer']}];
  day.staff[3].group='EO';
  data.absenceCalendar=indexed ? Array.from({length:512},(_,i)=>({
    id:'old'+i,date:'2026-10-15',periods:[1],email:user('other').email})) : [];
  writeRoster(sql,data);
  const read=()=>readRoster(sql);
  let revision=0;
  function run(action,actor,body) {
    const result=suite.run('roster',action,actor,{expectedActor:actor.email,expectedRole:actor.role,revision,...body});
    revision=result.revision ?? revision;
    return result;
  }
  const review=(i=0,extra={},actor=admin)=>run('arrangements',actor,{date,email:aliases[i],batch:aliases,periods,...extra});
  const post=(entry,before,actor=admin)=>run('report',actor,{requestId:crypto.randomUUID(),absenceEntry:entry,before});
  const save=plan=>post({date,alias:aliases[0],aliases,periods,plan});
  const confirm=i=>{
    const staffId=['teacher','peer'][i];
    const {id}=read().absenceCalendar.find(row=>row.email===aliases[i]);
    return run('save',admin,{data:{confirmRelief:{date,id,staffId,periods,confirmed:true}}});
  };
  const plan=()=>aliases.flatMap((email,i)=>{
    const preview=review(i);
    return preview.lessons.map(l=>({review:l.review,
    date,email,lessonId:l.id,period:l.period,lessonDetails:lessonDetails(l),text:'Group '+i+' P'+l.period,
    ...(i===0 && l.period===2 && {staffId:'other',colleagueReview:preview.colleagues.find(c=>c.id==='other').review}),
    }));
  });
  return {sql,day,data,review,read,save,plan,post,confirm,aliases,run,state:id=>suite.run('roster','state',user(id))};
}

for (const selected of [0,1,2]) test('Only a fully confirmed instruction choice reaches a shared personal duty · '+selected,t=>{
  const {sql,read,aliases,run,post,confirm,state}=batchSchool(t,{coTeaching:true,indexed:true});
  const admin=user('admin','admin');
  for (const [i,alias] of aliases.entries())
    post({date,alias,periods:[2,3],...(i<selected ? {instructionsNA:true} : {})});
  confirm(1);
  confirm(0);
  const data=read(),day=data.days[date];
  day.assignments=display(day).map(r=>({staffId:'other',demandId:r.id,origin:'manual'}));
  const rows=display(day);
  assert.equal(rows.length,2);
  const id=crypto.randomUUID();
  const rule={id:'n1',levels:[4],classes:['4A'],periods:[2],enabled:true,text:'Meet in the hall'};
  run('save',admin,{data:{customInstructions:[rule]}});
  run('save',admin,{data:{...read(),days:{[date]:day},visibility:{[date]:true},
    published:{[date]:rows},archive:[{date,rows,id,at:new Date().toISOString(),noticeMode:'quiet'}]}});
  const duties=()=>state('other').waDuties[date].periods;
  const expected=selected===2 ? 'Instructions not applicable.' : '';
  assert.deepEqual(duties().map(row=>row.instruction || ''),[
    [expected,'SMC · Meet in the hall'].filter(Boolean).join('\n'),expected]);
  assert.equal(state('teacher').waDuties[date],undefined);
  assert.doesNotMatch(JSON.stringify(rows),/instructionsNA|not applicable|@gsps/);
  const revised=read();
  for(const row of revised.absenceCalendar.filter(a=>a.date===date)) {
    delete row.instructionsNA;
    row.generalNote='Confidential';
  }
  writeRoster(sql,revised);
  assert.equal(duties()[1].instruction || '',expected);
  assert.doesNotMatch(JSON.stringify(duties()),/Confidential|@gsps/);
  if (selected===2) {
    const absence=day.absences.find(r=>r.staff==='teacher');
    run('save',admin,{data:{releaseAbsence:{date,id:absence.id,periods:[2],confirmed:true}}});
    assert.deepEqual(read().exchange.omissions.find(r=>r.absenceId===absence.id).periods,[3]);
    assert.deepEqual(duties().map(r=>[r.period,r.instruction]),[[3,expected]]);
  }
});

test('A teaching note after a fully confirmed instruction choice takes priority',t=>{
  const {aliases,post,confirm,run,read,state}=batchSchool(t);
  post({date,alias:aliases[0],aliases,periods:[2,3],instructionsNA:true});
  confirm(0);confirm(1);
  const data=read(),day=data.days[date];
  day.assignments=display(day).map(r=>({staffId:'other',demandId:r.id,origin:'manual'}));
  const rows=display(day),admin=user('admin','admin');
  run('save',admin,{data:{...data,visibility:{[date]:true},published:{[date]:rows},
    archive:[{date,rows,id:crypto.randomUUID(),at:new Date().toISOString(),noticeMode:'quiet'}]}});
  const personal=()=>state('other').waDuties[date].periods.map(r=>r.instruction);
  assert.deepEqual(personal(),['Instructions not applicable.','Instructions not applicable.']);
  const block=state('teacher').exchange[date].blocks[0];
  run('save',user('teacher'),{data:{lessonAction:{date,id:block.id,action:'instruct',text:'Lesson update'}}});
  assert.deepEqual(personal(),['teacher · Lesson update','teacher · Lesson update']);
});

for (const coTeaching of [false,true]) for (const indexed of [false,true])
  test('a batch previews one shared vacancy, keeps each teacher’s note and proposes only one colleague · co teaching '+coTeaching+' · indexed '+indexed,t=>{
    const {sql,read,review,save,plan,aliases}=batchSchool(t,{indexed,coTeaching});
    for (const i of [0,1]) {
      const view=review(i);
      assert.deepEqual(view.lessons.map(l=>[l.period,l.id,l.className,l.shared]),
        [2,3].map(p=>[p,'one',coTeaching?'4A':'4A + 4B',true]));
      assert.equal(view.colleagues.length,2);
      assert.doesNotMatch(JSON.stringify(view),/@gsps|private|absentStaffIds|mobile|reportId/);
      assert.deepEqual(review(i,{batch:[aliases[i]]}).lessons,[]);
    }
    const duplicate=plan();
    duplicate[2].staffId='excluded';
    assert.throws(()=>save(duplicate),/one colleague for a shared lesson/);
    assert.equal(read().absenceCalendar.some(r=>r.date===date),false);
    assert.equal(sql.exec("SELECT count(*) AS n FROM suite_history WHERE module='roster'")[0].n,0);
    const result=save(plan());
    for (const [i,email] of aliases.entries()) {
      const row=result.rows.find(r=>r.email===email);
      assert.deepEqual(row.plan.map(item=>item.text),['Group '+i+' P2','Group '+i+' P3']);
      assert.equal(row.plan.filter(item=>item.staffId).length,i===0?1:0);
      assert.doesNotMatch(JSON.stringify(row.plan),/@gsps|private|absentStaffIds|mobile/);
    }
    assert.deepEqual(read().days[date].absences,[]);
    assert.deepEqual(read().days[date].assignments,[]);
    assert.deepEqual(read().exchange?.requests || [],[]);
  });

test('a batch preview needs dated authority for every teacher and rejects mixed saved scopes',t=>{
  const {review,aliases,save}=batchSchool(t);
  const self=user('teacher'), duty=user('duty');
  assert.throws(()=>review(0,{},self),{status:403});
  assert.throws(()=>review(0,{date:'2099-01-06'},duty),{status:403});
  assert.equal(review(0,{},duty).lessons.length,2);
  assert.equal(review(0,{batch:undefined},self).lessons.length,0);
  for (const batch of [null,[],[aliases[1]],['wrong',aliases[0]],[...aliases,aliases[0].toUpperCase()],Array(367).fill(aliases[0])])
    assert.throws(()=>review(0,{batch}));
  const {id}=save([]).rows.find(r=>r.email===aliases[0]);
  assert.throws(()=>review(0,{reportId:id}));
  assert.throws(()=>review(0,{reportId:id,batch:undefined,periods:[2]}),{status:409});
});

test('unavailable STAPLER links block both free slots and combination offers for a whole batch',t=>{
  const {sql,day,data,review,save,read,aliases}=batchSchool(t);
  day.staplerDate=date;
  day.staff[1].id='local';
  day.lessons[0].subject='Math';
  Object.assign(day.lessons[1],{teachers:['local'],subject:'Art',periods:'2,5'});
  writeRoster(sql,data);
  const view=review(0);
  assert.ok(!view.colleagues.some(c=>c.id==='local'));
  assert.deepEqual(review(1,{periods:[3]}).lessons,[]);
  // A local label without an applied identity is not a verified colleague
  // even when an old Staff field lists the period and they teach at P2.
  const single=review(0,{batch:undefined}).colleagues;
  assert.ok(!single.some(c=>c.id==='local'));
  for (const period of [2,3]) {
    const item={date,email:aliases[0],period,lessonId:'one',staffId:'local',combine:period===2};
    assert.throws(()=>save([item]),/cannot provide cover/);
    assert.deepEqual(read().absenceCalendar,[]);
  }
});

for (const status of ['inactive','duplicate','missing']) test('free choices require a unique active recipient · '+status,t=>{
  const {sql}=fixture(t);
  if (status==='inactive')
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryStatus','Inactive') WHERE staff='peer'");
  if (status==='duplicate')
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','PEER@gsps.edu.sg') WHERE staff='other'");
  if (status==='missing') sql.exec("DELETE FROM contact_profiles WHERE staff='peer'");
  const view=arrangementPreview(sql,user('teacher'),report);
  const peer=view.colleagues.find(c=>c.id==='peer');
  if (status==='inactive') {
    // A known inactive colleague is not a new relief candidate, even
    // for combining. A missing address alone still allows class review.
    assert.equal(peer,undefined);
    assert.throws(()=>checkPlan(view,[{period:2,lessonId:'one',staffId:'peer',combine:true}]),{status:409});
  } else {
    assert.deepEqual(peer.available,[]);
    assert.deepEqual(peer.combine,[2]);
  }
  assert.throws(()=>checkPlan(view,[{period:3,lessonId:'one',staffId:'peer'}]),{status:409});
});

test('remaining staff, suspended lessons, teaching groups and placeholder rooms do not create a false shared vacancy',t=>{
  const {day,sql,data,review,plan,save}=batchSchool(t);
  const previous=plan();
  day.lessons[1].teachers.push('other');
  writeRoster(sql,data);
  assert.deepEqual(review().lessons,[]);
  assert.throws(()=>save(previous),{status:409});
  day.lessons[1].teachers.pop();
  for (const patch of [{suspended:true},{groupOnly:true},{venue:'Studio'}]) {
    const original={...day.lessons[1]};
    Object.assign(day.lessons[1],patch);
    writeRoster(sql,data);
    assert.ok(review().lessons.every(l=>!l.shared && l.className==='4A'));
    day.lessons[1]=original;
  }
  for (const l of day.lessons) l.venue='TBC';
  writeRoster(sql,data);
  assert.ok(review().lessons.every(l=>!l.shared && l.className==='4A'));
  assert.throws(()=>save(previous),{status:409});
});

test('a delayed source requires the exact prior absence on the same period',t=>{
  const {day}=batchSchool(t);
  day.absences=[{id:'earlier',staff:'teacher',periods:'2,3'},{id:'latest',staff:'peer',periods:'2'}];
  assert.deepEqual(newSharedSources(day,'peer'),[{absenceId:'earlier',staffId:'teacher',period:2,demandId:'one_2:shared'}]);
  assert.deepEqual(newSharedSources(day,'teacher'),[]);
  day.absences.unshift({id:'duplicate',staff:'teacher',periods:'2'});
  assert.deepEqual(newSharedSources(day,'peer'),[]);
  day.absences.shift();
  day.lessons[1].venue='Studio';
  assert.deepEqual(newSharedSources(day,'peer'),[]);
});

test('saved shared edits rebuild only reviewed periods, without accepting another teacher list or exposing staff links',t=>{
  const {save,plan,review,post,aliases,read}=batchSchool(t,{indexed:true});
  const {rows}=save(plan());
  const [owner,partner]=aliases.map(email=>rows.find(row=>row.email===email));
  const actor=user('teacher');
  const preview=()=>review(0,{reportId:owner.id,batch:undefined},actor);
  const view=preview();
  assert.deepEqual(view.lessons.map(l=>l.period),[2,3]);
  assert.ok(view.lessons.every(l=>l.shared));
  assert.doesNotMatch(JSON.stringify(view),/@gsps|Group 1|peer|absentStaffIds/);
  assert.throws(()=>review(0,{reportId:owner.id},actor));
  const lessons=owner.plan.map(({lessonId,lessonDetails,period})=>({lessonId,lessonDetails,period,text:'New '+period}));
  post({id:owner.id,instructions:{staffId:'teacher',generalNote:'',lessons,withdraw:[]}},owner,actor);
  const current=read().absenceCalendar.filter(row=>row.date===date);
  assert.deepEqual(current.find(row=>row.id===owner.id).plan.map(l=>l.text),['New 2','New 3']);
  assert.deepEqual(current.find(row=>row.id===partner.id),partner);
  post({id:partner.id,cancel:true},partner);
  assert.deepEqual(preview().lessons,[]);
});

for (const first of [0,1]) for(const coTeaching of [false,true])
  test('shared proposals and private notes activate once, only after both confirmations · first '+first+' · co teaching '+coTeaching,t=>{
    const {save,plan,confirm,read}=batchSchool(t,{indexed:true,coTeaching});
    save(plan());
    confirm(first);
    assert.deepEqual(display(read().days[date]),[]);
    assert.deepEqual(read().exchange.notes,[]);
    const final=confirm(1-first);
    const state=read(), rows=display(state.days[date]);
    assert.equal(rows.length,2);
    for (const row of rows)
      assert.deepEqual(instructions(state,date,row).map(n=>n.text).sort(),['Group 0 P'+row.period,'Group 1 P'+row.period]);
    assert.deepEqual(final.exchange[date].proposals.map(p=>p.outcome),['ready']);
    assert.deepEqual(state.exchange.requests,[]);
    assert.deepEqual(state.days[date].assignments,[]);
    assert.doesNotMatch(JSON.stringify(rows),/Group 0|Group 1|@gsps|absentStaffIds|reportId/);
  });

test('an earlier calendar cancellation prevents delayed activation of its shared notes or proposals',t=>{
  const {save,plan,confirm,read,post,aliases}=batchSchool(t);
  const row=save(plan()).rows.find(r=>r.email===aliases[0]);
  confirm(0);
  post({id:row.id,cancel:true},row);
  confirm(1);
  const state=read();
  assert.equal(state.exchange.notes.length,2);
  assert.ok(state.exchange.notes.every(n=>n.text.startsWith('Group 1')));
  assert.ok(state.exchange.proposals.every(p=>!p.demandId));
});

test('a released period with a former proposal is editable without remaking the other confirmed duty',t=>{
  const {save,plan,confirm,read,post,aliases,run,review}=batchSchool(t);
  const row=save(plan()).rows.find(r=>r.email===aliases[0]);
  confirm(0);confirm(1);
  const day=read().days[date], id=day.absences[0].id;
  run('save',user('admin','admin'),{data:{releaseAbsence:{date,id,periods:[2],confirmed:true}}});
  const view=review(0,{reportId:row.id,batch:undefined},user('teacher'));
  assert.deepEqual(view.locked,[3]);
  assert.deepEqual(view.lessons.map(l=>l.period),[2]);
  const lessons=view.lessons.map(l=>({lessonId:l.id,period:l.period,lessonDetails:lessonDetails(l),text:'New instructions'}));
  const [saved]=post({id:row.id,instructions:{staffId:'teacher',lessons,withdraw:[2],generalNote:''}},row,user('teacher')).rows;
  assert.deepEqual(saved.plan[1],row.plan[1]);
  assert.equal(saved.plan[0].text,'New instructions');
  assert.equal(saved.plan[0].staffId,undefined);
  const state=read(), rows=display(state.days[date]);
  assert.equal(rows.length,1);
  assert.deepEqual(instructions(state,date,rows[0]).map(n=>n.text).sort(),['Group 0 P3','Group 1 P3']);
});

test('lesson grouping distinguishes changed teaching teams but never identifies a co teacher',t=>{
  const {day,sql,data}=fixture(t);
  const original=day.lessons[0];
  day.lessons=[['teacher','peer'],['peer','teacher'],['teacher','other'],['teacher'],['teacher','peer']]
    .map((teachers,i)=>({...original,teachers,id:'l'+i,periods:String(i)}));
  writeRoster(sql,data);
  const view=arrangementPreview(sql,user('teacher'),{...report,periods:[0,1,2,3,4]});
  assert.deepEqual(view.lessons.map(l=>l.teamIndex),[0,0,1,undefined,0]);
  assert.doesNotMatch(JSON.stringify(view.lessons),/peer|other|@|teachers|staffIds/);
  assert.deepEqual(view.lessons.map(lessonDetails),Array(5).fill(['Math','2A','Hall','']));
});

test('swapping the source classes inside one shared venue splits adjacent instruction groups',t=>{
  const {sql,day,data,review}=batchSchool(t);
  day.lessons=[2,3].flatMap(period=>day.lessons.map((lesson,i)=>({...lesson,id:lesson.id+period,
    periods:String(period),teachers:day.lessons[period===2?i:1-i].teachers})));
  writeRoster(sql,data);
  const {lessons}=review(0);
  assert.deepEqual(lessons.map(l=>l.className),['4A + 4B','4A + 4B']);
  assert.deepEqual(lessons.map(l=>l.teamIndex),[0,1]);
});

test('one teacher can be free on the next date while their local ID was absent on the previous timetable',t=>{
  const {sql,day,data,post,read,aliases}=batchSchool(t);
  const later='2099-01-06';
  day.lessons[0].subject='Math';
  day.lessons[1].periods='5';
  data.days[later]=structuredClone({...day,date:later});
  day.staplerDate=date;
  day.staff[1].id='local';
  day.lessons[1].teachers=['local'];
  writeRoster(sql,data);
  const choice={email:aliases[0],period:3,lessonId:'one',text:'Math',staffId:'peer'};
  for (const dateAndId of [{date,staffId:'local'},{date:later,staffId:'peer'}]) {
    assert.throws(()=>post({date,until:later,alias:aliases[0],aliases,periods:[3],plan:[{...choice,...dateAndId}]}),
      /cannot provide cover/);
    assert.deepEqual(read().absenceCalendar,[]);
  }
  post({date,alias:aliases[0],aliases,periods:[3]});
  post({date:later,alias:aliases[0],periods:[3],plan:reviewItems(sql,user('admin','admin'),[{...choice,date:later}])});
  const rows=read().absenceCalendar;
  assert.deepEqual(rows.filter(r=>r.date===date).map(r=>r.plan),[undefined,undefined]);
  assert.equal(rows.find(r=>r.date===later).plan[0].staffId,'peer');
});

test('P0 remains locked when editing the unstarted P16 instruction',t=>{
  const {day,sql,data,post,aliases,review,read}=batchSchool(t);
  day.policy.reliefPeriods=[0,16];
  day.lessons=[{id:'endpoints',teachers:['teacher'],periods:'0,16',subject:'Math',className:'4A',venue:'Room'}];
  writeRoster(sql,data);
  const actor=user('teacher');
  const plan=[0,16].map(period=>({date,email:aliases[0],period,text:'Original '+period,
    lessonDetails:['Math','4A','Room',''],lessonId:'endpoints'}));
  const [row]=post({date,alias:actor.email,periods:[0,16],plan:reviewItems(sql,actor,plan)},undefined,actor).rows;
  const fresh=read();
  fresh.days[date].started='0';
  writeRoster(sql,fresh);
  const result=review(0,{batch:undefined,reportId:row.id,periods:[0,16]},actor);
  assert.deepEqual(result.locked,[0]);
  const lessons=result.lessons.map(l=>({period:l.period,lessonId:l.id,lessonDetails:lessonDetails(l),text:'Only P16'}));
  const [saved]=post({id:row.id,instructions:{staffId:'teacher',generalNote:'',lessons,withdraw:[]}},row,actor).rows;
  assert.deepEqual(saved.plan.map(i=>[i.period,i.text]),[[0,'Original 0'],[16,'Only P16']]);
});

for (const coTeaching of [false,true]) test('only one colleague can be proposed per saved shared vacancy · co teaching '+coTeaching,t=>{
  const {save,plan,aliases,review,post,confirm,read}=batchSchool(t,{indexed:true,coTeaching});
  const {rows}=save(plan());
  const [owner,partner]=aliases.map(email=>rows.find(row=>row.email===email));
  const preview=(i,row)=>review(i,{reportId:row.id,batch:undefined,editProposals:true},user(i?'peer':'teacher'));
  const replace=(i,row,view,period)=>{
    const {lessonId,lessonDetails}=row.plan.find(item=>item.period===period);
    const changes=[{period,lessonId,lessonDetails,staffId:'excluded'}];
    return post({id:row.id,proposals:{review:view.review,changes}},row,user(i?'peer':'teacher'));
  };
  const peer=preview(1,partner);
  assert.deepEqual(peer.lessons.map(l=>l.period),[3]);
  assert.match(peer.message,/P2 already has a proposal/);
  assert.doesNotMatch(JSON.stringify(peer),/@gsps|Group 0|teacher|absentStaffIds/);
  assert.throws(()=>replace(1,partner,peer,2));
  replace(1,partner,peer,3);
  const teacher=preview(0,owner);
  assert.deepEqual(teacher.lessons.map(l=>l.period),[2]);
  assert.match(teacher.message,/P3 already has a proposal/);
  assert.throws(()=>replace(0,owner,teacher,3));
  replace(0,owner,teacher,2);
  assert.deepEqual(read().absenceCalendar.filter(r=>r.date===date).map(row=>row.plan.map(i=>i.staffId)),
    [['excluded',undefined],[undefined,'excluded']]);
  assert.equal(read().exchange,undefined);
  confirm(0);
  confirm(1);
  const {exchange}=read();
  assert.deepEqual(exchange.proposals.map(p=>[p.period,p.staffId]).sort(),[[2,'excluded'],[3,'excluded']]);
  assert.deepEqual(exchange.requests,[]);
});

import { reportAudience } from '../server/roster-reports.mjs';
import { applyPeerUpdates } from '../public/roster-live.js';
import { initialPage } from '../public/roster-home.js';

for (const indexed of [false,true]) for (const cancel of [false,true])
  test('calendar delta retires a pending request on every authorised screen · indexed '+indexed+' · cancel '+cancel,t=>{
    const {suite,peer,actor,admin,change,state,sql,id}=pendingProposal(t,indexed,true);
    const prior=state(admin), mine=state(actor), revision=prior.revision;
    const jobs=[...sql.exec('SELECT payload FROM wa_jobs')];
    const url=new URL(JSON.parse(jobs[0].payload).fields.private_approval_url);
    assert.equal(url.searchParams.get('peerRequest'),id);
    assert.equal(url.searchParams.get('date'),date);
    assert.equal(url.hash,'#myReliefDuties');
    const cover={};
    const received=state(peer);
    received.exchange[date].requests.unshift({incoming:true,id:'another',status:'pending'});
    assert.equal(initialPage(url,received,date,cover),'Lesson cover');
    assert.equal(cover.focusRequestId,id);
    assert.equal(initialPage(url,mine,date,{}),'Duties');
    const saved=change(cancel ? {cancel:true} : {date,alias:actor.email,periods:[2]});
    assert.ok(saved[reportAudience].has(peer.email));
    assert.ok(!saved[reportAudience].has(user('other').email));
    assert.equal(saved.peerUpdates[date].exchange.proposals[1].outcome,'changed');
    applyPeerUpdates(mine,saved.peerUpdates);
    assert.deepEqual(mine.exchange,state(actor).exchange);
    const updates=(who,options={})=>suite.run('roster','updates',who,{expectedActor:who.email,
      expectedRole:who.role,revision,...options});
    const recipient=updates(peer);
    assert.deepEqual(recipient.reportRows,[]);
    assert.deepEqual(Object.keys(recipient.peerUpdates[date]),['exchange']);
    assert.doesNotMatch(JSON.stringify(recipient),/Private note|Private reason|teacher@gsps/);
    applyPeerUpdates(received,recipient.peerUpdates);
    assert.equal(received.exchange[date].requests[0].status,'expired');
    assert.equal(initialPage(url,received,date,cover),'Duties');
    assert.equal(cover.unavailableRequest,true);
    assert.equal(cover.focusRequestId,undefined);
    applyPeerUpdates(prior,updates(admin).peerUpdates);
    assert.deepEqual(prior.exchange,state(admin).exchange);
    assert.equal(prior.data.days[date].peerReservations,undefined);
    assert.equal(updates(user('other')).peerUpdates,undefined);
    assert.equal(updates(admin,{brief:true}).peerUpdates,undefined);
    assert.equal(updates(admin,{brief:true,reviewDate:'2099-01-06'}).peerUpdates,undefined);
    assert.equal(updates(peer,{brief:true,reviewDate:date}).peerUpdates,undefined);
    const dated=updates(admin,{brief:true,reviewDate:date}).peerUpdates[date];
    const scope={brief:true,reviewDate:'2099-01-04',reviewUntil:date};
    const ranged=updates(admin,scope).peerUpdates;
    assert.deepEqual(ranged,{[date]:dated});
    const rangeContext={...scope,data:{...scope,days:{[date]:prior.data.days[date]}}};
    assert.equal(applyPeerUpdates(rangeContext,{...ranged,'2099-01-06':dated}),true);
    assert.deepEqual(Object.keys(rangeContext.exchange),[date]);
    assert.deepEqual(dated.reservations,[]);
    assert.deepEqual(Object.keys(dated.exchange),['proposals']);
    assert.deepEqual([...sql.exec('SELECT payload FROM wa_jobs')],jobs);
  });

import {decisionSaver,decisionReference} from '../public/roster-decision.js';
for (const action of ['accept','decline','withdraw']) test('the original '+action+' survives a lost reply with one actor scoped decision check',async t=>{
  const {suite,peer,actor,admin,state,id,sql}=pendingProposal(t,true,true);
  const who=action==='withdraw' ? actor : peer;
  const data={lessonAction:{date,id,action,...(action==='decline' && {reason:'Private reason only'})}};
  const revision=state(who).revision;
  const calls=[];
  const api=(name,body)=>{
    calls.push({name,body});
    return suite.run('roster',name,who,body);
  };
  const recovered=await decisionSaver(api,who)(data,revision,undefined,operationId=>{
    api('save',{expectedActor:who.email,expectedRole:who.role,revision,operationId,data});
    throw Error('Lost reply');
  });
  assert.deepEqual(calls.map(c=>c.name),['save','decision-check','state']);
  assert.equal(recovered.recovered,true);
  assert.equal(recovered.revision,revision+1);
  assert.equal(recovered.exchange[date].requests[0].status,({accept:'accepted',decline:'declined',withdraw:'withdrawn'})[action]);
  const check=calls[1].body;
  const count=[...sql.exec('SELECT payload FROM wa_jobs')];
  assert.doesNotMatch(JSON.stringify(check),/Private reason only/);
  assert.doesNotMatch(JSON.stringify(state(admin).history),new RegExp(check.operationId+'|Roster receipt|Private reason only'));
  assert.equal(state(admin).history[0].action,'save');
  assert.deepEqual(suite.run('roster','decision-check',who,check),{matched:revision+1});
  for (const patch of [{kind:'other'},{revision:revision-1},{target:crypto.randomUUID()},
      {date:'2099-01-06'},{operationId:crypto.randomUUID()}])
    assert.deepEqual(suite.run('roster','decision-check',who,{...check,...patch}),{matched:null});
  assert.throws(()=>suite.run('roster','decision-check',admin,check),{status:403});
  assert.throws(()=>suite.run('roster','decision-check',who,{...check,expectedRole:'admin'}),{status:403});
  assert.deepEqual(suite.run('roster','decision-check',admin,
    {...check,expectedActor:admin.email,expectedRole:admin.role}),{matched:null});
  assert.deepEqual([...sql.exec('SELECT payload FROM wa_jobs')],count);
  assert.equal(readRoster(sql).days[date].assignments.length,action==='accept'?1:0);
});

test('verified acceptance distinguishes a later replacement from the current duty',async t=>{
  const {suite,peer,state,id,sql}=pendingProposal(t);
  const data={lessonAction:{date,id,action:'accept'}},revision=state(peer).revision;
  const api=(name,body)=>suite.run('roster',name,peer,body);
  const recovered=await decisionSaver(api,peer)(data,revision,undefined,operationId=>{
    api('save',{expectedActor:peer.email,expectedRole:peer.role,revision,operationId,data});
    const next=readRoster(sql);
    next.days[date].assignments=[];
    writeRoster(sql,next);
    throw Object.assign(Error('Lost reply'),{status:503});
  });
  assert.match(recovered.warning,/acceptance saved.*replaced/);
  assert.equal(recovered.exchange[date].requests[0].status,'replaced');
});

test('confirmation and release receipts stay separate from reports, date, periods and visible audit',t=>{
  const {suite}=fixture(t), admin=user('admin','admin'), actor=user('teacher');
  const saved=suite.run('roster','report',actor,{expectedActor:actor.email,revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:actor.email,periods:[2,3]}});
  const report=saved.rows.find(r=>r.email===actor.email);
  const command=(action,body)=>suite.run('roster',action,admin,body);
  for(const kind of ['confirmRelief','releaseAbsence']){
    const state=command('state');
    const confirm=kind==='confirmRelief';
    const id=confirm ? report.id : state.data.days[date].absences[0].id;
    const data={[kind]:{id,date,periods:confirm ? [2,3] : [3],confirmed:true,...(confirm&&{staffId:'teacher'})}};
    const base={operationId:crypto.randomUUID(),expectedActor:admin.email,expectedRole:admin.role,revision:state.revision};
    const check={...base,...decisionReference(data)};
    assert.deepEqual(command('decision-check',check),{matched:null});
    const response=command('save',{...base,data});
    assert.deepEqual(command('decision-check',check),{matched:response.revision});
    assert.deepEqual(command('decision-check',{...check,periods:[2]}),{matched:null});
    const updated=command('state');
    assert.equal(updated.history[0].action,confirm?'Confirmed timetable absence '+date+' · P2, P3 · '+id:'save');
    assert.doesNotMatch(JSON.stringify(updated),new RegExp(base.operationId));
    assert.equal(updated.data.days[date].absences.length,1);
    assert.equal(updated.data.absenceCalendar.length,state.data.absenceCalendar.length);
  }
});

test('a recipient reporting their own conflict refreshes the sender without exposing the new report',t=>{
  const {suite,peer,actor,admin,state,sql}=pendingProposal(t,true);
  const revision=state(actor).revision;
  const report={expectedActor:peer.email,expectedRole:peer.role,revision,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:peer.email,periods:[3],otherReason:'Private conflict'}};
  const saved=suite.run('roster','report',peer,report);
  assert.ok(saved[reportAudience].has(actor.email));
  assert.equal(saved.peerUpdates[date].exchange.requests[0].status,'expired');
  const update=who=>suite.run('roster','updates',who,{expectedActor:who.email,revision,expectedRole:who.role});
  assert.doesNotMatch(JSON.stringify(update(actor)),/Private conflict/);
  assert.deepEqual(update(actor).peerUpdates[date].exchange,state(actor).exchange[date]);
  assert.deepEqual(update(admin).peerUpdates[date].reservations,[]);
  assert.deepEqual(suite.run('roster','report',peer,report).peerUpdates,saved.peerUpdates);
  assert.equal([...sql.exec('SELECT count(*) AS n FROM roster_report_receipts')][0].n,2);
});

test('unrelated reports retain the narrow path and a changed contact cannot receive a pending request update',t=>{
  const {suite,actor,peer,state,sql,change}=pendingProposal(t,true);
  const revision=state(actor).revision, stranger=user('stranger');
  const saved=suite.run('roster','report',stranger,{expectedActor:stranger.email,revision,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:stranger.email,periods:[3]}});
  assert.equal(saved.peerUpdates,undefined);
  assert.equal(saved[reportAudience].has(actor.email),false);
  assert.equal(saved[reportAudience].has(peer.email),false);
  const update=who=>suite.run('roster','updates',who,{expectedActor:who.email,revision});
  assert.equal(update(actor).peerUpdates,undefined);
  const replacement=user('replacement');
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='peer'",replacement.email);
  const cancel=change({cancel:true});
  assert.equal(cancel[reportAudience].has(peer.email),false);
  assert.equal(cancel[reportAudience].has(replacement.email),false);
  assert.equal(update(replacement).peerUpdates,undefined);
  assert.equal(update(peer).peerUpdates,undefined);
  assert.equal(update(actor).peerUpdates[date].exchange.requests[0].status,'expired');
});

for(const action of ['requestProposal','instruct','ask'])
  test('lost '+action+' reply verifies exactly one write without copying a lesson key or instructions',async t=>{
    const {suite,state,actor,admin,sql}=proposals(t);
    const {proposals:items,blocks}=state(actor).exchange[date];
    const id=action==='requestProposal' ? items[1].id : blocks.find(b=>b.choices.some(c=>c.id==='peer')).id;
    const data={lessonAction:{date,id,action,...(action==='instruct' ? {text:'Teach with this private page'} :
      action==='ask' ? {recipientId:'peer'} : {})}};
    const revision=state(actor).revision;
    const calls=[];
    const api=(name,body)=>{
      calls.push({name,body});
      return suite.run('roster',name,actor,body);
    };
    const recovered=await decisionSaver(api,actor)(data,revision,undefined,operationId=>{
      api('save',{expectedActor:actor.email,expectedRole:actor.role,revision,operationId,data});
      throw Error('Lost reply');
    });
    assert.equal(recovered.recovered,true);
    assert.equal(recovered.revision,revision+1);
    assert.deepEqual(calls.map(c=>c.name),['save','decision-check','state']);
    const check=calls[1].body;
    assert.doesNotMatch(JSON.stringify(check),/Teach with this private page|Math|2A|recipientId/);
    assert.doesNotMatch(JSON.stringify([...sql.exec("SELECT action FROM suite_history WHERE module='roster'")]),
      /Teach with this private page|Math|2A|recipientId/);
    assert.doesNotMatch(JSON.stringify(state(admin).history),new RegExp(check.operationId));
    assert.equal(readRoster(sql).exchange[action==='instruct'?'notes':'requests'].length,1);
  });

test('private reason corrections do not wake the peer or transfer calendar data',t=>{
  const {peer,actor,state,change}=pendingProposal(t,true);
  const saved=change({date,alias:actor.email,periods:[2,3],otherReason:'Private correction'});
  assert.equal(saved.peerUpdates,undefined);
  assert.equal(saved[reportAudience].has(peer.email),false);
  assert.equal(state(peer).exchange[date].requests[0].status,'pending');
  assert.doesNotMatch(JSON.stringify(state(peer)),/Private correction/);
});

test('a verified decision cannot switch accounts during the final read or replay an opposite decision',async t=>{
  const {peer,state,admin,id,suite}=pendingProposal(t);
  const revision=state(peer).revision;
  const calls=[];
  const api=(name,body)=>{
    calls.push(name);
    return suite.run('roster',name,name==='state'?admin:peer,body);
  };
  const save=decisionSaver(api,peer);
  for (const action of ['accept','decline']) {
    const data={lessonAction:{date,id,action}};
    await assert.rejects(save(data,revision,undefined,operationId=>{
      api('save',{expectedActor:peer.email,expectedRole:peer.role,revision,operationId,data});
      throw Error('Lost reply');
    }),{status:403});
  }
  assert.deepEqual(calls,['save','decision-check','state','decision-check','state']);
  assert.equal(state(peer).exchange[date].requests[0].status,'accepted');
});

import {reporter} from '../public/roster-reports.js';
for (const gap of [false,true]) test('the report writer applies only a consecutive peer patch · gap '+gap,async t=>{
  const {suite,actor,report,state}=pendingProposal(t,true);
  const ctx={...state(actor),status(){}}, revision=ctx.revision;
  const earlier=structuredClone(ctx.exchange);
  if (gap) {
    const other=user('stranger');
    suite.run('roster','report',other,{expectedActor:other.email,revision,requestId:crypto.randomUUID(),
      absenceEntry:{date,alias:other.email,periods:[2]}});
  }
  const submit=reporter(ctx,(action,body)=>suite.run('roster',action,actor,body));
  await submit({id:report.id,cancel:true});
  assert.equal(ctx.revision,gap ? revision : revision+1);
  assert.deepEqual(ctx.exchange,gap ? earlier : state(actor).exchange);
  assert.equal(ctx.data.absenceCalendar.length,0);
});

function reviewedBatch(f) {
  return f.aliases.flatMap((email,i)=>{
    const view=f.review(i);
    return view.lessons.map(l=>{
      const recipient=i===0 && l.period===2 && view.colleagues.find(c=>c.id==='other');
      return {date,email,period:l.period,lessonId:l.id,lessonDetails:lessonDetails(l),
        ...(l.review && {review:l.review}),text:'Instructions for '+i+' P'+l.period,
        ...(recipient && {staffId:recipient.id,...(recipient.review && {colleagueReview:recipient.review})})};
    });
  });
}
function setBatchEmail(sql,id,email) {
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff=?",email,id);
}
function swapSharedClasses(f) {
  const current=f.read();
  const [a,b]=current.days[date].lessons;
  [a.teachers,b.teachers]=[b.teachers,a.teachers];
  f.run('save',user('admin','admin'),{data:{runs:[],published:{},...current}});
}

for (const indexed of [false,true]) {
  for (const change of ['recipient login','absent teacher accounts','shared source classes'])
    test('New batch rejects stale '+change+' across a fresh preview · indexed '+indexed,t=>{
      const f=batchSchool(t,{indexed});
      const prior=reviewedBatch(f);
      assert.equal(prior.length,4);
      assert.equal(prior[0].staffId,'other');
      if (change==='recipient login') setBatchEmail(f.sql,'other',user('replacement').email);
      if (change==='absent teacher accounts') {
        setBatchEmail(f.sql,'teacher',f.aliases[1]);
        setBatchEmail(f.sql,'peer',f.aliases[0]);
      }
      if (change==='shared source classes') swapSharedClasses(f);
      const fresh=reviewedBatch(f);
      assert.deepEqual(fresh.map(l=>l.lessonDetails),prior.map(l=>l.lessonDetails));
      const before=f.read().absenceCalendar;
      assert.throws(()=>f.save(prior),{status:409});
      assert.deepEqual(f.read().absenceCalendar,before);
      assert.equal(f.sql.exec("SELECT count(*) AS count FROM suite_history WHERE action='Report absence'")[0].count,0);
      if (change==='recipient login') {
        assert.equal(fresh[0].review,prior[0].review);
        assert.notEqual(fresh[0].colleagueReview,prior[0].colleagueReview);
      } else assert.notEqual(fresh[0].review,prior[0].review);
      f.save(fresh);
      const saved=f.read().absenceCalendar.filter(r=>r.date===date);
      assert.equal(saved.length,2);
      assert.ok(saved.every(r=>r.plan.length===2));
      assert.doesNotMatch(JSON.stringify(saved.map(r=>r.plan)),/"review"|"colleagueReview"|@gsps/);
    });

  test('Successful pre-reference batch receipt replays after a directory change · indexed '+indexed,t=>{
    const f=batchSchool(t,{indexed});
    const admin=user('admin','admin'), requestId=crypto.randomUUID();
    const entry={alias:f.aliases[0],aliases:f.aliases,date,periods:[2,3],plan:reviewedBatch(f)};
    const post=absenceEntry=>f.run('report',admin,{revision:0,requestId,absenceEntry});
    const saved=post(entry);
    const original=f.read().absenceCalendar;
    // Model an older, already committed wire request. Its stored result stays
    // verified. Never allow a replay to rebind the selected colleague.
    const legacy={...entry,plan:entry.plan.map(({review,colleagueReview,...item})=>item)};
    const payload=JSON.stringify([0,legacy,null]);
    f.sql.exec("UPDATE roster_report_receipts SET payload=json_set(payload,'$.payload',?) WHERE actor=? AND request=?",
      payload,admin.email,requestId);
    const links=()=>f.sql.exec('SELECT report,period,revision,detail FROM roster_arrangement_links ORDER BY report,period').toArray();
    const initial=links();
    assert.equal(initial.length,4);
    setBatchEmail(f.sql,'other',user('replacement').email);
    const replay=post(legacy);
    assert.equal(replay.applied,saved.applied);
    assert.deepEqual(f.read().absenceCalendar,original);
    assert.deepEqual(links(),initial);
    assert.equal(f.sql.exec("SELECT count(*) AS count FROM suite_history WHERE action='Report absence'")[0].count,1);
    assert.throws(()=>post({...legacy,alias:'someone_else'}),{status:409});
  });
}

test('A teacher specific note cannot follow an address to another teacher without a fresh review',t=>{
  const f=batchSchool(t);
  const email=f.aliases[0];
  const note={date,email,text:'Instructions for this teacher',reviewedStaff:f.review(0).staffId};
  const post=()=>f.post({date,alias:email,aliases:f.aliases,periods:[2,3],generalNotes:[note]});
  setBatchEmail(f.sql,'teacher',f.aliases[1]);
  setBatchEmail(f.sql,'peer',email);
  assert.throws(post,{status:409});
  assert.deepEqual(f.read().absenceCalendar,[]);
  note.reviewedStaff=f.review(0).staffId;
  const saved=post().rows.find(r=>r.email===email);
  assert.equal(saved.generalNote,note.text);
  assert.equal(Object.hasOwn(saved,'reviewedStaff'),false);
});

test('A new plan without lesson evidence or the selected account evidence needs review',t=>{
  const f=batchSchool(t);
  for (const field of ['review','colleagueReview']) {
    const plan=reviewedBatch(f);
    delete plan[0][field];
    assert.throws(()=>f.save(plan),{status:409});
    assert.deepEqual(f.read().absenceCalendar,[]);
  }
});
for (const slot of ['05:45','06:00','06:15','06:29']) test('scheduled fill and late acceptance compete only after release · '+slot,t=>{
  const {sql,act,id,peer,state}=pendingProposal(t,true);
  const now=Date.parse(date+'T'+slot+':00+08:00');
  t.mock.method(Date,'now',()=>now);
  runScheduledDraft(sql,now);
  const current=()=>readRoster(sql).days[date];
  const covers=()=>current().assignments.filter(a=>a.demandId==='one_3:teacher');
  if (slot<'06:00') {
    assert.deepEqual(covers(),[]);
    assert.equal(state(peer).exchange[date].requests[0].status,'pending');
    act(peer,'accept',id);
    assert.equal(covers()[0].origin,'peer');
    for (const later of ['06:00','06:15','06:29']) {
      runScheduledDraft(sql,Date.parse(date+'T'+later+':00+08:00'));
      assert.deepEqual(covers().map(a=>a.origin),['peer']);
    }
  } else {
    assert.equal(current().peerReservations,undefined);
    assert.deepEqual(covers().map(a=>a.origin),['automatic']);
    assert.equal(readRoster(sql).exchange.requests.find(r=>r.id===id).status,'expired');
    assert.equal(state(peer).exchange[date].requests[0].status,'expired');
    assert.throws(()=>act(peer,'accept',id),/expired/);
    assert.equal(runScheduledDraft(sql,now),false);
    assert.deepEqual(covers().map(a=>a.origin),['automatic']);
  }
});
import {validate as validateRoster} from '../server/suite-roster.mjs';
test('A full day edit must respect a pending lesson and the reserved colleague',t=>{
  const {admin,state}=pendingProposal(t);
  const previous={published:{},runs:[],...state(admin).data};
  const change=edit=>{
    const next=structuredClone(previous);
    edit(next.days[date]);
    validateRoster(next,previous,admin,defaultPeriodStarts);
  };
  const id='one_3:teacher';
  assert.throws(()=>change(day=>{
    day.manualNoCover=[id];
    day.noCoverReasons={[id]:'Covered in class'};
  }),/pending colleague request/);
  assert.throws(()=>change(day=>{
    day.assignments.push({demandId:id,staffId:'other',origin:'smc'});
  }),/pending colleague request/);
  assert.throws(()=>change(day=>{
    day.absences.push({id:'absence3',staff:'other',periods:'3'});
    day.assignments.push({demandId:'three_3:other',staffId:'peer',origin:'smc'});
  }),/pending colleague request/);
});
for (const indexed of [true,false]) test('Reopening a period does not revive a displaced proposal · indexed '+indexed,t=>{
  const {suite,peer,state,act,id,sql,admin}=pendingProposal(t,indexed);
  const now=Date.parse(date+'T06:05:00+08:00');
  t.mock.method(Date,'now',()=>now);
  const edit=action=>suite.run('roster','save',admin,{
    expectedActor:admin.email,expectedRole:admin.role,revision:state(admin).revision,
    data:{manualCell:{date,id:crypto.randomUUID(),demandId:'one_3:teacher',action,staffId:null}},
  });
  edit('skip');
  assert.equal(readRoster(sql).exchange.requests.find(r=>r.id===id).status,'expired');
  edit('resume');
  assert.equal(state(peer).exchange[date].requests.find(r=>r.id===id).status,'expired');
  assert.throws(()=>act(peer,'accept',id),/expired/);
});
