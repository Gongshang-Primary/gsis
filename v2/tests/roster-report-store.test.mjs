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
  assert.equal(changed.by,duty.email);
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
