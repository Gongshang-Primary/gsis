import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster, noticeRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { reports } from '../server/suite-roster.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { emptyDay, display, publishedCounts, reconcileDuties, schedule } from '../public/suite-roster-policy.js';
import { previewRelief } from '../public/roster-confirm.js';
import { quotaPreview } from '../public/suite-quota.js';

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
  const command = (actor, data, revision = state(actor).revision) =>
    suite.run('roster', 'save', actor, { expectedActor: actor.email, revision, data });
  return { sql, state, save, command };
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

function datedDay() {
  return {
    ...emptyDay(date),
    staff: ['A', 'B', 'C'].map((id) => ({
      id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
    })),
    lessons: [{ id: 'math', subject: 'Math', className: '1P', teachers: ['A'], periods: '1,2,4' }],
    started: '1',
    absences: [{ id: 'existing', staff: 'A', periods: '2' }],
  };
}

test('Only a confirmed, ID matched absence adds unstarted periods once and leaves published duties intact', (t) => {
  const day = datedDay();
  const published = { [date]: display(day) };
  const { sql, state, save, command } = fixture(t, { days: { [date]: day }, published });
  sql.exec("INSERT INTO contact_profiles VALUES('A',?)", JSON.stringify({
    directoryName: 'A different name', email: teacher.email,
  }));
  const power = { ...user('power'), role: 'power' };
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')", power.email);
  const [report] = save(teacher, { date, alias: 'teacher', periods: [0, 1, 2, 4] }).data.absenceCalendar;
  const officer = state(duty);
  const preview = previewRelief(report, day, officer.absenceContacts, officer.periodStarts);
  assert.deepEqual(preview.selected, [0, 4]);
  assert.deepEqual(preview.lessons.map((d) => d.period), [4]);
  assert.equal(state(power).absenceContacts[0].id, undefined);
  assert.equal(state(teacher).absenceContacts, undefined);
  const item = { id: report.id, date, confirmed: true, periods: [0, 4], staffId: 'A' };
  const confirm = (actor, edit = {}) => command(actor, { confirmRelief: { ...item, ...edit } });
  for (const actor of [teacher, power, other]) assert.throws(() => confirm(actor), /assigned SMC/);
  assert.throws(() => confirm(duty, { confirmed: false }), /Confirm one/);
  assert.throws(() => confirm(duty, { date: next }), /assigned SMC/);
  assert.throws(() => confirm(duty, { staffId: 'B' }), /changed/);
  assert.throws(() => confirm(duty, { periods: [0, 1, 2, 4] }), /changed/);
  assert.throws(() => command(duty, { confirmRelief: item, days: {} }), /Confirm one/);
  assert.throws(() => command(duty, { confirmRelief: item }, 0), { status: 409 });
  assert.deepEqual(readRoster(sql).days[date], day);
  const result = confirm(duty);
  const draft = result.data.days[date];
  assert.deepEqual(draft.absences.map((r) => r.periods), ['2', '0,4']);
  assert.deepEqual(schedule(draft).demands.map((d) => d.period), [2, 4]);
  assert.deepEqual(result.data.published, published);
  assert.deepEqual(draft.assignments, []);
  assert.throws(() => confirm(duty), /No new unstarted/);
  const [audit] = sql.exec('SELECT * FROM suite_history WHERE revision=2');
  assert.equal(audit.actor, duty.email);
  assert.ok(audit.action.includes(report.id) && audit.action.includes('P0, P4'));
  save(teacher, { id: report.id, cancel: true });
  assert.deepEqual(readRoster(sql).days[date], draft);
  const id = draft.absences.at(-1).id;
  command(teacher, { releaseAbsence: { date, id, periods: [4], confirmed: true } });
  assert.deepEqual(readRoster(sql).days[date].absences.map((r) => r.periods), ['2', '0']);
});

test('Confirmation rejects ambiguous, inactive, detached, suspended and expired timetable links', (t) => {
  const day = datedDay();
  const { sql, state, save, command } = fixture(t, { days: { [date]: day } });
  const [report] = save(teacher, { date, alias: 'teacher', periods: [4] }).data.absenceCalendar;
  const attempt = () => command({ ...user('admin'), role: 'admin' }, {
    confirmRelief: { id: report.id, date, staffId: 'A', periods: [4], confirmed: true },
  });
  const contact = (id, status, email = teacher.email) => sql.exec(
    'INSERT OR REPLACE INTO contact_profiles VALUES(?,?)', id,
    JSON.stringify({ directoryName: 'Teacher A', email, directoryStatus: status }));
  contact('A', 'Inactive');
  assert.throws(attempt, /One active/);
  contact('Z', 'Active');
  assert.throws(attempt, /No linked/);
  contact('A', 'Active', teacher.email.toUpperCase());
  assert.throws(attempt, /One active/);
  const check = (d, now) => previewRelief(report, d, [{ id: 'A', email: teacher.email }], state(duty).periodStarts, now);
  assert.throws(() => check(undefined), /No active timetable/);
  assert.throws(() => check({ ...day, schoolDay: false }), /No active timetable/);
  assert.throws(() => check({ ...day, lessons: [{ ...day.lessons[0], suspended: true }] }), /No active timetable/);
  assert.throws(() => check(day, Date.parse(date + 'T09:00:00+08:00')), /unstarted/);
  contact('Z', 'Inactive');
  contact('A', 'Active');
  assert.equal(attempt().data.days[date].absences.length, 2);
});

test('Weekly quota counts the latest visible duties once. Same totals can hide changed periods.', (t) => {
  const day = datedDay();
  day.assignments = [{ demandId: 'math_2:A', staffId: 'B', origin: 'manual' }];
  const current = display(day);
  const { state } = fixture(t, { days: { [date]: day }, published: { [date]: current },
    visibility: { [date]: true }, archive: [
      { id: crypto.randomUUID(), date, rows: current }, { id: crypto.randomUUID(), date, rows: current },
    ] });
  const history = state(duty).quotaInputs.weeklyGivenByDate;
  assert.deepEqual(history[date], { B: 1 });
  const quotas = [{ id: 'B', name: 'Teacher B', quota: 6 }];
  assert.equal(quotaPreview(quotas, day, history).entries[0].opening, '6');
  assert.equal(quotaPreview(quotas, { ...day, date: next }, history).entries[0].opening, '5');
  assert.equal(publishedCounts([...current, ...current]), null);
  assert.equal(publishedCounts([{ cover: 'Teacher B', period: 2 }]), null);
  assert.equal(reconcileDuties(current, current)('B').comparison, 'Matches');
  const moved = current.map((r) => ({ ...r, period: 4 }));
  assert.deepEqual(reconcileDuties(moved, current)('B'), { comparison: 'Draft differs', published: 1 });
  assert.equal(reconcileDuties(current, undefined)('B').comparison, 'Unpublished');
});
