import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDay } from '../public/suite-roster-policy.js';
import { copyPreview } from '../public/suite-roster-copy.js';

function fixture() {
  const src = emptyDay('2027-01-04');
  const base = { available: '1-7', quota: '5.5', given: '7', entitlement: '50', annual: '14', group: 'EO' };
  src.staff = [
    { id: 'a', name: 'New Name', ...base },
    { id: 'b', name: 'Old Name', ...base, quota: '', given: '' },
    { id: 'c', name: 'Daily Teacher', ...base, group: 'Daily ad hoc', baseline: false },
  ];
  src.lessons = [{ id: 'l', subject: 'EL', className: '1G', teachers: ['a'], periods: '3', suspended: true }];
  src.absences = [{ staff: 'a', periods: '3' }];
  src.assignments = [{ demandId: 'draft', staffId: 'c' }];
  const row = { cover: 'Old Name', coverStaffId: 'a', period: 1 };
  return {
    days: { [src.date]: src },
    published: {
      '2027-01-03': [row],
      [src.date]: [row, { ...row, period: 2 }, { cover: '' }],
      '2027-01-05': [row],
      '2027-01-08': [row],
    },
    archive: [{ date: src.date, rows: [row] }],
  };
}
test('Copy uses stable IDs and published duties since opening balances once, excludes source drafts and helpers', () => {
  const data = fixture(),
    saved = structuredClone(data),
    target = emptyDay('2027-01-07');
  target.policy.layers[0].maxTotal = 10;
  const { day } = copyPreview(data, target, '2027-01-04', { annual: true, weekly: true });
  assert.equal(day.staff.length, 2);
  assert.equal(day.staff[0].quota, '2.5');
  assert.equal(day.staff[0].given, '10');
  assert.equal(day.staff[1].quota, '');
  assert.equal(day.staff[1].given, '');
  assert.equal(day.policy.layers[0].maxTotal, 10);
  assert.equal(day.assignments.length, 0);
  assert.equal(day.absences.length, 0);
  assert.equal(day.lessons[0].suspended, false);
  assert.deepEqual(saved, data);
});
test('Copy never guesses prior IDs or unknown balances, never overwrites target or copies future dates', () => {
  const data = fixture(),
    source = '2027-01-04';
  const options = { annual: true, weekly: true },
    preview = (d) => copyPreview(data, emptyDay(d), source, options);
  assert.equal(preview('2027-01-11').day.staff[0].quota, '');
  assert.equal(preview('2027-01-11').day.staff[0].given, '11');
  assert.equal(preview('2028-01-03').day.staff[0].given, '');
  assert.throws(() => preview('2027-01-03'), /earlier/);
  assert.throws(() => preview('2027-01-08'), /empty/);
  assert.throws(() => copyPreview(data, { ...emptyDay('2027-01-07'), absences: [{}] }, source), /empty/);
  assert.equal(copyPreview(data, emptyDay('2027-01-07'), source).day.staff[0].given, '');
  data.published[source].push({ cover: 'Old Name' });
  assert.equal(preview('2027-01-07').day.staff[0].given, '');
  assert.equal(preview('2027-01-07').day.staff[0].quota, '');
});
