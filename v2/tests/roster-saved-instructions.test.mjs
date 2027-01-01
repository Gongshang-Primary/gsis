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
