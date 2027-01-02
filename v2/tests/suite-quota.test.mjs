import test from 'node:test';
import assert from 'node:assert/strict';
import { quotaPreview, quotaCoverage } from '../public/suite-quota.js';
const rows = [
  { id: 'a', name: 'Original name', quota: 8 },
  { id: 'b', name: 'Missing', quota: 4, employment: '4/5' },
  { id: 'c', name: 'Other', quota: 4 },
  { id: 'd', name: 'Helper', quota: 3 },
  { id: 'e', name: 'No R', quota: null },
];
const day = {
  date: '2027-01-06',
  staff: [
    { id: 'a', name: 'Current name', quota: '2', given: '12' },
    { id: 'different', name: 'Other', quota: '' },
    { id: 'd', name: 'Helper', group: 'Daily ad hoc', quota: '' },
  ],
};
test('R application honours stable IDs, protects manual values, and deducts this week once', () => {
  const history = {
    '2027-01-03': { a: 8 },
    '2027-01-04': { a: 2 },
    '2027-01-05': { a: 1 },
    '2027-01-06': { a: 3 },
  };
  const initial = quotaPreview(rows, day, history);
  assert.equal(initial.changes, 0);
  assert.equal(initial.entries[0].opening, '5');
  const applied = quotaPreview(rows, day, history, { add: true, overwrite: true });
  assert.equal(applied.changes, 2);
  assert.equal(applied.day.staff[0].name, 'Current name');
  assert.equal(applied.day.staff[0].given, '12');
  assert.equal(applied.day.staff[0].quota, '5');
  assert.equal(applied.day.staff.at(-1).group, '4/5');
  assert.equal(applied.day.staff.at(-1).available, '');
  assert.equal(applied.day.staff[1].quota, '');
  assert.equal(applied.day.staff[2].quota, '');
  assert.equal(quotaPreview(rows, applied.day, history, { add: true, overwrite: true }).changes, 0);
  assert.equal(day.staff[0].quota, '2');
});
test('The R review matches stable IDs independently of names and excludes ad hoc gaps from baseline counts',()=>{
  const sample=structuredClone(day);
  sample.staff[0].quota='0';
  sample.staff[0].available='0';
  assert.deepEqual(quotaCoverage([...rows,{id:'f',quota:0}],sample),{
    matched:2,unmatched:4,positive:4,zero:1,unavailable:1,blankR:0,blankPeriods:0,
  });
});

test('Unavailable historical IDs prevent overwriting any opening balances', () => {
  assert.equal(quotaPreview(rows, day, { '2027-01-04': null }, { add: true, overwrite: true }).changes, 0);
});
