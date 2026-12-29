import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setupDispatch, changeNotices } from '../server/wa.mjs';
import { dutyOrigins, rosterWarnings } from '../server/suite-roster-ack.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { dashboard } from '../server/suite-roster.mjs';
import { rosterNotices } from '../server/wa-roster.mjs';

const date = '2027-01-04';
const now = (time) => Date.parse(date + 'T' + time + ':00+08:00');
const duty = { role: 'user', email: 'duty@gsps.edu.sg' };
const admin = { role: 'admin', email: 'admin@gsps.edu.sg' };
const power = { role: 'power', email: 'power@gsps.edu.sg' };
const viewer = { role: 'user', email: 'viewer@gsps.edu.sg' };
const lesson = { className: '1A', subject: 'PE', venue: 'A', period: 2 };
const rows = [
  { ...lesson, id: '1', coverStaffId: 'A', cover: 'Ann' },
  { ...lesson, id: '2', period: 3, coverStaffId: 'A', cover: 'Ann' },
  { ...lesson, id: '3', className: '2B', coverStaffId: 'B', cover: 'Bob' },
];
const initial = {
  days: { [date]: { lessons: [lesson] } },
  onDuty: { [date]: [duty.email] },
  visibility: { [date]: true },
  published: { [date]: rows },
  archive: [{ date, rows, id: 'r1', at: new Date(now('07:00')).toISOString() }],
};
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  let previous = {};
  const save = (data) => {
    writeRoster(sql, data);
    changeNotices(sql, 'roster', data, previous, admin.email, 1);
    previous = data;
  };
  save(initial);
  const publish = (id, rows, visible = true) => {
    save({
      ...initial,
      visibility: { [date]: visible },
      published: { [date]: rows },
      archive: [...previous.archive, { id, date, rows, at: new Date(now('07:48')).toISOString() }],
    });
    return previous;
  };
  const acknowledgements = (id) =>
    sql
      .exec('SELECT staff,at FROM wa_ack WHERE publication=? ORDER BY staff', id)
      .map((r) => [r.staff, r.at]);
  const acknowledge = (id, staff) => sql.exec('INSERT INTO wa_ack VALUES(?,?,?)', id, staff, 123);
  return { sql, publish, acknowledgements, acknowledge };
}

test('Only unchanged daily duties keep their acknowledgement across visible revisions, including when dispatch is disabled', (t) => {
  const { publish, acknowledge, acknowledgements } = fixture(t);
  acknowledge('r1', 'A');
  acknowledge('r1', 'B');
  publish('r2', [
    { ...rows[2], venue: 'B' },
    rows[1],
    { ...rows[0], id: 'renumbered', cover: 'New name' },
  ]);
  assert.deepEqual(acknowledgements('r2'), [['A', 123]]);
  publish('r3', [rows[0], rows[2]]);
  assert.deepEqual(acknowledgements('r3'), []);
  publish('r4', rows);
  assert.deepEqual(acknowledgements('r4'), []);
  assert.deepEqual(acknowledgements('r1'), [
    ['A', 123],
    ['B', 123],
  ]);
});
test('Hidden revisions never invalidate confirmed visible duties, and reminder keys survive republishing', (t) => {
  const { sql, publish, acknowledge, acknowledgements } = fixture(t);
  acknowledge('r1', 'A');
  const notices = (data) =>
    rosterNotices({
      mode: 'scheduled',
      data,
      date,
      now: now('07:52'),
      origins: dutyOrigins(sql, date, data.archive.at(-1).id),
      acknowledgements: { [data.archive.at(-1).id]: { A: true } },
      contacts: [
        { id: 'B', name: 'Bob', mobile: '80000001', email: 'bob@gsps.edu.sg' },
        { id: 'D', name: 'Duty', mobile: '80000002', email: duty.email },
      ],
    }).map((j) => j.key);
  const first = notices(initial);
  assert.equal(first.length, 2);
  publish('hidden', [], false);
  assert.deepEqual(rosterWarnings(sql, power, now('07:52')).pending, []);
  const next = publish(
    'r3',
    rows.map((r) => ({ ...r, id: r.id + 'b' })),
  );
  assert.deepEqual(acknowledgements('r3'), [['A', 123]]);
  assert.deepEqual(notices(next), first);
});
test('Only duty SMC and managers can see imminent unacknowledged visible duties', (t) => {
  const { sql, acknowledge } = fixture(t);
  acknowledge('r1', 'A');
  assert.throws(() => rosterWarnings(sql, viewer, now('07:52')), /Only managers/);
  for (const user of [duty, power, admin]) {
    assert.deepEqual(rosterWarnings(sql, user, now('07:49')).pending, []);
    assert.deepEqual(rosterWarnings(sql, user, now('07:52')).pending, [
      { name: 'Bob', period: 2, minutes: 8 },
    ]);
    assert.deepEqual(rosterWarnings(sql, user, now('08:00')).pending, []);
  }
  acknowledge('r1', 'B');
  assert.deepEqual(rosterWarnings(sql, power, now('07:52')).pending, []);
});
test('Only managers see missing SMC on configured days, never a suspended or calendar only day', () => {
  const data = { days: initial.days };
  assert.equal(dashboard(data, viewer)[date], undefined);
  for (const user of [admin, power]) {
    assert.equal(dashboard(data, user)[date].missingDuty, true);
    assert.equal(dashboard(initial, user)[date].missingDuty, undefined);
    for (const day of [
      { lessons: [] },
      { lessons: [{ suspended: true }] },
      { schoolDay: false, lessons: [lesson] },
    ])
      assert.equal(dashboard({ days: { [date]: day } }, user)[date]?.missingDuty, undefined);
  }
});
