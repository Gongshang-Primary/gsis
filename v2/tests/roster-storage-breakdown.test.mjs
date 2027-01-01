import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {schedulerArchive} from '../server/roster-operations.mjs';

function school(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  const read=(role='admin',options={})=>schedulerArchive(sql,{role},{kind:'storage',...options});
  return {db,read};
}

test('Storage counts STAPLER revisions by date and version, weekly patterns by import and Unicode by bytes',t=>{
  const {db,read}=school(t);
  db.exec(`
    CREATE TABLE stapler_chunks(day TEXT,version INTEGER,seq INTEGER,content TEXT);
    INSERT INTO stapler_chunks VALUES ('2027-01-01',0,0,'甲'),('2027-01-01',0,1,'x'),
      ('2027-01-01',1,0,'y'),('2027-01-03',0,0,'z');
    CREATE TABLE roster_baseline_parts(id TEXT,seq INTEGER,content TEXT);
    INSERT INTO roster_baseline_parts VALUES ('private',0,'ABC'),('private',1,'DE');
    CREATE TABLE roster_baseline_patterns(id TEXT,seq INTEGER,content TEXT);
    INSERT INTO roster_baseline_patterns VALUES ('private',0,'One'),('private',1,'Two');
    CREATE TABLE suite_roster_data(part TEXT,seq INTEGER,content TEXT);
    INSERT INTO suite_roster_data VALUES ('day/private',0,'A'),('day/private',1,'B'),
      ('run/private',0,'C'),('publish/private',0,'D'),('snapshot/private',0,'E'),
      ('unknown/private',0,'F'),('index',0,'G');
    CREATE TABLE roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER);
    INSERT INTO roster_report_receipts VALUES ('teacher@example.test','private','😀',1);
  `);
  db.exec('PRAGMA query_only=ON');
  const report=read();
  assert.equal(report.kind,'storage');
  assert.equal(report.records,12);
  assert.equal(report.bytes,28);
  const row=key=>report.rows.find(r=>r.key===key);
  assert.deepEqual(row('stapler'),{key:'stapler',records:3,bytes:6});
  assert.deepEqual(row('imports'),{key:'imports',records:1,bytes:5});
  assert.deepEqual(row('patterns'),{key:'patterns',records:1,bytes:6});
  assert.deepEqual(row('days'),{key:'days',records:1,bytes:2});
  assert.deepEqual(row('receipts'),{key:'receipts',records:1,bytes:4});
  assert.doesNotMatch(JSON.stringify(report),/private|2027|ABC|One|teacher|😀|甲/);
});

test('Only administrators can inspect stored payload sizes. Absent tables stay absent',t=>{
  const {db,read}=school(t);
  for (const role of ['user','power']) assert.throws(()=>read(role),{status:403});
  for (const query of [{month:'2027-01'},{before:1}]) assert.throws(()=>read('admin',query));
  assert.deepEqual(read(),{kind:'storage',records:0,bytes:0,rows:[]});
  assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_master').get().n,0);
});

test('Released timetables count publications and the remaining sizes include records with no detail',t=>{
  const {db,read}=school(t);
  db.exec(`
    CREATE TABLE roster_public_timetables(publication TEXT,date TEXT,seq INTEGER,content TEXT);
    INSERT INTO roster_public_timetables VALUES ('first','2027-01-01',0,'AA'),('first','2027-01-01',1,'AB'),
      ('second','2027-01-01',0,'C');
    CREATE TABLE roster_absence_rows(content TEXT);
    INSERT INTO roster_absence_rows VALUES ('D');
    CREATE TABLE roster_personal_links(detail TEXT);
    INSERT INTO roster_personal_links VALUES ('E');
    CREATE TABLE roster_logs(detail TEXT);
    INSERT INTO roster_logs VALUES (NULL);
    CREATE TABLE roster_daily_originals(content TEXT);
    INSERT INTO roster_daily_originals VALUES ('F');
    CREATE TABLE roster_edits(detail TEXT);
    INSERT INTO roster_edits VALUES ('GH');
    CREATE TABLE roster_arrangement_links(detail TEXT);
    INSERT INTO roster_arrangement_links VALUES ('I');
    CREATE TABLE roster_opening_history(detail TEXT);
    INSERT INTO roster_opening_history VALUES ('J');
    PRAGMA query_only=ON;
  `);
  const report=read();
  assert.deepEqual(report.rows.find(row=>row.key==='released'),{key:'released',records:2,bytes:5});
  assert.deepEqual(report.rows.find(row=>row.key==='logs'),{key:'logs',records:1,bytes:0});
  assert.equal(report.records,9);
  assert.equal(report.bytes,12);
});

test('Earlier nullable storage counts unidentified pieces separately without claiming an upload',t=>{
  const {db,read}=school(t);
  db.exec(`
    CREATE TABLE suite_roster_data(part TEXT,seq INTEGER,content TEXT);
    INSERT INTO suite_roster_data VALUES ('day/old',0,NULL);
    CREATE TABLE roster_baseline_parts(id TEXT,seq INTEGER,content TEXT,PRIMARY KEY(id,seq));
    INSERT INTO roster_baseline_parts VALUES (NULL,0,'甲'),(NULL,1,'Y');
    CREATE TABLE roster_baseline_patterns(id TEXT,seq INTEGER,content TEXT,PRIMARY KEY(id,seq));
    INSERT INTO roster_baseline_patterns VALUES (NULL,0,'AB'),('week',0,'Z');
    PRAGMA query_only=ON;
  `);
  assert.deepEqual(read(),{kind:'storage',records:5,bytes:7,rows:[
    {key:'unidentified',records:3,bytes:6},
    {key:'patterns',records:1,bytes:1},
    {key:'days',records:1,bytes:0},
  ]});
});
