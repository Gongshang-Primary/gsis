import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';
import { rebaseChoice } from '../public/roster-live.js';
import { updateChoice } from '../public/roster-tools.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { scheduledWake, draftWindow, nextDraftAlarm } from '../server/suite-roster-scheduler.mjs';

const date = '2099-01-05';
const actor = (id,role='user') => ({email:id+'@gsps.edu.sg',role});
const admin=actor('admin','admin'), duty=actor('duty');
const morning = (time,d=date) => Date.parse(d+'T'+time+'+08:00');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(query,...params) {
    const rows = db.prepare(query).all(...params);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql, {ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  db.exec("CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); INSERT INTO suite_documents VALUES ('roster',0,'{}')");
  const day = emptyDay(date);
  day.staff = ['A','B','C'].map(id=>({id,name:'Staff '+id,group:'EO',available:'1-12',quota:'5'}));
  day.lessons = [{id:'lesson',className:'1A',subject:'Math',periods:'2-4',teachers:['A']}];
  day.absences = [{id:'out',staff:'A',periods:'2-4'}];
  writeRoster(sql,{days:{[date]:day},onDuty:{[date]:[duty.email]}});
  const storage = {sql,transactionSync(fn) {
    db.exec('BEGIN');
    try { const result=fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }};
  const command=(user,action,body)=>storage.transactionSync(()=>suite.run('roster',action,user,
    body && {expectedActor:user.email,...body}));
  const save=(user,data,revision=0)=>command(user,'save',{data,revision});
  return {sql,db,storage,command,save,day};
}

test('180 independent writers share a base. Exact retries retain one receipt each and stale edits fail',t=>{
  const {sql,command,db}=fixture(t);
  const entries = Array.from({length:180},(_,i)=>[actor('t'+i),{
    requestId:crypto.randomUUID(),revision:0,absenceEntry:{alias:'t'+i,date,periods:[3]},
  }]);
  const results=entries.map(([u,body])=>command(u,'report',body));
  assert.ok(results.every((r,i)=>r.applied===i+1 && r.rows.length===1 && r.rows[0].email===entries[i][0].email));
  entries.reverse().forEach(([u,body],i)=>assert.equal(command(u,'report',body).applied,180-i));
  assert.equal(readRoster(sql).absenceCalendar.length,180);
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,180);
  const [user,body]=entries[0];
  assert.throws(()=>command(user,'report',{...body,absenceEntry:{...body.absenceEntry,periods:[4]}}),{status:409});
  assert.throws(()=>command(entries[1][0],'report',body));
  assert.throws(()=>command(user,'report',{...body,expectedActor:admin.email}),{status:403});
  const before=results.at(-1).rows[0];
  const edit={requestId:crypto.randomUUID(),revision:180,before,absenceEntry:{...body.absenceEntry,id:before.id,periods:[5]}};
  assert.equal(command(user,'report',edit).applied,181);
  assert.throws(()=>command(user,'report',{...edit,requestId:crypto.randomUUID()}),{status:409});
  const current=command(user,'report',edit).rows[0];
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON roster_report_receipts BEGIN SELECT RAISE(ABORT, 'interruption'); END");
  assert.throws(()=>command(user,'report',{...edit,before:current,requestId:crypto.randomUUID(),
    absenceEntry:{id:current.id,cancel:true}}),/interruption/);
  assert.deepEqual(command(user,'state').data.absenceCalendar,[current]);
  assert.equal(command(admin,'health').revision,181);
  assert.equal(command(admin,'health').receipts,181);
});

test('Officers can merge different choices. A changed cell, assignment to the same teacher or timetable stops the merge',t=>{
  const {command,save,day}=fixture(t);
  const base=command(duty,'state').data;
  const [one,two]=schedule(day).demands.map(d=>d.id);
  const select=(id,staff)=>{
    const next=structuredClone(base);
    updateChoice(next.days[date],id,staff,'','assign');
    return next;
  };
  const mine=select(one,'B');
  const fresh=save(duty,select(two,'C')).data;
  const merge=other=>rebaseChoice(base,mine,other,{date,id:one});
  assert.equal(merge(select(one,'C')),null);
  assert.equal(merge(select(two,'B')),null);
  const changed=structuredClone(fresh);
  changed.days[date].lessons[0].venue='Room';
  assert.equal(merge(changed),null);
  assert.throws(()=>save(duty,mine),{status:409});
  const withBoth=save(duty,merge(fresh),1);
  assert.deepEqual(withBoth.data.days[date].assignments.map(a=>a.staffId).sort(),['B','C']);
  assert.equal(withBoth.revision,2);
});

test('Only administrators can edit the opening balance, even through a bulk staff change',t=>{
  const {command,save}=fixture(t);
  const data=command(duty,'state').data;
  for (const field of ['given','entitlement','annual']) {
    const attempt=structuredClone(data);
    attempt.days[date].staff[1][field]='15';
    assert.throws(()=>save(duty,attempt),/opening balances/);
  }
  data.days[date].staff[1].quota='1';
  assert.equal(save(duty,data).revision,1);
  const all=command(admin,'state').data;
  all.days[date].staff[1].given='9';
  assert.equal(save(admin,all,1).revision,2);
  const next=command(duty,'state').data;
  next.days[date].staff.splice(1,1);
  assert.throws(()=>save(duty,next,2),/opening balances/);
});

test('Singapore draft slots target tomorrow from 16:00 and stop at 06:30, including late and duplicate wakes',t=>{
  const {storage,sql,command}=fixture(t);
  const eve=morning('16:00','2099-01-04');
  assert.equal(draftWindow(eve-1),null);
  assert.equal(draftWindow(eve).date,date);
  assert.equal(nextDraftAlarm(sql,eve),eve+30*60000);
  assert.ok(scheduledWake(storage,eve+16000));
  assert.equal(scheduledWake(storage,eve+100000),false);
  assert.equal(scheduledWake(storage,morning('05:50')),false);
  assert.equal(nextDraftAlarm(sql,morning('05:30')),morning('05:45'));
  assert.equal(nextDraftAlarm(sql,morning('05:45')),morning('06:00'));
  assert.equal(nextDraftAlarm(sql,morning('06:00')),morning('06:15'));
  assert.equal(nextDraftAlarm(sql,morning('06:15')),morning('06:29'));
  assert.ok(scheduledWake(storage,morning('06:29:59')));
  assert.equal(draftWindow(morning('06:30')),null);
  const health=command(admin,'health');
  assert.equal(health.slots.length,3);
  assert.equal(health.revision,2);
  assert.ok(health.bytes>0);
  assert.deepEqual(health.slots.map(r=>r.outcome),['draft','no gaps','draft']);
  assert.doesNotMatch(JSON.stringify(health),/gsps|Staff |1A|Math/);
  assert.throws(()=>command(duty,'health'),{status:403});
  assert.deepEqual(readRoster(sql).published,{});
});

test('A failed alarm rolls back the draft, records a single failure and leaves the next slot usable',t=>{
  const {storage,db,sql,command}=fixture(t);
  db.exec("CREATE TRIGGER fail_run BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.equal(scheduledWake(storage,morning('05:45')),false);
  assert.equal(command(admin,'health').slots[0].outcome,'failed');
  assert.equal(readRoster(sql).runs.length,0);
  assert.equal(readRoster(sql).days[date].assignments.length,0);
  db.exec('DROP TRIGGER fail_run');
  assert.equal(scheduledWake(storage,morning('05:46')),false);
  assert.equal(scheduledWake(storage,morning('06:00')),true);
  assert.equal(command(admin,'health').revision,1);
});

test('aSc import is bound to an unused date and the reviewed Deploy plan. Wrong roles, stale plans and forged identities fail',t=>{
  const {sql,save,command}=fixture(t);
  const target='2099-01-06';
  const plan={name:'Fixture',revision:7,teachers:[{id:'t1',staffId:'staffA',ttbName:'Source',status:'Deploy'}]};
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  const input={date:target,week:'even',staffIds:['staffA'],lessons:[
    {id:'asc_0_1',className:'1A',subject:'Math',periods:'1-2',teachers:['staffA']},
  ]};
  const data={importBaseline:input,deployRevision:command(admin,'state').quotaInputs.revision};
  assert.throws(()=>save(duty,data),{status:403});
  assert.throws(()=>save(admin,{...data,deployRevision:6}),{status:409});
  assert.throws(()=>save(admin,{...data,importBaseline:{...input,staffIds:['forged']}}),/published Deploy/);
  const result=save(admin,data);
  assert.equal(result.data.days[target].staff[0].name,'Source');
  assert.equal(result.data.days[target].staff[0].quota,'');
  assert.deepEqual(result.data.published,{});
  assert.throws(()=>save(admin,data,1),/unused date/);
  assert.equal(command(admin,'state').history[0].action,'Imported aSc timetable '+target+' · even');
});

test('A lesson becomes fixed at its exact Singapore start even when the manual exclusion list omits it',async t=>{
  const { freezeStarted,run }=await import('../public/suite-roster-policy.js');
  const {day}=fixture(t);
  const starts={2:'08:10',3:'08:45',4:'09:10'};
  day.started='8';
  const [d]=schedule(day).demands;
  day.assignments=[{demandId:d.id,staffId:'C',origin:'automatic',marker:'existing'}];
  assert.equal(freezeStarted(day,starts,morning('08:09:59')).started,'8');
  const locked=freezeStarted(day,starts,morning('08:10:00'));
  assert.equal(locked.started,'2,8');
  const output=run(locked,'r','auto',new Date(morning('08:10')).toISOString());
  assert.equal(output.day.assignments.find(a=>a.demandId===d.id).marker,'existing');
  assert.equal(day.started,'8');
});

test('Selected cancellations compare every reviewed row and commit one receipt or none', async t=>{
  const {command,sql}=fixture(t);
  const {reporter}=await import('../public/roster-reports.js');
  const user=actor('teacher');
  const original=command(user,'report',{requestId:crypto.randomUUID(),revision:0,
    absenceEntry:{alias:'teacher',date,until:'2099-01-06',periods:[3]}});
  const ctx={...command(user,'state'),status(){}};
  const cancel={ids:original.rows.map(r=>r.id),cancel:true};
  const edit={requestId:crypto.randomUUID(),revision:1,before:original.rows[1],
    absenceEntry:{id:original.rows[1].id,alias:'teacher',date:'2099-01-06',periods:[5]}};
  command(admin,'report',edit);
  let last;
  const send=reporter(ctx,(action,body)=>command(user,action,last=body));
  await assert.rejects(()=>send(cancel),{status:409});
  assert.equal(readRoster(sql).absenceCalendar.length,2);
  Object.assign(ctx,command(user,'state'));
  await send(cancel);
  assert.equal(ctx.data.absenceCalendar.length,0);
  assert.equal(command(user,'report',last).applied,3);
  assert.equal(command(admin,'health').receipts,3);
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,3);
});

test('A report receipt cannot confirm an absence that a second session has since cancelled',t=>{
  const {command}=fixture(t);
  const user=actor('teacher');
  const body={requestId:crypto.randomUUID(),revision:0,absenceEntry:{alias:'teacher',date,periods:[4]}};
  const [before]=command(user,'report',body).rows;
  command(admin,'report',{requestId:crypto.randomUUID(),revision:1,before,
    absenceEntry:{cancel:true,id:before.id}});
  assert.throws(()=>command(user,'report',body),/earlier save succeeded/);
  assert.equal(command(admin,'health').revision,2);
});

test('Private report refresh omits the historical archive and switches to full state after a timetable change',async t=>{
  const {command,save}=fixture(t);
  const {reportAudience}=await import('../server/roster-reports.mjs');
  const user=actor('teacher');
  const report=command(user,'report',{requestId:crypto.randomUUID(),revision:0,absenceEntry:{alias:'teacher',date,periods:[4]}});
  assert.deepEqual([...report[reportAudience]].sort(),[duty.email,user.email].sort());
  assert.ok(!JSON.stringify(report).includes(duty.email));
  const other=command(actor('other'),'updates',{revision:0});
  assert.deepEqual(other.reportRows,[]);
  assert.ok(!other.data);
  assert.deepEqual(command(duty,'updates',{revision:0}).reportRows,report.rows);
  const next=command(admin,'state').data;
  next.days[date].staff[2].quota='4';
  save(admin,next,1);
  assert.equal(command(duty,'updates',{revision:0}).data.days[date].staff[2].quota,'4');
});

test('Losing live fanout or a first alarm after commit returns the saved revision with a warning',async t=>{
  const {sql,storage}=fixture(t);
  const {suiteRequest}=await import('../server/suite.mjs');
  const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  const work=[];
  let attempts=0;
  const school={suite,ctx:{storage,waitUntil:promise=>work.push(promise)},
    rosterChanged(){throw Error('connection lost');},
    async scheduleExpiry(){if (++attempts===1) throw Error('alarm unavailable');}};
  const request=new Request('https://example.test/roster/api/save',{method:'POST',
    body:JSON.stringify({expectedActor:admin.email,revision:0,data:{onDuty:{[date]:[]}}})});
  const response=await suiteRequest(school,request,{user:admin},'roster','save');
  assert.equal(response.status,200);
  const result=await response.json();
  await Promise.all(work);
  assert.equal(attempts,2);
  assert.equal(result.revision,1);
  assert.match(result.warning,/Refresh.*Alarm/);
  assert.deepEqual(readRoster(sql).onDuty[date],[]);
});

test('Add from Deploy keeps the published employment layer and school ID',t=>{
  const {sql,command}=fixture(t);
  const tags=['FAJT','CAJT','SRE','4/5','UT'];
  const plan={name:'Fixture',revision:3,groups:tags.map((name,i)=>({id:'g'+i,name,employment:true})),
    teachers:tags.map((name,i)=>({id:'t'+i,staffId:'teacher'+i,ttbName:'Staff '+i,status:'Deploy',employmentIds:'g'+i}))};
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  assert.deepEqual(command(admin,'state').staff.map(p=>[p.id,p.group]),tags.map((name,i)=>['teacher'+i,name]));
});

test('An absence update does not resend 60 published days or two historical snapshots per date',t=>{
  const {sql,command}=fixture(t);
  const {days,onDuty}=readRoster(sql);
  const published={},visibility={},archive=[],runs=[];
  for (let i=0;i<60;i++) {
    const day=new Date(Date.parse(date)+86400000*i).toISOString().slice(0,10);
    const rows=Array.from({length:60},(_,n)=>({id:'d'+n,period:1+n%12,subject:'Math',
      className:'1A',venue:'Block A',absent:'Teacher '+n,coverStaffId:'s'+n,cover:'Cover '+n,origin:'automatic'}));
    published[day]=rows;
    visibility[day]=true;
    for(let j=0;j<2;j++) archive.push({id:day+'_'+j,date:day,at:day+'T00:00:00Z',rows});
    for(let j=0;j<4;j++) runs.push({id:day+'_'+j,date:day,text:'x'.repeat(32000)});
  }
  writeRoster(sql,{days,onDuty,published,visibility,archive,runs});
  const owner=actor('staff');
  command(owner,'report',{requestId:crypto.randomUUID(),revision:0,absenceEntry:{alias:'staff',date,periods:[4]}});
  const bytes=data=>Buffer.byteLength(JSON.stringify(data));
  for (const user of [owner,duty,admin]) {
    const full=command(user,'state');
    const home=command(user,'start');
    assert.equal(home.brief,true);
    assert.deepEqual(home.data.absenceCalendar,full.data.absenceCalendar);
    assert.ok(!home.data.days && !home.data.runs && !home.data.archive && !home.data.published);
    assert.ok(bytes(home)<5000);
    const delta=command(user,'updates',{revision:0});
    t.diagnostic(user.email.split('@')[0]+' response bytes, full '+bytes(full)+', start '+bytes(home)+', report only '+bytes(delta));
    assert.deepEqual(delta.reportRows,full.data.absenceCalendar);
    assert.ok(bytes(delta)<1000 && bytes(full)>100000);
  }
});

test('Only the submitting account can check receipt numbers after reconnecting. A receipt never reveals a report.',t=>{
  const {command,db}=fixture(t);
  const user=actor('reporter'), second=actor('observer'), requestId=crypto.randomUUID();
  assert.deepEqual(command(user,'report-receipts',{}),{recent:[],matched:null});
  assert.throws(()=>command(user,'report-receipts',{pending:'bad'}),/receipt/);
  const absenceEntry={alias:'reporter',date,periods:[3]};
  const original={requestId,revision:0,absenceEntry};
  const result=command(user,'report',original);
  command(user,'report',original);
  const row=result.rows[0];
  command(user,'report',{revision:1,requestId:crypto.randomUUID(),absenceEntry:{id:row.id,cancel:true},before:row});
  const receipts=command(user,'report-receipts',{pending:requestId});
  assert.equal(receipts.matched,1);
  assert.deepEqual(receipts.recent.map(r=>[r.revision,r.action]),[[2,'Cancel report'],[1,'Report absence']]);
  assert.ok(receipts.recent.every(r=>Number.isSafeInteger(r.at)));
  assert.doesNotMatch(JSON.stringify(receipts),/Private|reporter|@|payload|period|request|alias/);
  for (const other of [admin,second]) {
    assert.deepEqual(command(other,'report-receipts',{pending:requestId}),{recent:[],matched:null});
    assert.throws(()=>command(other,'report-receipts',{expectedActor:user.email}),{status:403});
  }
  assert.equal(db.prepare("SELECT revision FROM suite_documents WHERE module='roster'").get().revision,2);
});

test('Only administrators receive the SMC change history, with the recorded actor and revision',t=>{
  const {save,command,sql}=fixture(t);
  sql.exec("INSERT INTO module_members(module,email,role) VALUES('roster','power@gsps.edu.sg','power')");
  const from='2099-02-02';
  const row={id:crypto.randomUUID(),from,to:from,emails:[duty.email],weekdays:false,exclude:''};
  const saved=save(admin,{dutyPeriod:{before:null,after:row}});
  const record=saved.dutyHistory[0];
  assert.equal(record.revision,1);
  assert.equal(record.actor,admin.email);
  assert.match(record.action,/Added SMC duty period 2099-02-02/);
  assert.deepEqual(record.changes,[{dates:[from],before:[],after:[duty.email]}]);
  assert.deepEqual(command(admin,'review',{reviewDate:from,expectedRole:'admin'}).dutyHistory,[record]);
  assert.equal(command(duty,'state').dutyHistory,undefined);
  assert.equal(command(actor('power','power'),'review',{reviewDate:from,expectedRole:'power'}).dutyHistory,undefined);
  save(admin,{dutyPeriod:{before:row,after:null}},1);
  assert.deepEqual(command(admin,'state').dutyHistory.map(r=>r.revision),[2,1]);
  assert.deepEqual(command(admin,'state').dutyHistory[0].changes,[{dates:[from],before:[duty.email],after:[]}]);
});

test('The duty audit includes exact dates, grants and revocations without duplicating the team per day',t=>{
  const {save,command,sql}=fixture(t);
  const power=actor('power','power');
  sql.exec("INSERT INTO module_members(module,email,role) VALUES('roster',?,'power')",power.email);
  const onDuty={[date]:[power.email],'2099-01-06':[duty.email],'2099-01-08':[duty.email]};
  const changed=save(power,{onDuty});
  assert.equal(changed.dutyHistory,undefined);
  const state=command(admin,'state');
  assert.equal(state.dutyHistory[0].actor,power.email);
  assert.equal(state.dutyHistory[0].revision,1);
  assert.deepEqual(state.dutyHistory[0].changes,[
    {dates:[date],before:[duty.email],after:[power.email]},
    {dates:['2099-01-06','2099-01-08'],before:[],after:[duty.email]},
  ]);
  assert.equal(state.history[0].action,'Edited SMC duty dates');
  assert.throws(()=>save(admin,{onDuty:{}},0),{status:409});
  assert.throws(()=>save(admin,{...state.data,onDuty:{}},1),/duty.*separately/i);
  assert.equal(command(admin,'state').dutyHistory.length,1);
  sql.exec("INSERT INTO suite_history VALUES('roster',0,?,?,'Edited SMC duty dates')",admin.email,Date.now());
  const earlier=command(admin,'state').dutyHistory[1];
  assert.equal(earlier.action,'Edited SMC duty dates');
  assert.equal(earlier.changes,undefined);
});

test('Monthly storage keeps the scheduling receipt, pages oldest checks and uses Singapore month boundaries',t=>{
  const {command,sql}=fixture(t);
  const archive=options=>command(admin,'scheduler-archive',options);
  assert.deepEqual(archive({}).months,[]);
  sql.exec('CREATE TABLE roster_slots(slot INTEGER PRIMARY KEY,target TEXT,outcome TEXT)');
  const start=Date.parse('2023-02-01T00:00:00+08:00');
  for(let n=-1;n<52;n++) sql.exec('INSERT INTO roster_slots VALUES(?,?,?)',start+n*60000,'2023-02-01',n===7?'failed':'no timetable');
  sql.exec('INSERT INTO roster_slots VALUES(?,?,?)',Date.now(),date,'draft');
  const totals=archive({}).months;
  assert.deepEqual(totals.map(r=>[r.month,r.total]),[['2023-02',52],['2023-01',1]]);
  const page=archive({month:'2023-02'});
  assert.equal(page.rows.length,50);
  const end=archive({month:'2023-02',before:page.next});
  assert.deepEqual(end.rows.map(r=>r.slot),[start+60000,start]);
  assert.equal(end.next,null);
  assert.equal(new Set(page.rows.concat(end.rows).map(r=>r.slot)).size,52);
  assert.equal(page.rows.filter(r=>r.outcome==='failed').length,1);
  assert.throws(()=>archive({month:'2023-13'}),/archive month/);
  assert.throws(()=>archive({month:'2023-02',before:start-1}),/previous page/);
  assert.throws(()=>command(duty,'scheduler-archive',{month:'2023-02'}),{status:403});
  assert.throws(()=>archive({expectedActor:duty.email}),{status:403});
  assert.equal([...sql.exec('SELECT COUNT(*) AS n FROM roster_slots')][0].n,54);
  assert.equal(command(admin,'health').revision,0);
});

test('Monthly report receipts verify roster history and page equal times without sharing identities or notes',t=>{
  const {command,sql}=fixture(t);
  const archive=options=>command(admin,'scheduler-archive',{kind:'reports',...options});
  assert.deepEqual(archive({}).months,[]);
  const at=Date.parse('2023-02-01T00:00:00+08:00');
  sql.exec('CREATE TABLE roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER, PRIMARY KEY(actor,request))');
  for (let i=1;i<=56;i++) {
    const actor='private'+i;
    sql.exec('INSERT INTO roster_report_receipts VALUES(?,?,?,?)',actor,'secret','instructions',i);
    sql.exec('INSERT INTO suite_history VALUES(?,?,?,?,?)',i===54?'venues':'roster',i,i===53?'other':actor,
      i===55?Date.now():at,i===56?'private action':i===1?'Cancel report':'Edit report');
  }
  assert.deepEqual(archive({}).months.map(r=>[r.month,r.total]),[['2023-02',52]]);
  const first=archive({month:'2023-02'});
  assert.equal(first.rows.length,50);
  assert.doesNotMatch(JSON.stringify(first),/secret|private|instructions/);
  const second=archive({month:'2023-02',before:first.next});
  assert.deepEqual(second.rows.map(row=>row.revision),[2,1]);
  assert.equal(second.rows[1].outcome,'Cancel report');
  assert.equal(second.next,null);
  assert.throws(()=>archive({month:'2023-02',before:{...first.next,kind:'mail'}}),/previous page/);
  assert.throws(()=>archive({month:'2023-01',before:first.next}),/previous page/);
  assert.throws(()=>archive({kind:'venues'}),/record type/);
  assert.throws(()=>command(duty,'scheduler-archive',{kind:'reports'}),{status:403});
  assert.equal([...sql.exec('SELECT count(*) AS n FROM roster_report_receipts')][0].n,56);
});

test('Monthly mail review checks the original release and excludes open or uncertain deliveries',t=>{
  const {command,sql}=fixture(t);
  const archive=options=>command(admin,'scheduler-archive',{kind:'mail',...options});
  assert.deepEqual(archive({}).months,[]);
  sql.exec('CREATE TABLE roster_daily_originals(day TEXT PRIMARY KEY, publication TEXT, visible INTEGER, content TEXT)');
  sql.exec('CREATE TABLE roster_daily_mail(day TEXT PRIMARY KEY, id TEXT, publication TEXT,version TEXT,people INTEGER,status TEXT,at INTEGER)');
  const at=Date.parse('2023-03-09T10:20:00+08:00');
  const statuses=['claimed','blocked','accepted','uncertain','accepted','accepted'];
  for (const [i,status] of statuses.entries()) {
    const day='2023-03-0'+(i+1);
    sql.exec('INSERT INTO roster_daily_originals VALUES(?,?,?,?)',day,'private',1,'private record');
    sql.exec('INSERT INTO roster_daily_mail VALUES(?,?,?,?,?,?,?)',day,'secret',i===4?'other':'private','private',6,status,i===5?Date.now():at);
  }
  assert.deepEqual(archive({}).months.map(r=>[r.month,r.total]),[['2023-03',2]]);
  const result=archive({month:'2023-03'});
  assert.deepEqual(result.rows.map(r=>[r.target,r.outcome,r.people]),[['2023-03-03','accepted',6],['2023-03-02','blocked',6]]);
  assert.doesNotMatch(JSON.stringify(result),/secret|private|uncertain|claimed/);
  assert.equal([...sql.exec("SELECT count(*) AS n FROM roster_daily_mail WHERE status='claimed'")][0].n,1);
});

test('Restoring an SMC line up does not reopen expired sponsorships or an old editing session',t=>{
  const {command,save,sql,db}=fixture(t);
  const planner=actor('planner'),waiting=actor('waiting'),other=actor('other');
  const plan=(user,action,extra={})=>command(user,'stapler',{date,action,...extra});
  const ask=(user,sponsor=duty)=>plan(user,'request',{sponsor:sponsor.email}).requests[0];
  const prior=ask(planner);
  plan(duty,'decide',{id:prior.id,decision:'approve'});
  const start=plan(planner,'acquire',{version:0,revision:0,copyLessons:true});
  ask(waiting);
  const separate=ask(other,admin);
  const remove={onDuty:{[date]:[admin.email]}};
  db.exec("CREATE TRIGGER stop_save BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT, 'interruption'); END");
  assert.throws(()=>save(admin,remove),/interruption/);
  assert.equal(plan(planner,'read').canEdit,true);
  db.exec('DROP TRIGGER stop_save');
  save(admin,remove);
  assert.equal(plan(planner,'read').requests[0].status,'expired');
  assert.equal(plan(admin,'read').lock,null);
  save(admin,{onDuty:{[date]:[duty.email]}},1);
  for(const user of [planner,waiting]) {
    const response=plan(user,'read');
    assert.equal(response.canEdit,false);
    assert.equal(response.canRequest,true);
    assert.equal(response.requests[0].status,'expired');
    assert.equal(plan(user,'dates').dates[0].requestStatus,'expired');
  }
  assert.equal(plan(other,'read').requests[0].id,separate.id);
  assert.equal(plan(other,'read').requests[0].status,'pending');
  const fresh=ask(planner);
  assert.notEqual(fresh.id,prior.id);
  plan(duty,'decide',{id:fresh.id,decision:'approve'});
  assert.throws(()=>plan(planner,'renew',{token:start.token}),{status:409});
  assert.ok(plan(planner,'read').canEdit);
  assert.equal(sql.exec("SELECT count(*) AS n FROM stapler_requests WHERE status='expired'")[0].n,2);
});

test('SMC period removal retires its requests and keeps independent duty authority',t=>{
  const {command,save}=fixture(t);
  const planner=actor('planner'), day='2099-02-02';
  const row={id:crypto.randomUUID(),from:day,to:day,emails:[duty.email],weekdays:false,exclude:''};
  const period=(before,after,rev)=>save(admin,{dutyPeriod:{before,after}},rev);
  period(null,row,0);
  const plan=(user,action,extra={})=>command(user,'stapler',{date:day,action,...extra});
  plan(planner,'request',{sponsor:duty.email});
  period(row,null,1);
  period(null,row,2);
  assert.equal(plan(planner,'read').requests[0].status,'expired');
  assert.equal(plan(duty,'read').canApply,true);
});
