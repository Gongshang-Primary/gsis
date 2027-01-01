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
  assert.deepEqual(view,{name:'teacher',staffId:'teacher',lessons:[2,3].map(period=>({period,id:'one',subject:'Math',className:'2A',venue:'Hall'})),
    colleagues:[{id:'peer',name:'peer',lessons:[2,5].map(period=>({id:'two',period,subject:'Art',className:'3B',venue:''})),available:[3],combine:[2]}]});
  assert.doesNotThrow(()=>checkPlan(view,[{lessonId:'one',period:2,staffId:'peer',combine:true},
    {lessonId:'one',period:3,staffId:'peer'}]));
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
    absenceEntry:{date,alias:actor.email,periods:[3],plan:[item]}});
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
    requestId:crypto.randomUUID(),absenceEntry:{date,alias:aliases[0],aliases,periods:[3],plan:[item]}});
  assert.equal(result.rows.find(r=>r.email===aliases[0]).plan[0].text,item.text);
  assert.deepEqual(result.rows.find(r=>r.email===aliases[0]).plan[0].lessonDetails,['Math','2A','Hall','']);
  assert.equal(result.rows.find(r=>r.email===aliases[1]).plan,undefined);
});

test('teacher and date notes replace only their matching general note and reject unselected targets',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const send=generalNotes=>suite.run('roster','report',admin,{expectedActor:admin.email,revision:0,
    requestId:crypto.randomUUID(),absenceEntry:{date,alias:aliases[0],aliases,periods:[3],generalNote:'Common',generalNotes}});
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
    const saved=save(i*2,{...entry,plan:[{date,email:teacher.email,lessonId:'one',period,staffId:'peer',text:'Lesson only'}]});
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
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan,generalNote:'Private note',otherReason:'Private reason'}});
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
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan,generalNote:'Private note',otherReason:'Private reason'}});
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

test('confirmation preserves combination and free proposals for specific decisions without sending or assigning',t=>{
  const {confirmed,actor,state,act,report,sql}=proposals(t);
  assert.deepEqual(report.plan[0].combineDetails,['two','Art','3B','','']);
  const {proposals:review,requests}=confirmed.exchange[date];
  assert.equal(requests.length,0);
  assert.deepEqual(review.map(p=>[p.period,p.outcome]),[[2,'review'],[3,'ready']]);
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
    absenceEntry:{date,alias:actor.email,periods:[2,3],plan}});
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
    const claim=[{staffId:'peer',periods:[3],status:'pending'}];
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
  assert.deepEqual(readRoster(sql).days[date].peerReservations,
    cancel ? undefined : [{staffId:'peer',periods:[3],status:'pending'}]);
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
