import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { display, emptyDay, run } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const smc = { email: 'duty.smc@gsps.edu.sg', role: 'user' };
const staff = { email: 'teacher@gsps.edu.sg', role: 'user' };
const stamp = () => new Date().toISOString();

function fixture(t, legacy = false) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C'].map((id) => ({
    id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
  }));
  day.lessons = [{ id: 'lesson', subject: 'Math', className: '1P', teachers: ['A'], periods: '2,4' }];
  day.absences = [{ id: 'absence', staff: 'A', periods: '2,4', note: 'Personal note' }];
  const base = { onDuty: { [date]: [smc.email] }, days: { [date]: day }, archive: [], published: {}, visibility: {} };
  if (legacy) publish(base);
  writeRoster(sql, base);
  const state = (user = staff) => suite.run('roster', 'state', user);
  const save = (user, edit) => {
    const { revision, data } = state(user);
    edit(data);
    return suite.run('roster', 'save', user, { revision, expectedActor: user.email, data });
  };
  return { state, save, sql };
}

function auto(data, mode = 'auto') {
  const { day, report } = run(data.days[date], crypto.randomUUID(), mode, stamp());
  data.days[date] = day;
  data.runs.push(report);
}

function publish(data, visible = true) {
  const rows = display(data.days[date]);
  data.archive.push({ id: crypto.randomUUID(), at: stamp(), date, rows });
  data.published[date] = rows;
  data.visibility[date] = visible;
}

function reassign(data) {
  const a = data.days[date].assignments[0];
  a.staffId = a.staffId === 'B' ? 'C' : 'B';
  a.origin = 'smc';
  a.by = 'forged actor';
  a.overrideReason = 'Class continuity';
}

test('Only published decisions show selection evidence and authenticated overrides', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  save(smc, reassign);
  save(smc, (data) => auto(data, 'fill-only'));
  assert.deepEqual(state().allocationLogs, []);
  const published = save(admin, publish);
  const [log] = state().allocationLogs;
  assert.deepEqual(published.allocationLogs, [log]);
  assert.match(log.text, /P2 \| 1P \| Math/);
  assert.match(log.text, /Remaining R 6/);
  assert.match(log.text, /tie with next candidate decided by staff ID/);
  assert.match(log.text, /Manual override by duty\.smc \| revision 2/);
  assert.match(log.text, /Teacher [BC] \(automatic\) → Teacher [BC] \(smc\) \| Reason: Class continuity/);
  assert.match(log.text, /Published by admin \| revision 4/);
  assert.doesNotMatch(log.text, /@|Personal note|Teacher A|forged actor|annualPercent/);
  assert.equal(state().data.runs, undefined);
  save(smc, (data) => { data.days[date].assignments[0].overrideReason = 'New draft only'; });
  assert.deepEqual(state().allocationLogs, [log]);
  save(smc, publish);
  const logs = state().allocationLogs;
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[1], log);
  assert.match(logs[0].text, /New draft only/);
  save(smc, (data) => { data.visibility[date] = false; });
  assert.deepEqual(state().allocationLogs, []);
  save(smc, (data) => { data.visibility[date] = true; });
  assert.deepEqual(state().allocationLogs, logs);
});

test('A hidden publication is never exposed retroactively or accepted for a Drive receipt', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  const hidden = save(smc, (data) => publish(data, false)).data.archive[0].id;
  save(smc, publish);
  const [log] = state().allocationLogs;
  assert.equal(state().allocationLogs.length, 1);
  assert.notEqual(log.id, hidden);
  assert.throws(() => save(smc, (data) => { data.allocationFolderId = 'folder123'; }));
  save(admin, (data) => { data.allocationFolderId = 'folder123'; });
  const receipt = (id) => (data) => {
    data.allocationDrive = { [id]: { at: stamp(), by: admin.email, file: 'file123' } };
  };
  assert.throws(() => save(admin, receipt(hidden)), /staff visible/);
  save(smc, publish);
  save(admin, receipt(log.id));
  assert.equal(state().allocationFolderId, 'folder123');
  assert.equal(state().allocationLogs[1].file, 'file123');
  assert.equal(state().data.allocationDrive, undefined);
  assert.throws(() => save(admin, (data) => { delete data.allocationDrive; }), /permanent/);
});

test('Clearing an automatic duty records the officer and reason without storing a client command', (t) => {
  const { state, save } = fixture(t);
  save(smc, auto);
  const clear = (reason) => (data) => {
    const { demandId } = data.days[date].assignments.shift();
    data.overrideClear = { date, demandId, reason };
  };
  assert.throws(() => save(smc, clear('Contact 1234 5678')), /phone/);
  const result = save(smc, clear('Cover no longer needed'));
  assert.equal(result.data.overrideClear, undefined);
  save(smc, publish);
  assert.match(state().allocationLogs[0].text,
    /Manual override by duty\.smc .*Teacher [BC] \(automatic\) → Unfilled .*Cover no longer needed/);
});

test('Legacy logs disclose missing evidence and fabricated winners or private reasons are rejected', (t) => {
  const { state, save } = fixture(t, true);
  const [legacy] = state().allocationLogs;
  assert.match(legacy.text, /Limited evidence/);
  assert.throws(() => save(smc, (data) => {
    auto(data);
    data.runs[0].selections[0].why = 'Invented';
  }), /Run does not match/);
  save(smc, auto);
  assert.throws(() => save(smc, (data) => {
    reassign(data);
    data.days[date].assignments[0].overrideReason = staff.email;
  }), /without email/);
  save(smc, publish);
  assert.deepEqual(state().allocationLogs[1], legacy);
});

test('Duty name comes from the unique contact at edit time, separate from publication', t=>{
  const {sql,state,save}=fixture(t);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','duty',JSON.stringify({
    directoryName:'Alex Tan',email:smc.email.toUpperCase(),mobile:'91234567'}));
  save(smc,auto);
  save(smc,reassign);
  sql.exec('UPDATE contact_profiles SET data=?',JSON.stringify({directoryName:'New person',email:smc.email}));
  assert.deepEqual(state().allocationLogs,[]);
  save(admin,publish);
  const {text}=state().allocationLogs[0];
  assert.match(text,/Manual override by Alex Tan \(SMC duty\) \| revision 2/);
  assert.match(text,/Published by admin/);
  assert.doesNotMatch(text,/New person|@|91234567|forged actor|Personal note/);
});

test('Ambiguous contacts retain account evidence without guessing a name', t=>{
  const {sql,state,save}=fixture(t);
  for (const name of ['Person One','Person Two'])
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',name,JSON.stringify({directoryName:name,email:smc.email}));
  save(smc,auto);
  save(smc,reassign);
  save(admin,publish);
  const {text}=state().allocationLogs[0];
  assert.match(text,/Manual override by duty\.smc/);
  assert.doesNotMatch(text,/Person One|Person Two|SMC duty/);
});

test('Prompt follows configured layer and preference order without copying user records', async()=>{
  const {allocationPrompt}=await import('../public/roster-tools.js');
  const day=emptyDay(date);
  day.policy.layers[0].preferences=['levelMatch','rotation'];
  day.policy.layers[0].maxRelief=7;
  day.policy.noReliefSubjects=[{value:'SCI*',type:'wildcard'}];
  day.policy.private='never include';
  const text=allocationPrompt(day.policy);
  assert.match(text,/1\. Daily ad hoc.*7 relief.*level match.*rotation/i);
  assert.match(text,/SCI\*/);
  assert.match(text,/manual/i);
  assert.match(text,/peer/i);
  assert.match(text,/missing evidence/i);
  assert.doesNotMatch(text,/never include|@gsps|Teacher A/);
});
