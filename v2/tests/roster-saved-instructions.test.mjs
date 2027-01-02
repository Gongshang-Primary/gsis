import {reviewItems} from './reviewed-plan.mjs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const date='2099-01-05';
const person=(id,role='user')=>({email:id+'@gsps.edu.sg',role});
const teacher=person('teacher'), admin=person('admin','admin'), duty=person('duty'), peer=person('peer');
const lessons=[2,3].map(period=>({period,lessonId:'math',lessonDetails:['Math','2A','Hall',''],text:'Teach chapter '+period}));
const changed={staffId:'teacher',generalNote:'Private for duty',lessons,withdraw:[]};

function fixture(t,withPlan=true,indexed=false,create=()=>({})) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT);CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['teacher','peer','other'].map(id=>({id,name:id,group:'EO',quota:'5',available:'0-16'}));
  for(const p of day.staff) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
    JSON.stringify({directoryName:p.name,email:person(p.id).email}));
  day.lessons=[{id:'math',teachers:['teacher'],periods:'2-3',subject:'Math',className:'2A',venue:'Hall'},
    {id:'art',teachers:['peer'],periods:'2',subject:'Art',className:'3B'}];
  const absenceCalendar=indexed?Array.from({length:512},(_,i)=>({id:'old'+i,date:'2025-05-01',email:person('other').email,periods:[1]})):[];
  writeRoster(sql,{days:{[date]:day},onDuty:{[date]:[duty.email]},absenceCalendar});
  const call=(user,action,body)=>suite.run('roster',action,user,body && {expectedActor:user.email,expectedRole:user.role,...body});
  const plan=withPlan ? lessons.map(item=>({...item,date,email:teacher.email,staffId:'peer',combine:item.period===2,text:'Old '+item.period})) : [];
  reviewItems(sql,teacher,plan);
  const initial=call(teacher,'report',{revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{date,alias:teacher.email,periods:[2,3],plan,otherReason:'Private reason',generalNote:'Old note',...create(plan)}});
  const [row]=initial.rows;
  const edit=(instructions=changed,extra={})=>({requestId:crypto.randomUUID(),revision:1,before:row,
    absenceEntry:{id:row.id,instructions},...extra});
  const confirm=(revision=1)=>call(admin,'save',{revision,data:{confirmRelief:{confirmed:true,date,id:row.id,staffId:'teacher',periods:[2,3]}}});
  const mutate=fn=>{const data=readRoster(sql);fn(data.days[date],data);writeRoster(sql,data);};
  return {call,row,edit,confirm,mutate,sql};
}

for(const indexed of [false,true]) test('preconfirmation edits retain reviewed proposals, support exact receipts and limit forwarded text · indexed '+indexed,t=>{
  const {call,row,edit,confirm,sql}=fixture(t,true,indexed);
  const request=edit();
  const result=call(teacher,'report',request);
  const [saved]=result.rows;
  assert.deepEqual(saved,{...row,editedBy:teacher.email,editedAt:saved.editedAt,generalNote:changed.generalNote,plan:row.plan.map((p,i)=>({...p,text:lessons[i].text}))});
  assert.equal(call(teacher,'report',request).applied,result.applied);
  assert.throws(()=>call(teacher,'report',{...request,absenceEntry:{id:row.id,instructions:{...changed,generalNote:'different'}}}),{status:409});
  assert.equal(call(teacher,'report-receipts',{pending:request.requestId}).matched,result.applied);
  assert.equal(readRoster(sql).days[date].absences.length,0);
  assert.equal(call(peer,'state').data.absenceCalendar,undefined);
  const confirmed=confirm(result.revision);
  const exchange=readRoster(sql).exchange;
  assert.deepEqual(exchange.notes.map(n=>n.text),lessons.map(i=>i.text));
  assert.equal(exchange.requests.length,0);
  assert.deepEqual(confirmed.exchange[date].proposals.map(p=>p.outcome),['review','ready']);
  assert.doesNotMatch(JSON.stringify(exchange),/Private for duty|Private reason|Old note/);
  assert.equal(call(teacher,'report',request).applied,result.applied);
  assert.throws(()=>call(teacher,'report',edit(changed,{revision:confirmed.revision,before:saved})),/Lesson cover/);
});

test('the duty officer can clear private and teaching notes independently and withdraw just one proposal',t=>{
  const {call,row,edit}=fixture(t);
  const command=edit({...changed,generalNote:'   ',lessons:lessons.map(l=>({...l,text:' '})),withdraw:[2]});
  const [saved]=call(duty,'report',command).rows;
  const {text,...retained}=row.plan[1];
  assert.deepEqual(saved.plan,[retained]);
  assert.equal(saved.generalNote,undefined);
  assert.equal(saved.otherReason,row.otherReason);
  assert.equal(saved.by,row.by);
});

test('a report without a plan can add a note, then remove it without changing periods or identity',t=>{
  const {call,row,edit}=fixture(t,false);
  const [updated]=call(teacher,'report',edit()).rows;
  assert.deepEqual(updated.plan,lessons);
  const [cleared]=call(teacher,'report',edit({...changed,generalNote:'',lessons:lessons.map(l=>({...l,text:''}))},
    {revision:2,before:updated})).rows;
  const {generalNote,...original}=row;
  assert.deepEqual(cleared,{...original,editedBy:teacher.email,editedAt:cleared.editedAt});
});

test('reject unauthorized, stale, mixed and forged instruction writes without changing the saved report',t=>{
  const {call,row,edit,sql,mutate}=fixture(t);
  assert.throws(()=>call(peer,'report',edit()));
  assert.throws(()=>call(teacher,'report',edit(changed,{before:{...row,generalNote:'wrong'}})),{status:409});
  assert.throws(()=>call(teacher,'report',edit(changed,{revision:0})),{status:409});
  for(const patch of [{periods:[2]},{alias:peer.email},{cancel:true},{otherReason:'new'},{plan:[]}])
    assert.throws(()=>call(teacher,'report',edit(changed,{absenceEntry:{id:row.id,instructions:changed,...patch}})));
  for(const patch of [{staffId:'peer'},{generalNote:'x'.repeat(8001)},{withdraw:[2,2]},{withdraw:[9]},
    {lessons:[lessons[0]]},{lessons:[lessons[0],lessons[0]]},{lessons:lessons.map(l=>({...l,text:'x'.repeat(8001)}))},
    {lessons:lessons.map(l=>({...l,staffId:'other'}))},{lessons:lessons.map(l=>({...l,lessonDetails:undefined}))}])
    assert.throws(()=>call(teacher,'report',edit({...changed,...patch})));
  mutate((day,data)=>{data.onDuty[date]=[];});
  assert.throws(()=>call(duty,'report',edit()));
  assert.deepEqual(readRoster(sql).absenceCalendar,[row]);
});

test('a changed colleague class must be reviewed and explicitly withdrawn, and former lessons cannot receive old instructions',t=>{
  const {call,row,mutate,edit}=fixture(t);
  mutate(day=>{day.lessons[1].className='4C';});
  assert.throws(()=>call(teacher,'report',edit()),{status:409});
  const [saved]=call(teacher,'report',edit({...changed,withdraw:[2]})).rows;
  assert.deepEqual(saved.plan[0],lessons[0]);
  assert.equal(saved.plan[1].staffId,row.plan[1].staffId);
  mutate(day=>{day.lessons[0].venue='Library';});
  assert.throws(()=>call(teacher,'report',edit(changed,{revision:2,before:saved})),{status:409});
});

for (const locked of [2,3]) for (const lock of ['confirmed','started'])
  test(lock+' P'+locked+' keeps its text and proposal while another lesson is corrected',t=>{
    const {call,mutate,edit,row,sql}=fixture(t);
    mutate(day=>{
      if (lock==='confirmed') day.absences.push({id:'part',staff:'teacher',periods:String(locked)});
      else day.started=String(locked);
    });
    const view=call(teacher,'arrangements',{date,email:row.email,periods:row.periods,reportId:row.id});
    const open=lessons.filter(l=>l.period!==locked);
    const command={...changed,lessons:open};
    assert.deepEqual(view.locked,[locked]);
    assert.deepEqual(view.lessons.map(l=>l.period),open.map(l=>l.period));
    assert.throws(()=>call(teacher,'report',edit()),{status:409});
    assert.throws(()=>call(teacher,'report',edit({...command,withdraw:[locked]})),{status:409});
    assert.throws(()=>call(teacher,'report',edit({...command,lessons:lessons.filter(l=>l.period===locked)})),{status:409});
    const [saved]=call(teacher,'report',edit(command)).rows;
    assert.deepEqual(saved.plan,row.plan.map((item,i)=>item.period===locked ? item : {...item,text:lessons[i].text}));
    const changes=sql.exec('SELECT period FROM roster_instruction_versions WHERE revision=2');
    assert.deepEqual(changes.map(r=>r.period),[open[0].period]);
  });

test('a new publication or a second confirmation closes the remaining editor',t=>{
  const {call,mutate,edit,row}=fixture(t);
  mutate(day=>day.absences.push({id:'part',staff:'teacher',periods:'2'}));
  const command=edit({...changed,lessons:[lessons[1]]});
  assert.deepEqual(call(teacher,'arrangements',{date,email:row.email,periods:row.periods,reportId:row.id}).locked,[2]);
  mutate((day,data)=>{data.visibility={[date]:true};});
  assert.throws(()=>call(teacher,'report',command),/Lesson cover/);
  mutate((day,data)=>{delete data.visibility;day.absences.push({id:'rest',staff:'teacher',periods:'3'});});
  assert.throws(()=>call(teacher,'report',command),/Lesson cover/);
});

test('a reused lesson ID needs explicit retirement and a new review before it gets any instructions',t=>{
  const {call,row,edit,mutate,sql}=fixture(t);
  mutate(day=>{day.lessons[0].className='3D';});
  assert.throws(()=>call(teacher,'report',edit({...changed,withdraw:[2,3]})),{status:409});
  const current=lessons.map(l=>({...l,lessonDetails:['Math','3D','Hall',''],text:''}));
  assert.throws(()=>call(teacher,'report',edit({...changed,lessons:current})),{status:409});
  assert.deepEqual(readRoster(sql).absenceCalendar,[row]);
  const result=call(teacher,'report',edit({...changed,withdraw:[2,3],lessons:current}));
  assert.equal(result.rows[0].plan,undefined);
  assert.equal(result.rows[0].generalNote,changed.generalNote);
});

import { display } from '../public/suite-roster-policy.js';
import { exchangeEvents } from '../server/roster-exchange.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

test('private instruction versions distinguish writer, absent teacher and confirmer for each lesson',t=>{
  const {call,sql,row,edit,confirm}=fixture(t,true,true);
  const changes={...changed,lessons:[lessons[0],{...lessons[1],text:row.plan[1].text}]};
  const request=edit(changes);
  const [saved]=call(duty,'report',request).rows;
  assert.equal(call(duty,'report',request).applied,2);
  assert.equal(saved.by,teacher.email);
  assert.doesNotMatch(JSON.stringify(saved.plan),/@gsps|editor|Revision/);
  const result=confirm(2);
  const records=sql.exec('SELECT period,revision,editor,action FROM roster_instruction_versions WHERE report=? ORDER BY revision,period',row.id);
  assert.deepEqual(records.map(r=>[r.period,r.revision,r.editor,r.action]),
    [[2,1,teacher.email,'added'],[3,1,teacher.email,'added'],[2,2,duty.email,'revised']]);
  const data=readRoster(sql);
  const notes=data.exchange.notes;
  assert.deepEqual(notes.map(n=>[n.from,n.fromName,n.source]),[2,3].map(period=>['teacher','teacher',
    {reportId:row.id,period,instructionRevision:period===2?2:1,confirmationRevision:result.revision}]));
  assert.doesNotMatch(JSON.stringify(notes),/@gsps|Private for duty/);
  assert.equal(sql.exec("SELECT actor FROM suite_history WHERE module='roster' AND revision=?",notes[0].source.confirmationRevision)[0].actor,admin.email);
  const day=data.days[date];
  day.assignments=[{demandId:notes[0].rows[0],staffId:'other',origin:'manual'}];
  const rows=display(day);
  const published={...data,published:{[date]:rows},visibility:{[date]:true},
    archive:[{id:crypto.randomUUID(),date,at:new Date().toISOString(),rows}]};
  writeRoster(sql,published);
  const recipient=call(person('other'),'state');
  assert.equal(recipient.waDuties[date].periods[0].instruction,'teacher · Teach chapter 2');
  const events=exchangeEvents(published,data,defaultPeriodStarts,Date.now());
  assert.equal(events[0].instruction,'Teach chapter 2');
  assert.doesNotMatch(JSON.stringify([recipient.data.published,recipient.waDuties,events]),
    /@gsps|Private for duty|instructionRevision|confirmationRevision|reportId/);
});

test('clearing and restoring the same words appends versions without changing authors of untouched lessons',t=>{
  const {call,sql,row,edit,confirm}=fixture(t);
  const [cleared]=call(duty,'report',edit({...changed,lessons:lessons.map(l=>({...l,text:''}))})).rows;
  const [restored]=call(teacher,'report',edit(changed,{revision:2,before:cleared})).rows;
  call(duty,'report',edit({...changed,generalNote:'Private only'},{revision:3,before:restored}));
  confirm(4);
  const versions=sql.exec('SELECT revision,editor,action FROM roster_instruction_versions WHERE report=? AND period=2 ORDER BY revision',row.id);
  assert.deepEqual(versions.map(r=>[r.revision,r.editor,r.action]),
    [[1,teacher.email,'added'],[2,duty.email,'cleared'],[3,teacher.email,'added']]);
  assert.deepEqual(readRoster(sql).exchange.notes.map(n=>n.source.instructionRevision),[3,3]);
});

test('legacy reports without author evidence remain usable and receive no guessed editor',t=>{
  const {sql,confirm}=fixture(t);
  sql.exec('DROP TABLE roster_instruction_versions');
  confirm();
  const notes=readRoster(sql).exchange.notes;
  assert.equal(notes.length,2);
  assert.ok(notes.every(note=>note.from==='teacher' && !Object.hasOwn(note,'source')));
});

for (const indexed of [true,false]) test('private general note can change without eligible lessons and supports exact retries · indexed '+indexed,t=>{
  const {call,row,sql,mutate}=fixture(t,false,indexed);
  mutate((day,data)=>{delete data.days[date];});
  const request={revision:1,requestId:crypto.randomUUID(),before:row,absenceEntry:{id:row.id,generalNote:'  New note  '}};
  const result=call(teacher,'report',request);
  const saved=result.rows.find(r=>r.id===row.id);
  assert.deepEqual(saved,{...row,editedBy:teacher.email,editedAt:saved.editedAt,generalNote:'New note'});
  assert.deepEqual(call(teacher,'report',request).rows,result.rows);
  assert.equal(call(teacher,'report-receipts',{pending:request.requestId}).matched,result.applied);
  assert.throws(()=>call(teacher,'report',{...request,absenceEntry:{id:row.id,generalNote:'Replaced'}}),{status:409});
  const clear={revision:2,requestId:crypto.randomUUID(),before:saved,absenceEntry:{id:row.id,generalNote:'   '}};
  assert.throws(()=>call(peer,'report',clear));
  assert.throws(()=>call(duty,'report',{...clear,before:row}),{status:409});
  assert.throws(()=>call(duty,'report',{...clear,revision:1}),{status:409});
  const cleared=call(duty,'report',clear).rows.find(r=>r.id===row.id);
  const {generalNote,...without}=row;
  assert.deepEqual(cleared,{...without,editedBy:duty.email,editedAt:cleared.editedAt});
  assert.equal(readRoster(sql).days[date],undefined);
  assert.throws(()=>call(teacher,'report',request),{status:409});
});

test('free periods, No relief and older clock reports permit only a private general note update',t=>{
  const {call,mutate,row}=fixture(t,false);
  for (const [i,values] of [{periods:[5]}, {periods:[2,3],reliefRequired:false},{start:'08:00',end:'09:00'}].entries()) {
    const {periods,...rest}=row;
    const before={...rest,...values};
    mutate((day,data)=>{data.absenceCalendar=[before];});
    const request={requestId:crypto.randomUUID(),revision:i+1,before,absenceEntry:{id:row.id,generalNote:'Saved note'}};
    const saved=call(admin,'report',request).rows.find(r=>r.id===row.id);
    assert.deepEqual(saved,{...before,editedBy:admin.email,editedAt:saved.editedAt,generalNote:'Saved note'});
  }
});

test('general note updates never change teaching text, existing proposals or publication',t=>{
  const {call,sql,row,confirm}=fixture(t);
  const request=(revision,patch={})=>({revision,requestId:crypto.randomUUID(),before:row,
    absenceEntry:{id:row.id,generalNote:'Private',...patch}});
  for (const patch of [{generalNote:null},{generalNote:'x'.repeat(8001)},{cancel:true},{aliases:[]},
    {plan:[]},{periods:[2]},{instructions:changed},{reliefRequired:false},{otherReason:'new'}])
    assert.throws(()=>call(teacher,'report',request(1,patch)));
  const confirmed=confirm();
  const prior=readRoster(sql);
  const [saved]=call(teacher,'report',request(confirmed.revision)).rows;
  assert.deepEqual(saved,{...row,editedBy:teacher.email,editedAt:saved.editedAt,generalNote:'Private'});
  const final=readRoster(sql);
  assert.deepEqual(final.exchange,prior.exchange);
  assert.deepEqual(final.days,prior.days);
  assert.deepEqual(final.published,prior.published);
  assert.doesNotMatch(JSON.stringify(call(peer,'state')),/Old note|Private/);
});

test('A confirmed note without a colleague proposal stays private to the reported teacher',t=>{
  const {call,edit,confirm,sql}=fixture(t,false);
  const result=call(teacher,'report',edit());
  const confirmed=confirm(result.revision);
  const first=call(teacher,'state').exchange[date].blocks[0];
  assert.equal(first.instruction,lessons[0].text);
  const changed=person('replacement');
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='teacher'",changed.email);
  assert.doesNotMatch(JSON.stringify(call(changed,'state').exchange),/Teach chapter/);
  assert.throws(()=>call(changed,'save',{revision:confirmed.revision,
    data:{lessonAction:{date,id:first.id,action:'instruct',text:'Changed'}}}),/Refresh/);
  assert.deepEqual(readRoster(sql).exchange.notes.map(n=>n.text),lessons.map(l=>l.text));
});

for (const missing of [false,true]) test('unverified staff links require withdrawal before new teaching text · missing '+missing,t=>{
  const {call,row,edit,sql}=fixture(t);
  if (missing) sql.exec('DELETE FROM roster_arrangement_links WHERE report=?',row.id);
  else sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','another@gsps.edu.sg') WHERE staff='peer'");
  const view=call(teacher,'arrangements',{date,email:row.email,periods:row.periods,reportId:row.id});
  assert.deepEqual(view.unverified,[2,3]);
  assert.doesNotMatch(JSON.stringify(view),/@gsps|another|owner|recipientEmail/);
  assert.throws(()=>call(teacher,'report',edit()),{status:409});
  const [saved]=call(teacher,'report',edit({...changed,withdraw:[2,3]})).rows;
  assert.deepEqual(saved.plan,lessons);
});

const longText='教'.repeat(7996)+'\n"📚';
const longNote='Private '.padEnd(8000,'書');
for (const indexed of [false,true]) test('8000 character lesson and duty notes retain exact private receipts and attribution · indexed '+indexed,t=>{
  const {call,sql,row,edit,confirm}=fixture(t,true,indexed,plan=>({
    plan:plan.map(item=>({...item,text:longText})),generalNote:longNote,
  }));
  assert.equal(longText.length,8000);
  assert.equal(row.generalNote,longNote);
  assert.deepEqual(row.plan.map(i=>i.text),[longText,longText]);
  const text='課'.repeat(7999);
  const request=edit({...changed,generalNote:longNote,lessons:lessons.map(item=>({...item,text}))});
  const result=call(duty,'report',request);
  assert.equal(call(duty,'report',request).applied,result.applied);
  assert.deepEqual(result.rows[0].plan.map(i=>i.text),[text,text]);
  assert.deepEqual(sql.exec('SELECT editor, action FROM roster_instruction_versions ORDER BY revision,period')
    .map(r=>[r.editor,r.action]),[[teacher.email,'added'],[teacher.email,'added'],[duty.email,'revised'],[duty.email,'revised']]);
  confirm(result.revision);
  const exchange=readRoster(sql).exchange;
  assert.deepEqual(exchange.notes.map(n=>n.text),[text,text]);
  assert.doesNotMatch(JSON.stringify(exchange),/Private|書|教/);
  assert.doesNotMatch(JSON.stringify(exchange.notes),/@gsps/);
  assert.doesNotMatch(JSON.stringify(call(peer,'state')),/Private|書|教|課/);
});

test('explicit omission keeps proposals but no lesson or duty text, including after a retry',t=>{
  const {call,row,edit,confirm,sql}=fixture(t);
  const blank={...changed,instructionsNA:true,generalNote:'',lessons:lessons.map(l=>({...l,text:''}))};
  for (const patch of [{generalNote:' '},{lessons},{instructionsNA:'yes'},{instructionsNA:1}])
    assert.throws(()=>call(teacher,'report',edit({...blank,...patch})));
  const command=edit(blank);
  const result=call(teacher,'report',command);
  assert.equal(call(teacher,'report',command).applied,result.applied);
  const saved=result.rows[0];
  assert.equal(saved.instructionsNA,true);
  assert.equal(saved.generalNote,undefined);
  assert.deepEqual(saved.plan,row.plan.map(({text,...proposal})=>proposal));
  assert.deepEqual(sql.exec('SELECT action FROM roster_instruction_versions WHERE revision=2').map(r=>r.action),['cleared','cleared']);
  confirm(result.revision);
  const exchange=readRoster(sql).exchange;
  assert.equal(exchange.proposals.length,2);
  assert.equal(exchange.notes?.length||0,0);
  assert.doesNotMatch(JSON.stringify(exchange),/instructionsNA|Old note|Old 2/);
});

test('a locked saved instruction cannot be suppressed through the omission control',t=>{
  const {call,row,edit,mutate,sql}=fixture(t);
  mutate(day=>{day.started='2';});
  assert.throws(()=>call(teacher,'report',edit({...changed,instructionsNA:true,generalNote:'',
    lessons:[{...lessons[1],text:''}]})));
  assert.deepEqual(readRoster(sql).absenceCalendar,[row]);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
});

test('a new omission carries only reviewed proposals and can be replaced through reviewed edits',t=>{
  const {call,row,edit,sql}=fixture(t,true,false,plan=>({instructionsNA:true,generalNote:undefined,
    plan:plan.map(({text,...i})=>i)}));
  assert.equal(row.instructionsNA,true);
  assert.ok(row.plan.every(i=>!Object.hasOwn(i,'text')));
  assert.doesNotMatch(sql.exec('SELECT payload FROM roster_report_receipts')[0].payload,/Old note|Old [23]/);
  const [next]=call(teacher,'report',edit({...changed,instructionsNA:false})).rows;
  assert.notEqual(next.instructionsNA,true);
  assert.equal(next.generalNote,changed.generalNote);
  assert.equal(next.plan[0].text,lessons[0].text);
});

test('a new 8001 character teaching field fails before receipt, even in the last period',t=>{
  const {call,row,sql}=fixture(t,false);
  const request={requestId:crypto.randomUUID(),revision:1,before:row,absenceEntry:{id:row.id,cancel:true}};
  call(teacher,'report',request);
  const another={requestId:crypto.randomUUID(),revision:2,absenceEntry:{date,alias:teacher.email,periods:[2,3],
    plan:lessons.map(item=>({...item,date,email:teacher.email,text:item.period===2 ? longText : longText+'!'}))}};
  assert.throws(()=>call(teacher,'report',another),/lesson instructions/);
  assert.equal(call(teacher,'state').revision,2);
  assert.equal(call(teacher,'report-receipts',{pending:another.requestId}).matched,null);
  assert.deepEqual(readRoster(sql).absenceCalendar,[]);
  another.absenceEntry.plan[1].text=longText;
  reviewItems(sql,teacher,another.absenceEntry.plan);
  const saved=call(teacher,'report',another);
  assert.equal(saved.applied,3);
  assert.deepEqual(saved.rows[0].plan.map(l=>l.text),[longText,longText]);
});

test('a large receipt cannot strand one report that will exceed the later single cancellation cap',t=>{
  const {call,row,mutate,sql}=fixture(t,false);
  call(teacher,'report',{requestId:crypto.randomUUID(),revision:1,before:row,absenceEntry:{id:row.id,cancel:true}});
  mutate(day=>Object.assign(day.lessons[0],{periods:'1-12',subject:'Math'.padEnd(100,'M')}));
  const periods=Array.from({length:12},(_,i)=>i+1);
  const plan=periods.map(period=>({date,email:teacher.email,period,lessonId:'math',text:''}));
  reviewItems(sql,teacher,plan);
  const absenceEntry={date,alias:teacher.email,periods,plan};
  const request={requestId:crypto.randomUUID(),revision:2,absenceEntry};
  // An older client has no lessonDetails. The service adds the original
  // teaching fields, so the row is larger than the incoming report.
  const length=()=>JSON.stringify([2,absenceEntry,null]).length;
  const text='\u0001'.repeat(Math.floor((524288-length())/(6*periods.length)));
  for(const item of plan) item.text=text;
  assert.ok(length()<=524288);
  assert.throws(()=>call(teacher,'report',request),{status:413});
  assert.equal(call(teacher,'state').revision,2);
  assert.deepEqual(readRoster(sql).absenceCalendar,[]);
  for(const item of plan) item.text=text.slice(0,-100);
  const [before]=call(teacher,'report',request).rows;
  const remove={requestId:crypto.randomUUID(),revision:3,before,absenceEntry:{id:before.id,cancel:true}};
  assert.deepEqual(call(teacher,'report',remove).rows,[]);
  assert.equal(call(teacher,'report',remove).applied,4);
});

// A proposal edit is a separate reviewed command. The browser supplies only
// the changed periods. Text, report shape and historical actors stay private.
const proposalPreview=(f,user=teacher,row=f.row)=>f.call(user,'arrangements',{
  reportId:row.id,date:row.date,email:row.email,periods:row.periods,editProposals:true,
});
const proposalChange=(period,proposal={staffId:'other'})=>({
  period,lessonId:'math',lessonDetails:['Math','2A','Hall',''],...proposal,
});
const proposalRequest=(before,view,changes,revision=1)=>({
  before,revision,requestId:crypto.randomUUID(),absenceEntry:{id:before.id,proposals:{review:view.review,changes}},
});
const combinePeer=()=>proposalChange(2,{staffId:'peer',combine:true,combineDetails:['art','Art','3B','','']});
const manager=person('manager','power');

for (const actor of [teacher,duty,manager,admin]) test('replace a saved proposal as '+actor.email+' with exact replay and no other effects',t=>{
  const f=fixture(t,true,actor!==teacher);
  const {call,row,sql}=f;
  sql.exec("INSERT INTO module_members VALUES ('roster',?,'power')",manager.email);
  const review=proposalPreview(f,actor);
  assert.match(review.review,/^[a-f0-9-]{36}$/);
  assert.doesNotMatch(JSON.stringify(review),/@gsps|Old [23]|Private|Old note/);
  const previous=readRoster(sql);
  const request=proposalRequest(row,review,[proposalChange(2),proposalChange(3,{remove:true})]);
  const saved=call(actor,'report',request);
  const next=saved.rows.find(r=>r.id===row.id);
  assert.deepEqual(next.plan,[
    {period:2,lessonId:'math',lessonDetails:lessons[0].lessonDetails,text:'Old 2',staffId:'other',combine:false},
    {period:3,lessonId:'math',lessonDetails:lessons[1].lessonDetails,text:'Old 3'},
  ]);
  assert.deepEqual(next,{...row,editedBy:actor.email,editedAt:next.editedAt,plan:next.plan});
  assert.equal(call(actor,'report',request).applied,2);
  assert.equal(call(actor,'report-receipts',{pending:request.requestId}).matched,2);
  assert.deepEqual(readRoster(sql),{...previous,absenceCalendar:previous.absenceCalendar.map(r=>r.id===row.id?next:r)});
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_instruction_versions')[0].n,2);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,2);
  assert.equal(sql.exec('SELECT count(*) AS n FROM wa_jobs')[0].n,0);
  assert.doesNotMatch(JSON.stringify(call(peer,'state')),/Old [23]|Private reason|Old note/);
  f.confirm(2);
  const exchange=readRoster(sql).exchange;
  assert.deepEqual(exchange.proposals.map(p=>[p.staffId,p.period,p.recipientEmail]),[['other',2,person('other').email]]);
  assert.equal(exchange.requests.length,0);
  assert.deepEqual(exchange.notes.map(n=>n.text),['Old 2','Old 3']);
  assert.deepEqual(exchange.notes.map(n=>n.source.instructionRevision),[1,1]);
});

test('propose and remove a combination on a saved omission while leaving the instructions command narrow',t=>{
  const f=fixture(t,false,false,()=>({generalNote:'',instructionsNA:true}));
  const {call,row,sql}=f;
  assert.equal(row.plan,undefined);
  const review=proposalPreview(f);
  const request=proposalRequest(row,review,[combinePeer()]);
  const [saved]=call(teacher,'report',request).rows;
  assert.equal(saved.instructionsNA,true);
  assert.deepEqual(saved.plan,[combinePeer()]);
  assert.equal(saved.generalNote,undefined);
  const fresh=proposalPreview(f,teacher,saved);
  const remove=proposalRequest(saved,fresh,[proposalChange(2,{remove:true})],2);
  const [cleared]=call(teacher,'report',remove).rows;
  assert.equal(cleared.plan,undefined);
  assert.equal(cleared.instructionsNA,true);
  assert.equal(readRoster(sql).exchange,undefined);
  assert.throws(()=>call(teacher,'report',f.edit({...changed,lessons:[combinePeer(),lessons[1]]},
    {before:cleared,revision:3})));
});

test('the same review is reusable across tabs, bound to the actor and invalid after another edit',t=>{
  const f=fixture(t);
  const {call,row,sql}=f;
  assert.throws(()=>proposalPreview(f,peer),{status:403});
  const one=proposalPreview(f), two=proposalPreview(f);
  const first=proposalRequest(row,one,[proposalChange(2)]);
  const second=proposalRequest(row,two,[proposalChange(3)]);
  assert.throws(()=>call(duty,'report',first),{status:409});
  assert.throws(()=>call(peer,'report',first));
  assert.throws(()=>call(teacher,'report',{...first,expectedActor:duty.email}),{status:403});
  assert.throws(()=>call(teacher,'report',{...first,expectedRole:'admin'}),{status:403});
  const saved=call(teacher,'report',first);
  assert.throws(()=>call(teacher,'report',second),{status:409});
  assert.throws(()=>call(teacher,'report',{...second,before:saved.rows[0],revision:2}),{status:409});
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,2);
});

test('invalid proposal commands cannot change instructions, report fields, private links or another period',t=>{
  const f=fixture(t);
  const view=proposalPreview(f);
  const {call,sql,row}=f;
  for (const changes of [
    [],[proposalChange(2),proposalChange(2)],
    [proposalChange(4)],[proposalChange(2),proposalChange(3,{staffId:'teacher'})],
    [proposalChange(2,{staffId:'absent'})],[proposalChange(2,{staffId:'peer'})],
    [proposalChange(2,{staffId:'peer',combine:true})],
    [{...combinePeer(),combineDetails:['art','Art','Other','','']}],
    [proposalChange(2,{staffId:'other',text:'forged'})],
    [proposalChange(2,{staffId:'other',remove:true})],
    [proposalChange(3,{staffId:'peer'})],
    [{...proposalChange(2),lessonId:'new'}],[{...proposalChange(2),lessonDetails:undefined}],
  ]) assert.throws(()=>call(teacher,'report',proposalRequest(row,view,changes)));
  const request=proposalRequest(row,view,[proposalChange(2)]);
  const {absenceEntry:entry}=request;
  for (const extra of [{cancel:true},{instructions:changed},{reliefRequired:false},{generalNote:'wrong'},
      {aliases:['other']},{plan:[]},{periods:[2]},{proposals:{...entry.proposals,review:crypto.randomUUID()}}])
    assert.throws(()=>call(teacher,'report',{...request,absenceEntry:{...entry,...extra}}));
  assert.equal(readRoster(sql).absenceCalendar[0].plan[0].staffId,'peer');
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_arrangement_links')[0].n,2);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
});

for(const [label,mutate] of [
  ['proposed login',f=>f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='other'")],
  ['previous colleague',f=>f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='peer'")],
  ['teacher',f=>f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email','new@gsps.edu.sg') WHERE staff='teacher'")],
  ['duty membership',f=>f.mutate((day,data)=>{data.onDuty[date]=[];})],
  ['target period',f=>f.mutate(day=>{day.started='2';})],
  ['lesson',f=>f.mutate(day=>{day.lessons[0].venue='Studio';})],
  ['teacher absence',f=>f.mutate(day=>{day.absences.push({id:'part',staff:'teacher',periods:'2'});})],
  ['colleague absence',f=>f.mutate(day=>{day.absences.push({id:'other',staff:'other',periods:'2'});})],
  ['calendar availability',f=>f.mutate((day,data)=>{data.absenceCalendar.push({date,email:person('other').email,id:'other',periods:[2]});})],
  ['publication',f=>f.mutate((day,data)=>{data.visibility={[date]:true};})],
]) test('a changed '+label+' prevents a saved proposal without changing the roster revision',t=>{
  const f=fixture(t);
  const request=proposalRequest(f.row,proposalPreview(f,duty),[proposalChange(2)]);
  mutate(f);
  assert.throws(()=>f.call(duty,'report',request));
  assert.deepEqual(readRoster(f.sql).absenceCalendar[0],f.row);
  assert.equal(f.call(admin,'state').revision,1);
});

test('locked instructions and a confirmed proposal survive editing another period',t=>{
  const f=fixture(t);
  const {call,row,mutate,sql}=f;
  mutate(day=>day.absences.push({id:'part',staff:'teacher',periods:'2'}));
  const view=proposalPreview(f);
  assert.deepEqual(view.locked,[2]);
  assert.deepEqual(view.lessons.map(l=>l.period),[3]);
  assert.throws(()=>call(teacher,'report',proposalRequest(row,view,[proposalChange(2,{remove:true})])));
  const [saved]=call(teacher,'report',proposalRequest(row,view,[proposalChange(3)])).rows;
  assert.deepEqual(saved.plan[0],row.plan[0]);
  assert.equal(saved.plan[1].staffId,'other');
  assert.deepEqual(sql.exec('SELECT period FROM roster_arrangement_links WHERE revision=2').map(r=>r.period),[3]);
});

test('eligibility, Combination class and group evidence are checked on a fresh review',t=>{
  const f=fixture(t,false);
  const {call,row,mutate}=f;
  const request=proposalRequest(row,proposalPreview(f),[combinePeer()]);
  mutate(day=>{day.lessons[1].groupOnly=true;});
  assert.throws(()=>call(teacher,'report',request),{status:409});
  const fresh=proposalPreview(f);
  const choice={...combinePeer(),combineDetails:[...combinePeer().combineDetails,'TG']};
  const [saved]=call(teacher,'report',proposalRequest(row,fresh,[choice])).rows;
  assert.deepEqual(saved.plan,[choice]);
});

test('a recreated SQL object discards a stale review only, then accepts a new preview and replays a saved request',t=>{
  const f=fixture(t);
  const request=proposalRequest(f.row,proposalPreview(f),[proposalChange(2)]);
  const restart=()=>{
    const suite=new Suite({exec:f.sql.exec},{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
    return (user,action,body)=>suite.run('roster',action,user,{expectedActor:user.email,expectedRole:user.role,...body});
  };
  const call=restart();
  assert.throws(()=>call(teacher,'report',request),{status:409});
  const review=proposalPreview({...f,call});
  const accepted=proposalRequest(f.row,review,[proposalChange(2)]);
  assert.equal(call(teacher,'report',accepted).applied,2);
  assert.equal(restart()(teacher,'report',accepted).applied,2);
});

test('expired proposal reviews refresh together without invalidating already applied receipts',t=>{
  const f=fixture(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const old=proposalPreview(f);
  const request=proposalRequest(f.row,old,[proposalChange(2)]);
  now+=16*60000;
  assert.throws(()=>f.call(teacher,'report',request),{status:409});
  const fresh=proposalPreview(f);
  assert.notEqual(fresh.review,old.review);
  const accepted=proposalRequest(f.row,fresh,[proposalChange(2)]);
  assert.equal(f.call(teacher,'report',accepted).applied,2);
  now+=16*60000;
  assert.equal(f.call(teacher,'report',accepted).applied,2);
});

test('fresh proposal review uses the school bells without replacing the hours originally reported',async t=>{
  const {preferences,savePreferences}=await import('../server/wa-settings.mjs');
  const f=fixture(t);
  const old=proposalPreview(f);
  const prefs=preferences(f.sql);
  prefs.timing.periodStarts[3]='08:40';
  savePreferences(f.sql,prefs);
  const stale=proposalRequest(f.row,old,[proposalChange(2)]);
  assert.throws(()=>f.call(teacher,'report',stale),{status:409});
  const fresh=proposalPreview(f);
  assert.equal(fresh.periodStarts[3],'08:40');
  const updated=f.call(teacher,'report',proposalRequest(f.row,fresh,[proposalChange(2)]));
  assert.equal(updated.rows[0].periodTimes[2],'08:00 to 08:30');
  assert.equal(updated.rows[0].periodTimes[3],'08:30 to 09:00');
});

const evidenceRequest=(row,revision)=>({id:row.id,date:row.date,email:row.email,revision});

test('View checks each instruction separately from later proposal and general note edits',t=>{
  const f=fixture(t,true,true);
  const {call,row,edit,sql}=f;
  const change=edit({...changed,lessons:[lessons[0],{...lessons[1],text:row.plan[1].text}]});
  const [edited]=call(duty,'report',change).rows;
  const review=proposalPreview(f,teacher,edited);
  const [proposed]=call(teacher,'report',proposalRequest(edited,review,[proposalChange(3)],2)).rows;
  const saved=call(admin,'report',{requestId:crypto.randomUUID(),revision:3,before:proposed,
    absenceEntry:{id:row.id,generalNote:'Later private note'}}).rows.find(r=>r.id===row.id);
  assert.equal(saved.editedBy,admin.email);
  const req=evidenceRequest(row,4);
  const result=call(duty,'report-instructions',req);
  const [first,second]=result.lessons;
  assert.deepEqual([first.period,first.original.revision,first.original.editor,first.current.revision,first.current.editor],
    [2,1,'reporter',2,'self']);
  assert.deepEqual([second.period,second.original.revision,second.current.revision,second.current.editor],
    [3,1,1,'reporter']);
  assert.equal(first.current.at,sql.exec("SELECT at FROM suite_history WHERE module='roster' AND revision=2")[0].at);
  assert.equal(call(teacher,'report-instructions',req).lessons[0].current.editor,'private');
  assert.equal(call(admin,'report-instructions',req).lessons[1].current.editor,'reporter');
  assert.doesNotMatch(JSON.stringify([result,saved.plan]),/@gsps|Later private|Old note/);
  assert.doesNotMatch(JSON.stringify(result),/math|chapter|Old 3|peer|staffId|reportId/);
  for (const mismatch of [{revision:3},{date:'2099-01-06'},{email:peer.email},{id:'other'}])
    assert.throws(()=>call(admin,'report-instructions',{...req,...mismatch}),{status:409});
  for (const mismatch of [{expectedActor:teacher.email},{expectedRole:'admin'},{expectedRole:undefined}])
    assert.throws(()=>call(duty,'report-instructions',{...req,...mismatch}),{status:403});
  assert.throws(()=>call(peer,'report-instructions',req),{status:409});
  f.mutate((day,data)=>{data.onDuty={};});
  assert.throws(()=>call(duty,'report-instructions',req),{status:409});
  call(teacher,'report',{requestId:crypto.randomUUID(),revision:4,before:saved,absenceEntry:{id:row.id,cancel:true}});
  assert.throws(()=>call(admin,'report-instructions',{...req,revision:5}),{status:409});
});

test('View cannot infer an editor from the latest report, an old account or a missing receipt',t=>{
  const {call,sql,row,edit}=fixture(t);
  const [cleared]=call(duty,'report',edit({...changed,lessons:lessons.map(l=>({...l,text:''}))})).rows;
  const [restored]=call(teacher,'report',edit(changed,{revision:2,before:cleared})).rows;
  call(duty,'report',edit({...changed,lessons:[lessons[0],{...lessons[1],text:'Replacement'}]},
    {revision:3,before:restored}));
  const check=()=>call(admin,'report-instructions',evidenceRequest(row,4)).lessons;
  assert.equal(check()[0].original.revision,3);
  assert.equal(check()[1].current.editor,'editor');
  sql.exec("DELETE FROM roster_report_receipts WHERE revision=4");
  assert.equal(check()[1].current,null);
  sql.exec("UPDATE contact_profiles SET data=? WHERE staff='teacher'",JSON.stringify({email:'different@gsps.edu.sg'}));
  sql.exec("UPDATE contact_profiles SET data=? WHERE staff='other'",JSON.stringify({email:teacher.email}));
  const unknown=[2,3].map(period=>({period,original:null,current:null}));
  assert.deepEqual(check(),unknown);
  sql.exec('DROP TABLE roster_instruction_versions');
  assert.deepEqual(check(),unknown);
});

test('View cannot backfill earlier editor evidence from a later verified account link',t=>{
  const {call,sql,row}=fixture(t);
  call(admin,'report',{requestId:crypto.randomUUID(),revision:1,before:row,
    absenceEntry:{id:row.id,generalNote:'Later note'}});
  sql.exec('UPDATE roster_arrangement_links SET revision=2 WHERE revision=1 AND period=2');
  const [first,second]=call(teacher,'report-instructions',evidenceRequest(row,2)).lessons;
  assert.deepEqual(first,{period:2,original:null,current:null});
  assert.equal(second.current.editor,'self');
});

test('a pending receipt before the latest 20 saves still identifies a later change without report content',t=>{
  const {call,row,edit}=fixture(t);
  const request=edit();
  let [before]=call(teacher,'report',request).rows;
  for (let revision=2; revision<22; revision++) {
    [before]=call(teacher,'report',{revision,requestId:crypto.randomUUID(),before,
      absenceEntry:{id:row.id,generalNote:'Private '+revision}}).rows;
  }
  const result=call(teacher,'report-receipts',{pending:request.requestId});
  assert.equal(result.matched,2);
  assert.equal(result.changed,true);
  assert.equal(result.recent.length,20);
  assert.ok(result.recent.every(item=>item.revision>2));
  assert.doesNotMatch(JSON.stringify(result),/@gsps|Private|chapter|lessonId/);
  assert.equal(call(admin,'report-receipts',{pending:request.requestId}).matched,null);
});

test('an unrelated note receipt is never evidence of a verified instruction revision',t=>{
  const {call,sql,row}=fixture(t);
  call(admin,'report',{requestId:crypto.randomUUID(),revision:1,before:row,
    absenceEntry:{id:row.id,generalNote:'Correction without any instructional change'}});
  sql.exec("INSERT INTO roster_instruction_versions VALUES (?,2,2,?,'revised')",row.id,admin.email);
  const [first,second]=call(teacher,'report-instructions',evidenceRequest(row,2)).lessons;
  assert.equal(first.current,null);
  assert.equal(second.current.editor,'self');
});
