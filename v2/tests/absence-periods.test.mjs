import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, view } from '../server/suite-roster.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const user = { role: 'user', email: 'teacher@gsps.edu.sg' };
const date = '2027-02-01';
const base = { alias: 'teacher', date };
const save = (fields, state = {}, actor = user, starts) =>
  apply({ absenceEntry: { ...base, ...fields } }, state, actor, starts);
const all = Array.from({ length: 17 }, (_, i) => i);

test('keeps disjoint periods, including P0 and P16, with no changes to timetable or releases', () => {
  const before = { days: { [date]: { absences: [], assignments: [] } }, published: {} };
  const first = save({ periods: [16, 0, 4] }, before);
  assert.deepEqual(first.absenceCalendar[0].periods, [0, 4, 16]);
  assert.equal(first.days, before.days);
  assert.equal(first.published, before.published);
  const second = save({ periods: [1, 2, 3] }, first);
  assert.equal(second.absenceCalendar.length, 2);
  assert.throws(() => save({ periods: [4, 5] }, first), /already covers/);
  assert.throws(() => save({ periods: all }, first), /already covers/);
  assert.deepEqual(save({ periods: all }).absenceCalendar[0].periods, all);
  assert.equal(view(first, { ...user, email: 'other@gsps.edu.sg' }).absenceCalendar, undefined);
});

test('rejects empty, duplicate, invalid or mixed period inputs', () => {
  for (const periods of [[], [1, 1], [-1], [17], [0.5], [null], ['0'], '1,2', null, false])
    assert.throws(() => save({ periods }));
  assert.throws(() => save({ periods: [1], start: '07:30', end: '08:00' }));
  assert.throws(() => save({ periods: [1], until: '2027-01-31' }));
  assert.throws(() => save({ periods: [1], until: '2027-02-29' }));
  assert.throws(() => save({ periods: [1], until: '2028-02-02' }));
});

test('uses configured half open boundaries against historic times in both directions', () => {
  const starts = { ...defaultPeriodStarts, 1: '07:45', 2: '08:15' };
  const old = { start: '07:30', end: '07:45' };
  const legacy = save(old);
  assert.throws(() => save({ periods: [0, 3] }, legacy, user, starts), /already covers/);
  const both = save({ periods: [1, 16] }, legacy, user, starts);
  assert.deepEqual(both.absenceCalendar[0], legacy.absenceCalendar[0]);
  assert.throws(() => save({ start: '08:00', end: '08:14' }, both, user, starts), /already covers/);
  assert.throws(() => save({ start: '15:29', end: '15:31' }, both, user, starts), /already covers/);
  assert.doesNotThrow(() => save({ start: '15:30', end: '16:00' }, both, user, starts));
  assert.throws(() => save({}, both), /already covers/);
  assert.throws(() => save({ periods: [0] }, save({})), /already covers/);
});

test('a range validates each date and remains atomic on conflict or loss of duty access', () => {
  const until = '2027-02-03';
  const input = { periods: [1, 5], until };
  const result = save(input);
  assert.deepEqual(result.absenceCalendar.map((r) => r.date), [date, '2027-02-02', until]);
  assert.equal(new Set(result.absenceCalendar.map((r) => r.id)).size, 3);
  const original = save({ date: until, periods: [5] });
  const snapshot = structuredClone(original);
  assert.throws(() => save(input, original), /already covers/);
  assert.deepEqual(original, snapshot);
  const duty = { onDuty: { [date]: [user.email], [until]: [user.email] } };
  assert.throws(() => save({ ...input, alias: 'peer' }, duty), /own absence/);
  assert.equal(duty.absenceCalendar, undefined);
});

test('edits and cancellations keep ownership checks and the original id', () => {
  const first = save({ periods: [1] });
  const { id } = first.absenceCalendar[0];
  const updated = save({ id, periods: [3] }, first);
  assert.equal(updated.absenceCalendar[0].id, id);
  assert.deepEqual(updated.absenceCalendar[0].periods, [3]);
  assert.throws(() => save({ id, periods: [3], until: '2027-02-03' }, first));
  const cancel = { absenceEntry: { id, cancel: true } };
  assert.throws(() => apply(cancel, first, { ...user, email: 'other@gsps.edu.sg' }));
  assert.deepEqual(apply(cancel, first, user).absenceCalendar, []);
});

test('legacy time ranges use the same atomic save and inclusive dates', () => {
  const until = '2027-02-03';
  const old = { start: '08:30', end: '09:00', until };
  const rows = save(old).absenceCalendar;
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.start === old.start && r.end === old.end && !r.periods));
  assert.throws(() => save(old, save({ date: until, periods: [3] })), /already covers/);
});
