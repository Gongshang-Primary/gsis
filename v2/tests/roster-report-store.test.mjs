import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster, reportIndex, restoreInlineReports } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const date = '2099-01-05', otherDate = '2099-01-06';
const actor = (name, role = 'user') => ({ email: name + '@gsps.edu.sg', role });
const admin = actor('admin','admin'), power = actor('manager','power');
const teacher = actor('teacher'), duty = actor('duty');

function records(count) {
  return Array.from({length:count}, (_,i) => {
    const email = i === 0 ? teacher.email : i === 1 ? duty.email : actor('staff' + i).email;
    return {
      id:crypto.randomUUID(), email, by:email, date:i % 2 ? otherDate : date,
      start:'', end:'', periods:[1], at:'2099-01-04T22:30:00.000Z',
    };
  });
}

function fixture(t, count, legacy = false) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const reportReads = [];
  const sql = {exec(query,...args) {
    const rows = db.prepare(query).all(...args);
    if (/\bfrom\s+roster_absence_rows\b/i.test(query))
      for (const row of rows) if (row.content) reportReads.push(JSON.parse(row.content).email);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec(`CREATE TABLE publications(data TEXT);
    CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT);
    INSERT INTO suite_documents VALUES ('roster',0,'{}')`);
  sql.exec("INSERT INTO module_members VALUES ('roster',?,'power')",power.email);
  function transaction(fn) {
    db.exec('BEGIN');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const call = (user,action,body) => transaction(() => suite.run('roster',action,user,
    body && {expectedActor:user.email,...body}));
  const manifest = () => JSON.parse(sql.exec(
    "SELECT content FROM suite_roster_data WHERE part='index' ORDER BY seq",
  ).map(r => r.content).join(''));
  const reports = records(count);
  const day = emptyDay(date);
  day.staff = [{id:'source',name:'Source',quota:'4',available:'1-7',group:'EO'}];
  const seed = {
    days:{[date]:day}, onDuty:{[date]:[duty.email]}, runs:[],
    published:{[otherDate]:[]}, visibility:{[otherDate]:false},
    archive:[{id:crypto.randomUUID(),date:otherDate,at:'2099-01-04T09:00:00.000Z',rows:[]}],
  };
  transaction(() => {
    writeRoster(sql,legacy ? seed : {...seed,absenceCalendar:reports});
    if (!legacy) return;
    // Construct an existing installation's inline manifest, including split JSON.
    const index = manifest();
    index.other.absenceCalendar = reports;
    const text = JSON.stringify(index);
    sql.exec("DELETE FROM suite_roster_data WHERE part='index'");
    for (let i=0; i<text.length; i+=65536)
      sql.exec("INSERT INTO suite_roster_data VALUES ('index',?,?)",i/65536,text.slice(i,i+65536));
  });
  return {db,sql,transaction,call,manifest,reportReads,reports,seed};
}

function indexed({sql,manifest}, count) {
  const index = manifest();
  assert.equal(index.reportCount,count);
  assert.equal(Object.hasOwn(index.other,'absenceCalendar'),false);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_absence_rows')[0].n,count);
}

const add = (user, revision = 0) => ({
  requestId:crypto.randomUUID(), revision, absenceEntry:{alias:user.email,date,periods:[2]},
});

test('The 512th report migrates atomically, one retry keeps one receipt and all prior records', t => {
  const f = fixture(t,511);
  const {db,sql,call,manifest,reports} = f;
  const request = add(teacher);
  assert.equal(manifest().reportCount,undefined);
  assert.deepEqual(manifest().other.absenceCalendar,reports);
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(()=>call(teacher,'report',request), /interrupted/);
  assert.equal(manifest().reportCount,undefined);
  assert.deepEqual(readRoster(sql).absenceCalendar,reports);
  assert.equal(call(admin,'state').revision,0);
  db.exec('DROP TRIGGER interrupt');
  const saved = call(teacher,'report',request);
  assert.equal(saved.applied,1);
  assert.equal(saved.rows.length,2);
  assert.ok(saved.rows.every(r=>r.email===teacher.email));
  const retry = call(teacher,'report',request);
  assert.equal(retry.applied,1);
  assert.deepEqual(retry.rows,saved.rows);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,1);
  indexed(f,512);
  assert.deepEqual(readRoster(sql).absenceCalendar,[...reports,saved.rows.at(-1)]);
});

test('An indexed teacher read fetches only their rows. Power, admin and SMC retain date permissions', t => {
  const f = fixture(t,512);
  const {sql,reportReads,call,reports} = f;
  indexed(f,512);
  reportReads.length = 0;
  assert.deepEqual(reportIndex(sql,teacher).data.absenceCalendar,[reports[0]]);
  assert.deepEqual(reportReads,[teacher.email]);
  const visible = reports.filter(row => row.date === date || row.email === duty.email);
  reportReads.length = 0;
  assert.deepEqual(reportIndex(sql,duty).data.absenceCalendar,visible);
  assert.deepEqual(reportReads.slice().sort(),visible.map(row => row.email).sort());
  for (const [user,expected] of [[teacher,[reports[0]]],[duty,visible],[power,reports],[admin,reports]]) {
    assert.deepEqual(call(user,'start').data.absenceCalendar,expected);
    assert.deepEqual(call(user,'state').data.absenceCalendar,expected);
  }
  const response = call(teacher,'report',add(teacher));
  const added = response.rows.at(-1);
  for (const [user,expected] of [[teacher,[reports[0]]],[duty,visible],[power,reports],[admin,reports]]) {
    const delta = call(user,'updates',{revision:0});
    assert.deepEqual(delta.reportRows,[...expected,added]);
    assert.equal(delta.data,undefined);
  }
  const hidden = reports[3];
  for (const user of [teacher,duty])
    assert.throws(()=>call(user,'report',{requestId:crypto.randomUUID(),revision:1,
      before:hidden,absenceEntry:{id:hidden.id,cancel:true}}),{status:409});
  assert.deepEqual(readRoster(sql).absenceCalendar,[...reports,added]);
});

test('A duty officer can edit a report on duty but cannot move it to an unassigned date', t => {
  const f = fixture(t,512);
  const {sql,call,reports} = f;
  const before = reports[2];
  const edit = {requestId:crypto.randomUUID(),revision:0,before,
    absenceEntry:{id:before.id,alias:before.email,date,periods:[4]}};
  const changed = call(duty,'report',edit).rows.find(row => row.id === before.id);
  assert.deepEqual(changed.periods,[4]);
  assert.equal(changed.by,before.by);
  assert.equal(changed.at,before.at);
  assert.equal(changed.editedBy,duty.email);
  assert.ok(Number.isFinite(Date.parse(changed.editedAt)));
  assert.throws(()=>call(duty,'report',{requestId:crypto.randomUUID(),revision:1,before:changed,
    absenceEntry:{...edit.absenceEntry,date:otherDate}}),/only record your own absence/);
  assert.deepEqual(call(duty,'report',edit).rows.find(row => row.id === before.id),changed);
  assert.equal(call(admin,'state').revision,1);
  indexed(f,512);
  assert.deepEqual(readRoster(sql).absenceCalendar,reports.map(row => row.id===before.id ? changed : row));
});

test('A scoped write migrates a legacy multi-chunk manifest and a full timetable save preserves every report', t => {
  const f = fixture(t,800,true);
  const {sql,call,manifest,reports,seed} = f;
  assert.equal(manifest().reportCount,undefined);
  assert.deepEqual(call(teacher,'start').data.absenceCalendar,[reports[0]]);
  const saved = call(teacher,'report',add(teacher));
  const all = [...reports,saved.rows.at(-1)];
  indexed(f,801);
  assert.deepEqual(readRoster(sql),{...seed,absenceCalendar:all});
  const {data,revision} = call(admin,'state');
  delete data.absenceCalendar;
  data.days[date].staff[0].quota = '3';
  assert.equal(call(admin,'save',{data,revision}).revision,2);
  indexed(f,801);
  const current = readRoster(sql);
  assert.equal(current.days[date].staff[0].quota,'3');
  assert.deepEqual(current.absenceCalendar,all);
  assert.deepEqual(current.archive,seed.archive);
  assert.deepEqual(current.published,seed.published);
  assert.deepEqual(current.onDuty,seed.onDuty);
});

test('An indexed edit and cancellation preserve unrelated rows and roll back on a failed receipt', t => {
  const f = fixture(t,600);
  const {sql,db,reports,call} = f;
  const other = () => sql.exec('SELECT rowid,id,email,content FROM roster_absence_rows WHERE email<>? ORDER BY rowid',
    teacher.email).slice();
  const before = other();
  const edit = {requestId:crypto.randomUUID(),revision:0,before:reports[0],
    absenceEntry:{id:reports[0].id,alias:teacher.email,date,periods:[3]}};
  const changed = call(teacher,'report',edit);
  assert.equal(changed.rows.length,1);
  assert.deepEqual(changed.rows[0].periods,[3]);
  assert.deepEqual(other(),before);
  const cancel = {requestId:crypto.randomUUID(),revision:1,before:changed.rows[0],
    absenceEntry:{id:reports[0].id,cancel:true}};
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON roster_report_receipts BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(()=>call(teacher,'report',cancel),/interrupted/);
  indexed(f,600);
  assert.deepEqual(call(teacher,'state').data.absenceCalendar,changed.rows);
  assert.equal(call(admin,'state').revision,1);
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,1);
  db.exec('DROP TRIGGER interrupt');
  assert.deepEqual(call(teacher,'report',cancel).rows,[]);
  assert.equal(call(teacher,'report',cancel).applied,2);
  assert.throws(()=>call(teacher,'report',edit),{status:409});
  indexed(f,599);
  assert.deepEqual(other(),before);
  assert.deepEqual(readRoster(sql).absenceCalendar,reports.slice(1));
});

test('Restoring the inline manifest is reversible in a transaction and readable by an older build', t => {
  const f = fixture(t,800);
  const {sql,transaction,manifest,reports,seed} = f;
  indexed(f,800);
  assert.throws(()=>transaction(()=>{
    restoreInlineReports(sql);
    assert.deepEqual(manifest().other.absenceCalendar,reports);
    throw Error('rollback');
  }), /rollback/);
  indexed(f,800);
  transaction(()=>restoreInlineReports(sql));
  const restored = manifest();
  assert.equal(restored.reportCount,undefined);
  assert.deepEqual(restored.other.absenceCalendar,reports);
  assert.deepEqual(readRoster(sql),{...seed,absenceCalendar:reports});
});

test('More than 80 duty dates preserve storage order without a full report scan or duplicate rows',t=>{
  const f=fixture(t,512);
  const {sql,reports,reportReads,transaction}=f;
  const data=readRoster(sql);
  data.onDuty={};
  for (let i=1;i<=89;i++) {
    const key=new Date(Date.parse('2098-01-01')+86400000*i).toISOString().slice(0,10);
    data.onDuty[key]=[duty.email];
  }
  data.onDuty[date]=[duty.email];
  transaction(()=>writeRoster(sql,data));
  reportReads.length=0;
  const visible=reports.filter(r=>r.date===date || r.email===duty.email);
  assert.deepEqual(reportIndex(sql,duty).data.absenceCalendar,visible);
  assert.equal(reportReads.length,visible.length);
});

test('Thirty staff submit from one revision and retry against 5,000 historical reports',t=>{
  const {call,reportReads,reports,sql}=fixture(t,5000);
  const requests=reports.slice(2,32).map(r=>{
    const user={email:r.email,role:'user'};
    return {user,body:add(user)};
  });
  reportReads.length=0;
  const start=performance.now();
  for (const [i,{user,body}] of requests.entries()) {
    const response=call(user,'report',body);
    assert.equal(response.applied,i+1);
    assert.equal(response.rows.length,2);
    assert.ok(response.rows.every(r=>r.email===user.email));
  }
  t.diagnostic('SQLite 30 saves with 5,000 previous reports in '+Math.round(performance.now()-start)+' ms');
  assert.equal(reportReads.length,30);
  for(const [i,{user,body}] of requests.entries()) assert.equal(call(user,'report',body).applied,i+1);
  assert.equal(reportReads.length,90);
  assert.equal(readRoster(sql).absenceCalendar.length,5030);
});

for(const action of ['report','save']) test(action+' checks Singapore midnight on creation, both sides of moves and every selected cancellation',t=>{
  const {call,sql}=fixture(t,3);
  let now=Date.parse(date+'T23:59:59.999+08:00');
  t.mock.method(Date,'now',()=>now);
  const newRequest=add(teacher);
  const original=call(teacher,'report',newRequest);
  const before=readRoster(sql).absenceCalendar;
  const [past,today]=before;
  now+=1;
  const attempt=(absenceEntry,before)=>call(admin,action,{revision:1,requestId:crypto.randomUUID(),
    ...(action==='report'?{absenceEntry,before}:{data:{absenceEntry}})});
  for(const [entry,previous] of [
    [{date,alias:'new',periods:[4]}],
    [{date,until:otherDate,alias:'new',periods:[4]}],
    [{date,alias:today.email,periods:[5],id:today.id},today],
    [{date:otherDate,alias:past.email,periods:[5],id:past.id},past],
    [{id:past.id,cancel:true},past],
    [{ids:[today.id,past.id],cancel:true},[today,past]],
  ]) assert.throws(()=>attempt(entry,previous),/Past absence reports/);
  if(action==='report') {
    assert.throws(()=>attempt({id:past.id,generalNote:'Changed'},past),/Past absence reports/);
    assert.throws(()=>attempt({id:past.id,instructions:{generalNote:'',staffId:'source',lessons:[],withdraw:[]}},past),
      /Past absence reports/);
  }
  assert.deepEqual(readRoster(sql).absenceCalendar,before);
  assert.equal(call(teacher,'report',newRequest).applied,original.applied);
  assert.equal(call(admin,'state').revision,1);
  attempt({date:otherDate,alias:today.email,id:today.id,periods:[5]},today);
  const changed=readRoster(sql).absenceCalendar.find(row=>row.id===today.id);
  assert.equal(changed.by,today.by);
  assert.equal(changed.at,today.at);
  assert.equal(changed.editedBy,admin.email);
  assert.equal(changed.editedAt,new Date(now).toISOString());
});

for (const action of ['report','save']) test(action+' changes relief choice without reviving removed instructions or changing confirmed duties',t=>{
  const {call,sql,reports,seed}=fixture(t,2);
  const old={...reports[0],generalNote:'Private',periods:[1,2],
    plan:[{period:1,lessonId:'first',staffId:'peer',text:'First'},{period:2,lessonId:'second',text:'Second'}]};
  seed.days[date].absences=[{staff:'source',id:'confirmed',periods:'1'}];
  writeRoster(sql,{...seed,absenceCalendar:[old]});
  const edit=(revision,before,periods,reliefRequired)=>{
    const absenceEntry={id:before.id,alias:before.email,date,periods,reliefRequired};
    return call(duty,action,{revision,requestId:crypto.randomUUID(),
      ...(action==='report'?{absenceEntry,before}:{data:{absenceEntry}})});
  };
  edit(0,old,[2],true);
  const [short]=readRoster(sql).absenceCalendar;
  assert.deepEqual(short.plan,[old.plan[1]]);
  edit(1,short,[2],false);
  const [none]=readRoster(sql).absenceCalendar;
  assert.equal(none.reliefRequired,false);
  assert.equal(none.plan,undefined);
  assert.equal(none.generalNote,old.generalNote);
  if (action==='report') assert.throws(()=>edit(2,short,[2],true),{status:409});
  edit(2,none,[1,2],true);
  const final=readRoster(sql);
  assert.equal(final.absenceCalendar[0].reliefRequired,undefined);
  assert.equal(final.absenceCalendar[0].plan,undefined);
  assert.deepEqual(final.days[date].absences,seed.days[date].absences);
  assert.deepEqual(final.published,seed.published);
});

test('a stale receipt reports later changes only to its author and never supplies private content',t=>{
  const {call}=fixture(t,2);
  const request=add(teacher);
  const {rows}=call(teacher,'report',request);
  const before=rows.at(-1), pending=request.requestId;
  call(duty,'report',{revision:1,requestId:crypto.randomUUID(),before,
    absenceEntry:{id:before.id,generalNote:'Private instruction'}});
  const result=call(teacher,'report-receipts',{pending});
  assert.equal(result.matched,1);
  assert.equal(result.changed,true);
  assert.doesNotMatch(JSON.stringify(result),/Private|@gsps|payload/);
  assert.equal(call(admin,'report-receipts',{pending}).matched,null);
  assert.throws(()=>call(teacher,'report',request),{status:409});
});

test('a clock report with a retired reason retains its snapshot but no invented reporter or transferable private detail',t=>{
  const {call,sql,seed}=fixture(t,0);
  const row={date,id:'legacy',email:teacher.email,start:'08:00',end:'09:00',
    typeId:'leave',typeLabel:'Former label',otherReason:'Private',generalNote:'Teacher note'};
  const rules=[{id:'leave',active:false,label:'Retired'},{id:'active',label:'Active',allowSelectAll:true}];
  writeRoster(sql,{...seed,absenceTypes:rules,absenceCalendar:[row]});
  const input={date,id:row.id,alias:teacher.email,start:'08:00',end:'08:30',reliefRequired:false};
  const report=(revision,before,absenceEntry)=>call(admin,'report',{revision,before,absenceEntry,requestId:crypto.randomUUID()});
  const [saved]=report(0,row,input).rows;
  assert.equal(saved.by,undefined);
  assert.equal(saved.at,undefined);
  assert.equal(saved.editedBy,admin.email);
  assert.equal(saved.typeLabel,row.typeLabel);
  assert.equal(saved.otherReason,row.otherReason);
  assert.equal(saved.reliefRequired,false);
  assert.throws(()=>report(1,saved,{...input,date:otherDate}),/current absence type/);
  const [moved]=report(1,saved,{...input,typeId:'active',alias:'newteacher'}).rows;
  assert.equal(moved.reliefRequired,false);
  assert.equal(moved.generalNote,undefined);
  assert.equal(moved.otherReason,undefined);
});

test('a large multilingual receipt is refused before a partial save, then smaller submissions replay once',t=>{
  const f=fixture(t,512);
  const dates=Array.from({length:366},(_,i)=>new Date(Date.parse('2098-01-01')+i*86400000).toISOString().slice(0,10));
  const batch=(days,revision)=>({requestId:crypto.randomUUID(),revision,absenceEntry:{
    alias:'teacher',date:days[0],until:days.at(-1),periods:[3],otherReason:'私'.repeat(250),
    generalNotes:days.map(date=>({date,email:teacher.email,text:'課'.repeat(1000)})),
  }});
  const request=batch(dates,0);
  const json=JSON.stringify([0,request.absenceEntry,null]);
  assert.ok(json.length<524288 && Buffer.byteLength(json)<1500000);
  const check=()=>f.call(teacher,'report',request);
  for (let attempt=0;attempt<2;attempt++)
    assert.throws(check,e=>e.status===413 && /Nothing was saved.*teacher.*date/.test(e.message));
  indexed(f,512);
  assert.deepEqual(readRoster(f.sql).absenceCalendar,f.reports);
  assert.equal(f.sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")[0].revision,0);
  assert.equal(f.sql.exec("SELECT COUNT(*) AS n FROM suite_history WHERE module='roster'")[0].n,0);
  for (const [revision,days] of [dates.slice(0,183),dates.slice(183)].entries()) {
    const smaller=batch(days,revision);
    const saved=f.call(teacher,'report',smaller);
    assert.equal(saved.applied,revision+1);
    assert.equal(f.call(teacher,'report',smaller).applied,saved.applied);
    assert.equal(saved.rows.find(r=>r.date===days[0]).generalNote,'課'.repeat(1000));
  }
  indexed(f,878);
  const receipts=f.sql.exec('SELECT payload FROM roster_report_receipts');
  assert.equal(receipts.length,2);
  assert.ok(receipts.every(r=>Buffer.byteLength(r.payload)<=1500000));
});

test('a receipt above today’s byte budget still verifies a previously saved request without another write',t=>{
  const f=fixture(t,0);
  const days=Array.from({length:220},(_,i)=>new Date(Date.parse('2098-01-01')+i*86400000).toISOString().slice(0,10));
  const input={alias:'teacher',date:days[0],until:days.at(-1),periods:[3],otherReason:'私'.repeat(250),
    generalNotes:days.map(date=>({date,email:teacher.email,text:'課'.repeat(1000)}))};
  const request={revision:0,requestId:crypto.randomUUID(),absenceEntry:input};
  const saved=input.generalNotes.map(({date,email,text})=>({email,by:email,date,id:crypto.randomUUID(),
    at:'2097-12-31T23:00:00.000Z',start:'',end:'',periods:[3],otherReason:input.otherReason,generalNote:text}));
  const old=JSON.stringify({payload:JSON.stringify([0,input,null]),expected:saved});
  assert.ok(Buffer.byteLength(old)>1500000);
  writeRoster(f.sql,{...f.seed,absenceCalendar:saved});
  f.sql.exec("UPDATE suite_documents SET revision=1 WHERE module='roster'");
  f.sql.exec("INSERT INTO suite_history VALUES ('roster',1,?,?,?)",teacher.email,Date.now(),'Report absence');
  f.sql.exec('CREATE TABLE IF NOT EXISTS roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER, PRIMARY KEY(actor, request))');
  f.sql.exec('INSERT INTO roster_report_receipts VALUES(?,?,?,1)',teacher.email,request.requestId,old);
  const replay=f.call(teacher,'report',request);
  assert.equal(replay.applied,1);
  assert.equal(replay.revision,1);
  assert.deepEqual(replay.rows,saved);
  assert.equal(f.call(teacher,'report-receipts',{pending:request.requestId}).matched,1);
  assert.equal(f.sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
  assert.throws(()=>f.call(teacher,'report',{...request,absenceEntry:{...input,otherReason:'different'}}),{status:409});
});

test('a full private note supports new, edited and cancelled reports and exact retries on both sides',t=>{
  const {call,sql}=fixture(t,0);
  const first=add(teacher);
  first.absenceEntry.generalNote='課'.repeat(7998)+'📚';
  const submit=(request,revision)=>{
    const result=call(teacher,'report',request);
    assert.equal(result.applied,revision);
    assert.equal(call(teacher,'report',request).applied,revision);
    return result.rows[0];
  };
  const before=submit(first,1);
  assert.equal(before.generalNote,first.absenceEntry.generalNote);
  const note={requestId:crypto.randomUUID(),revision:1,before,
    absenceEntry:{id:before.id,generalNote:'Private'.padEnd(8000,'\n')+'!'}};
  assert.throws(()=>call(teacher,'report',note));
  note.absenceEntry.generalNote='Private'.padEnd(7999,'\n')+'!';
  const changed=submit(note,2);
  assert.equal(changed.generalNote,note.absenceEntry.generalNote);
  const moved=submit({requestId:crypto.randomUUID(),revision:2,before:changed,
    absenceEntry:{id:before.id,date:otherDate,periods:[3],alias:teacher.email}},3);
  assert.equal(moved.generalNote,note.absenceEntry.generalNote);
  assert.equal(submit({requestId:crypto.randomUUID(),revision:3,before:moved,
    absenceEntry:{id:moved.id,cancel:true}},4),undefined);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,4);
});

test('a common omission cannot store new text and follows only the same teacher and date',t=>{
  const {call,sql}=fixture(t,0);
  const create=add(teacher);
  const entry={...create.absenceEntry,instructionsNA:true};
  const note={email:teacher.email,date,text:'Omitted'};
  for (const patch of [{generalNote:'Omitted'},{generalNotes:[note]},{instructionsNA:'yes'},
      {plan:[{...note,period:2,lessonId:'old',staffId:'other'}]}]) {
    assert.throws(()=>call(teacher,'report',{...create,absenceEntry:{...entry,...patch}}));
  }
  const [before]=call(teacher,'report',{...create,absenceEntry:entry}).rows;
  assert.equal(before.instructionsNA,true);
  assert.equal(call(teacher,'report',{...create,absenceEntry:entry}).applied,1);
  assert.doesNotMatch(sql.exec('SELECT payload FROM roster_report_receipts')[0].payload,/Omitted/);
  const [corrected]=call(teacher,'report',{requestId:crypto.randomUUID(),revision:1,before,
    absenceEntry:{...create.absenceEntry,id:before.id,periods:[2,3]}}).rows;
  assert.equal(corrected.instructionsNA,true);
  const [moved]=call(teacher,'report',{requestId:crypto.randomUUID(),revision:2,before:corrected,
    absenceEntry:{...create.absenceEntry,id:before.id,date:otherDate}}).rows;
  assert.equal(moved.instructionsNA,undefined);
});

test('long notes index a short calendar atomically and preserve scope through rollback and replay',t=>{
  const f=fixture(t,0);
  const {db,sql,call,manifest,transaction}=f;
  const other=actor('other');
  const submit=person=>{
    const request=add(person);
    Object.assign(request.absenceEntry,{until:'2099-02-05',generalNote:person.email.padEnd(8000,'學')});
    return ()=>call(person,'report',request);
  };
  const first=submit(teacher), second=submit(other);
  const initial=first();
  assert.equal(initial.rows.length,32);
  assert.equal(manifest().reportCount,undefined);
  db.exec("CREATE TRIGGER fail_index BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(second,/interrupted/);
  assert.deepEqual(manifest().other.absenceCalendar,initial.rows);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
  db.exec('DROP TRIGGER fail_index');
  const latest=second();
  indexed(f,64);
  const all=[...initial.rows,...latest.rows];
  assert.equal(first().applied,1);
  assert.equal(second().applied,2);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,2);
  assert.deepEqual(call(teacher,'start').data.absenceCalendar,initial.rows);
  assert.deepEqual(call(other,'state').data.absenceCalendar,latest.rows);
  assert.deepEqual(call(duty,'state').data.absenceCalendar,all.filter(row=>row.date===date));
  assert.equal(call(actor('outsider'),'state').data.absenceCalendar,undefined);
  assert.deepEqual(call(admin,'state').data.absenceCalendar,all);
  assert.deepEqual(call(power,'state').data.absenceCalendar,all);
  assert.equal(transaction(()=>restoreInlineReports(sql)),64);
  assert.deepEqual(manifest().other.absenceCalendar,all);
  assert.equal(first().applied,1);
  transaction(()=>writeRoster(sql,readRoster(sql)));
  indexed(f,64);
  assert.equal(second().applied,2);
  assert.deepEqual(readRoster(sql).absenceCalendar,all);
});

test('8000 per teacher date overrides the common note and a rejected larger batch has no partial effects',t=>{
  const {call,sql}=fixture(t,0);
  const second=actor('secondteacher');
  const aliases=[teacher.email,second.email];
  function make(text,until) {
    const noteDates=[];
    for (let d=Date.parse(date);d<=Date.parse(until);d+=86400000) noteDates.push(new Date(d).toISOString().slice(0,10));
    const {noteReview}=noteDates.length*aliases.length>366 ? {} :
      call(admin,'arrangements',{date,email:teacher.email,batch:aliases,periods:[2],noteDates});
    return {requestId:crypto.randomUUID(),revision:0,absenceEntry:{
      alias:teacher.email,aliases,periods:[2],date,until,noteReview,
      generalNote:'課'.repeat(8000),generalNotes:[{date,email:second.email,text}]}};
  }
  const individual='📚'.repeat(4000);
  assert.throws(()=>call(admin,'report',make(individual+'!',date)),/general notes/);
  assert.throws(()=>call(admin,'report',make(individual,'2099-08-01')),/366/);
  assert.throws(()=>call(admin,'report',make(individual,'2099-04-01')),{status:413});
  assert.equal(call(admin,'state').revision,0);
  assert.deepEqual(readRoster(sql).absenceCalendar,[]);
  const accepted=make(individual,date);
  const result=call(admin,'report',accepted);
  assert.equal(result.applied,1);
  assert.equal(call(admin,'report',accepted).applied,1);
  assert.equal(result.rows[0].generalNote,'課'.repeat(8000));
  assert.equal(result.rows[1].generalNote,individual);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_report_receipts')[0].n,1);
  assert.equal(call(teacher,'state').data.absenceCalendar[0].generalNote,'課'.repeat(8000));
  assert.equal(call(second,'state').data.absenceCalendar[0].generalNote,individual);
});

for (const count of [0,512]) test('Report hours stay with the chosen periods across bell changes, retries and edits · '+count,async t=>{
  const {preferences,savePreferences}=await import('../server/wa-settings.mjs');
  const {sql,call}=fixture(t,count);
  const entry={...add(teacher),absenceEntry:{alias:teacher.email,date,periods:[16,3,2,0]}};
  const saved=call(teacher,'report',entry);
  const row=saved.rows.at(-1);
  const recorded={0:'07:00 to 07:30',2:'08:00 to 08:30',3:'08:30 to 09:00',16:'15:00 to 15:30'};
  assert.deepEqual(row.periodTimes,recorded);
  const prefs=preferences(sql);
  Object.assign(prefs.timing.periodStarts,{1:'07:40',3:'08:45',4:'09:20',16:'23:50'});
  savePreferences(sql,prefs);
  assert.deepEqual(call(teacher,'report',entry).rows.at(-1),row);
  assert.equal(call(teacher,'report-receipts',{pending:entry.requestId}).matched,1);
  const edit={requestId:crypto.randomUUID(),revision:1,before:row,
    absenceEntry:{id:row.id,date,alias:row.email,periods:[3,4,16]}};
  const changed=call(teacher,'report',edit).rows.at(-1);
  assert.deepEqual(changed.periods,[3,4,16]);
  assert.deepEqual(changed.periodTimes,{3:recorded[3],4:'09:20 to 09:30',16:recorded[16]});
  assert.deepEqual(call(teacher,'report',edit).rows.at(-1),changed);
  const move={...edit,requestId:crypto.randomUUID(),revision:2,before:changed,
    absenceEntry:{...edit.absenceEntry,date:otherDate}};
  const moved=call(teacher,'report',move).rows.find(r=>r.id===row.id);
  assert.deepEqual(moved.periodTimes,{3:'08:45 to 09:20',4:'09:20 to 09:30',16:'23:50 to 24:00'});
  assert.deepEqual(readRoster(sql).absenceCalendar.find(r=>r.id===row.id),moved);
  const cancel={requestId:crypto.randomUUID(),revision:3,before:moved,absenceEntry:{id:row.id,cancel:true}};
  assert.equal(call(teacher,'report',cancel).rows.some(r=>r.id===row.id),false);
  assert.equal(call(teacher,'report',cancel).applied,4);
});

test('Report hours never backfill older periods or convert all day or clock reports',t=>{
  const {call,reports}=fixture(t,1);
  const before=reports[0];
  const saved=call(teacher,'report',{revision:0,requestId:crypto.randomUUID(),before,
    absenceEntry:{id:before.id,date,alias:teacher.email,periods:[1,3]}}).rows[0];
  assert.deepEqual(saved.periodTimes,{3:'08:30 to 09:00'});
  assert.equal(saved.periodTimes[1],undefined);
  const retained=call(teacher,'report',{revision:1,requestId:crypto.randomUUID(),before:saved,
    absenceEntry:{id:saved.id,generalNote:'For the duty officer'}}).rows[0];
  assert.deepEqual(retained.periodTimes,saved.periodTimes);
  for (const [revision,change] of [[2,{start:'07:20',end:'08:30'}],[3,{}]]) {
    const row=call(teacher,'report',{revision,requestId:crypto.randomUUID(),
      absenceEntry:{alias:teacher.email,date:'2099-01-0'+(revision+4),...change}}).rows.at(-1);
    assert.equal(row.periodTimes,undefined);
  }
});

test('Only reviewed current hours can authorise a new report and school settings never rewrite its receipt',async t=>{
  const {preferences,savePreferences}=await import('../server/wa-settings.mjs');
  const {sql,call}=fixture(t,0);
  const request={...add(teacher),reviewedHours:{2:'08:00 to 08:30'}};
  const forged={...request,absenceEntry:{...request.absenceEntry,periodTimes:{2:'05:15 to 05:20'}}};
  assert.throws(()=>call(teacher,'report',forged),/Invalid absence entry/);
  const prefs=preferences(sql);
  prefs.timing.periodStarts[3]='08:40';
  savePreferences(sql,prefs);
  assert.throws(()=>call(teacher,'report',request),e=>e.status===409 && /bell times/.test(e.message));
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,0);
  const accepted={...request,reviewedHours:{2:'08:00 to 08:40'}};
  const [row]=call(teacher,'report',accepted).rows;
  assert.deepEqual(row.periodTimes,accepted.reviewedHours);
  const current=preferences(sql);
  current.timing.periodStarts[3]='08:45';
  savePreferences(sql,current);
  assert.equal(call(teacher,'report',accepted).applied,1);
  assert.deepEqual(call(teacher,'report',accepted).rows[0],row);
  const [receipt]=sql.exec('SELECT payload FROM roster_report_receipts');
  assert.equal(JSON.parse(receipt.payload).payload,JSON.stringify([0,request.absenceEntry,null]));
});

test('Batch period evidence follows each authorised teacher and date without leaking to peers or receipts',t=>{
  const {call}=fixture(t,512);
  const aliases=['first','second'];
  const batch={revision:0,requestId:crypto.randomUUID(),
    absenceEntry:{alias:aliases[0],aliases,date,until:otherDate,periods:[0,16]}};
  const expected={0:'07:00 to 07:30',16:'15:00 to 15:30'};
  const rows=user=>(call(user,'start').data.absenceCalendar || []).filter(r=>r.periodTimes);
  call(admin,'report',batch);
  assert.equal(rows(admin).length,4);
  assert.equal(rows(power).length,4);
  assert.deepEqual(rows(duty).map(r=>r.date),[date,date]);
  const first=rows(actor('first'));
  assert.equal(first.length,2);
  assert.ok(first.every(r=>r.email===actor('first').email));
  for (const row of first) assert.deepEqual(row.periodTimes,expected);
  assert.deepEqual(rows(actor('outsider')),[]);
  assert.doesNotMatch(JSON.stringify(call(admin,'report-receipts',{pending:batch.requestId})),/periodTimes|07:00/);
});
