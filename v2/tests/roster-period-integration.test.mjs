import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster, noticeRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { reports } from '../server/suite-roster.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const next = '2099-01-06';
const user = (alias) => ({ email: alias + '@gsps.edu.sg', role: 'user' });
const teacher = user('teacher');
const other = user('other');
const duty = user('duty');

function fixture(t, data) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const settings = preferences(sql);
  settings.timing.periodStarts[2] = '08:10';
  sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES (1,?)', JSON.stringify(settings));
  writeRoster(sql, { onDuty: { [date]: [duty.email] }, ...data });
  const state = (actor) => suite.run('roster', 'state', actor);
  const save = (actor, absenceEntry, revision = state(actor).revision) =>
    suite.run('roster', 'save', actor, {
      expectedActor: actor.email, revision, data: { absenceEntry },
    });
  return { sql, state, save };
}

test('Configured period boundaries, scoped reads and revision checks survive period report reloads', (t) => {
  const { sql, state, save } = fixture(t, {
    absenceCalendar: [{
      id: crypto.randomUUID(), email: teacher.email, date: next, start: '08:00', end: '08:10',
      at: new Date().toISOString(), by: teacher.email,
    }],
  });
  const request = { alias: 'teacher', date, until: next, periods: [0, 2, 16] };
  assert.equal(state(teacher).periodStarts[2], '08:10');
  const saved = save(teacher, request);
  assert.equal(saved.periodStarts[2], '08:10');
  assert.equal(saved.revision, 1);
  const rows = state(teacher).data.absenceCalendar;
  assert.deepEqual(rows, readRoster(sql).absenceCalendar);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter((r) => r.periods).map((r) => r.periods), [[0, 2, 16], [0, 2, 16]]);
  assert.equal(state(other).data.absenceCalendar, undefined);
  const [visible] = state(duty).data.absenceCalendar;
  assert.deepEqual(state(duty).data.absenceCalendar, [rows.find((r) => r.date === date)]);
  const cancel = { id: visible.id, cancel: true };
  assert.throws(() => save(other, cancel));
  assert.throws(() => save(teacher, cancel, 0), { status: 409 });
  assert.throws(() => save(teacher, { ...request, periods: [1, 2] }));
  assert.deepEqual(readRoster(sql).absenceCalendar, rows);
  save(duty, cancel);
  assert.deepEqual(readRoster(sql).absenceCalendar, rows.filter((r) => r.date === next));
  assert.equal(state(teacher).revision, 2);
});

test('A conflict on the last day rejects the whole period range and leaves no partial audit', (t) => {
  const { sql, save, state } = fixture(t, {});
  save(teacher, { alias: 'teacher', date: next, periods: [4] });
  const before = readRoster(sql);
  assert.throws(() => save(teacher, { alias: 'teacher', date, until: next, periods: [1, 4] }));
  assert.deepEqual(readRoster(sql), before);
  assert.equal(state(teacher).revision, 1);
  assert.equal(sql.exec('SELECT * FROM suite_history').length, 1);
  assert.throws(() => save(duty, { alias: 'teacher', date, until: next, periods: [5] }));
  assert.deepEqual(readRoster(sql), before);
});

test('Calendar periods do not replace timetable cover, leak into reports or change a publication', (t) => {
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C'].map((id) => ({
    id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
  }));
  day.lessons = [{ id: 'lesson', subject: 'Math', className: '1P', teachers: ['A'], periods: '1-5' }];
  day.absences = [{ id: 'cover', staff: 'A', periods: '2,4' }];
  const published = { [date]: display(day) };
  const { sql, save } = fixture(t, { days: { [date]: day }, published, visibility: { [date]: true } });
  const receipt = save(teacher, { alias: 'teacher', date, periods: [1, 3, 5] });
  const [entry] = receipt.data.absenceCalendar;
  assert.equal(noticeRoster(sql, date, date).absenceCalendar, undefined);
  assert.equal(runScheduledDraft(sql, Date.parse(date + 'T06:29:00+08:00')), true);
  const allocated = readRoster(sql);
  assert.deepEqual(allocated.absenceCalendar, [entry]);
  assert.deepEqual(allocated.published, published);
  assert.deepEqual(display(allocated.days[date]).map((r) => r.period), [2, 4]);
  assert.equal(allocated.days[date].assignments.length, 2);
  const [report] = reports(allocated);
  assert.match(report.text, /^2 \| 1P \| Math/m);
  assert.match(report.text, /^4 \| 1P \| Math/m);
  assert.doesNotMatch(report.text, /@gsps|^[135] \| 1P \| Math/m);
  save(teacher, { id: entry.id, cancel: true });
  assert.deepEqual(readRoster(sql), { ...allocated, absenceCalendar: [] });
});
