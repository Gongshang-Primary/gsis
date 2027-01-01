import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { recordAbsenceAccounts } from '../server/roster-arrangement-links.mjs';
import { appendDraft, readRoster, reportIndex, writeRoster } from '../server/suite-roster-storage.mjs';
import { dashboard, view } from '../server/suite-roster.mjs';
import { carryAcknowledgements } from '../server/suite-roster-ack.mjs';
import { allocationView } from '../server/roster-allocation-log.mjs';
import { exchangeAction, exchangeView } from '../server/roster-exchange.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { display, emptyDay } from '../public/suite-roster-policy.js';

const visible = '2099-01-05', duty = '2099-01-06', withheld = '2099-01-07', old = '2000-01-03';
const actor = (name, role = 'user') => ({ email: name + '@gsps.edu.sg', role });
const absent = actor('absent'), cover = actor('cover'), officer = actor('duty');
const manager = actor('power', 'power'), admin = actor('admin', 'admin');
const directory = [{id:'A', ...absent}, {id:'B', ...cover}];

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const reads = [];
  const sql = {
    exec(query, ...bindings) {
      const rows = db.prepare(query).all(...bindings);
      if (query.startsWith('SELECT part,seq,content FROM suite_roster_data')) {
        assert.ok(bindings.length <= 80);
        for (const row of rows) reads.push(row.part);
      }
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg' });
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')", manager.email);
  for (const { id, email } of directory)
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', id, JSON.stringify({ directoryName:id, email }));
  return { sql, reads, state: user => suite.run('roster', 'state', user) };
}

function day(date, away = false) {
  const d = emptyDay(date);
  d.staff = directory.map(({ id }) => ({ id, name:id, available:'1-16', group:'EO', quota:4 }));
  d.lessons = [{id:'lesson', subject:'Math', className:'1A', teachers:['A'], periods:'2'}];
  if (away) {
    d.absences = [{ id:'away', staff:'A', periods:'2' }];
    d.assignments = [{demandId:display(d)[0].id, staffId:'B', origin:'automatic'}];
  }
  return d;
}

function school(sql) {
  const days = { [visible]:day(visible, true), [duty]:day(duty), [withheld]:day(withheld), [old]:day(old, true) };
  const published = { [visible]:display(days[visible]), [duty]:[], [withheld]:[] };
  const data = {
    days, published, visibility:{[visible]:true}, onDuty:{[duty]:[officer.email]},
    archive:[visible, visible, duty, withheld].map((date, i) => ({ date, id:'pub'+i, rows:published[date] })),
    runs:[visible, duty, withheld].map((date, i) => ({date, id:'draft'+i, text:date})),
    customInstructions:[{ id:'one', enabled:true, levels:[1], classes:['1A'], periods:[2], text:'Meet in the hall' }],
  };
  recordAbsenceAccounts(sql,{},data);
  carryAcknowledgements(sql, {}, data);
  data.customInstructions[0].text = 'Draft only';
  const [{id}] = exchangeView(data, directory, absent, defaultPeriodStarts)[visible].blocks;
  const noted = exchangeAction(data, directory, absent,
    { date:visible, id, action:'instruct', text:'Check the worksheet' }, defaultPeriodStarts,Date.now(),undefined,sql);
  // Direct instructions require attribution to their authenticated save.
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)",
    noted.exchange.notes[0].senderRevision,absent.email,Date.now(),'Save');
  writeRoster(sql, noted);
  return noted;
}

test('Scoped states match full projections for staff, SMC and managers including publication evidence', t => {
  const { sql, state, reads } = fixture(t);
  const data = school(sql);
  const results = new Map();
  for (const user of [cover, absent, officer, manager, admin]) {
    reads.length = 0;
    const result = state(user);
    results.set(user, result);
    assert.deepEqual(result.data, view(data, user));
    assert.deepEqual(result.rosterSummary, dashboard(data, user));
    assert.deepEqual(result.exchange, exchangeView(data, directory, user, defaultPeriodStarts,Date.now(),undefined,sql));
    assert.deepEqual(result.allocationLogs, allocationView(sql, data).allocationLogs);
    if (user.role === 'user') {
      assert.ok(!reads.includes('day/' + withheld));
      assert.ok(!reads.includes('day/' + old));
      assert.ok(!reads.includes('snapshot/pub3'));
      assert.deepEqual(reads.filter(s => s.startsWith('run/')), user === officer ? ['run/draft1'] : []);
    }
  }
  assert.deepEqual(results.get(absent).timetableAbsences.map(r => r.date), [visible]);
  assert.equal(results.get(cover).waDuties[visible].periods[0].instruction,
    'A · Check the worksheet\nSMC · Meet in the hall');
  assert.deepEqual(results.get(cover).data.published[withheld], undefined);
  assert.equal(results.get(officer).quotaInputs.weeklyGivenByDate[withheld], null);
  assert.deepEqual(results.get(officer).data.archive.map(a => a.id), ['pub2']);
  assert.equal(results.get(manager).rosterSummary[withheld].missingDuty, true);
  assert.equal(results.get(absent).rosterSummary[withheld], undefined);
});

test('Legacy manifests retain staff instructions, archives and all relevant runs until the next full save', t => {
  const { sql, state } = fixture(t);
  const data = school(sql);
  const before = [cover, absent, officer, manager].map(state);
  const [chunk] = sql.exec("SELECT content FROM suite_roster_data WHERE part='index'");
  const index = JSON.parse(chunk.content);
  delete index.noticeIndex.absenceDates;
  delete index.noticeIndex.archiveDates;
  for (const manifest of [index, {...index, noticeIndex:undefined}]) {
    sql.exec("UPDATE suite_roster_data SET content=? WHERE part='index'", JSON.stringify(manifest));
    assert.deepEqual([cover, absent, officer, manager].map(state), before);
    assert.deepEqual(readRoster(sql), data);
  }
  writeRoster(sql, data);
  assert.deepEqual([cover, absent, officer, manager].map(state), before);
});

test('Report receipts and scheduled draft changes keep scope indexes current without losing historical runs', t => {
  const { sql, state } = fixture(t);
  school(sql);
  const entries = [{ id:'notice', email:absent.email, date:visible, periods:[3] }];
  reportIndex(sql).save(entries);
  recordAbsenceAccounts(sql,{},{days:{[withheld]:day(withheld,true)}});
  appendDraft(sql, day(withheld, true), {date:withheld, id:'add'});
  assert.deepEqual(state(absent).timetableAbsences.map(r => r.date), [visible, withheld]);
  appendDraft(sql, day(withheld), {date:withheld, id:'remove'});
  appendDraft(sql, day(duty), {date:duty, id:'duty'});
  assert.deepEqual(Object.keys(readRoster(sql, absent).days), [visible]);
  assert.deepEqual(state(officer).data.runs.map(r => r.id), ['draft1', 'duty']);
  assert.deepEqual(readRoster(sql).absenceCalendar, entries);
  assert.equal(readRoster(sql).runs.length, 6);
});

test('Large publication lists stay ordered across bounded SQL reads and detect missing chunks', t => {
  const {sql} = fixture(t);
  const dates = Array.from({length:115}, (_, i) =>
    new Date(Date.parse(visible) + i * 86400000).toISOString().slice(0, 10));
  const published = Object.fromEntries(dates.map(d => [d, []]));
  const visibility = Object.fromEntries(dates.map(d => [d, true]));
  const archive = dates.map(date => ({date, id:date, rows:[]}));
  archive.at(-1).text = '📅'.repeat(77777);
  writeRoster(sql, {published, visibility, archive});
  assert.deepEqual(readRoster(sql, cover), readRoster(sql));
  sql.exec('DELETE FROM suite_roster_data WHERE part=? AND seq=0', 'snapshot/' + dates.at(-1));
  assert.throws(() => readRoster(sql, cover), /Missing Roster chunk/);
});

test('Morning state reads skip unrelated timetables and archived reports at school scale', t => {
  const { sql, reads, state } = fixture(t);
  const staff = Array.from({length:180}, (_,i) =>
    ({id:'T'+i, name:'Teacher '+i, group:'EO', quota:4, available:'1-16'}));
  const lessons = staff.flatMap(({ id }) => [2,4,6,8].map(period =>
    ({id:id+'_'+period, teachers:[id], periods:String(period), subject:'Math', className:'1A'})));
  const days = {}, runs = [];
  for (let i = 0; i < 60; i++) {
    const date = new Date(Date.parse(visible) + i * 86400000).toISOString().slice(0, 10);
    days[date] = {...emptyDay(date), staff, lessons};
    for (let j = 0; j < 4; j++) runs.push({id:date+'_'+j, date, text:'x'.repeat(32000)});
  }
  writeRoster(sql, {days, runs, onDuty:{[duty]:[officer.email]}});
  const sizes = new Map(sql.exec('SELECT part, SUM(length(CAST(content AS BLOB))) AS size FROM suite_roster_data GROUP BY part')
    .map(row => [row.part, row.size]));
  function measure(user) {
    reads.length = 0;
    const start = performance.now();
    state(user);
    const elapsed = performance.now() - start;
    const bytes = [...new Set(reads)].reduce((total, key) => total + sizes.get(key), 0);
    t.diagnostic(user.email.split('@')[0] + ' read ' + bytes + ' bytes in ' + elapsed.toFixed(1) + ' ms');
    return bytes;
  }
  const total = [...sizes.values()].reduce((sum, n) => sum + n, 0);
  assert.ok(measure(cover) < total / 100);
  assert.deepEqual(reads, ['index']);
  assert.ok(measure(officer) < total / 20);
  assert.equal(reads.filter(key => key.startsWith('day/')).length, 1);
  assert.equal(reads.filter(key => key.startsWith('run/')).length, 4);
});
