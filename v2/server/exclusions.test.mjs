import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from './store.mjs';
import { emptyExclusion, exclusionStatus, importExclusions } from '../public/exclusions.js';

test('Exclusions are Plan owned, saved by teacher ID and checked against assignments only at marked levels', () => {
  const db = new DatabaseSync(':memory:');
  const store = new Store({ exec: (sql, ...args) => db.prepare(sql).all(...args) });
  const user = { email: 'planner@example.test', role: 'power' };
  const apply = (action, data, locks) =>
    store.apply(user, action, { expectedActor: user.email, ...data }, locks);
  const plan = apply('create', { name: 'Original' }).plans[0];
  const id = plan.id,
    teacherId = crypto.randomUUID(),
    subjectId = plan.subjects[1].id;
  const row = {
    ...emptyExclusion,
    id: crypto.randomUUID(),
    teacherId,
    P1: true,
    P6: true,
    notes: 'First\nSecond',
  };
  const save = (exclusions, locks) => apply('exclusions', { id, base: [], exclusions }, locks);
  assert.throws(() => save([row]), /Choose a teacher/);
  assert.match(exclusionStatus(row, plan), /unavailable/);
  plan.teachers = [{ id: teacherId, ttbName: 'Teacher A' }];
  plan.ip = {
    assignments: [
      { teacherId, subjectId, level: 'P1' },
      { teacherId, subjectId, level: 'P3' },
      { teacherId: 'other', subjectId, level: 'P6' },
    ],
  };
  db.prepare('UPDATE plans SET data=? WHERE id=?').run(JSON.stringify(plan), id);
  assert.throws(() => save([row, { ...row, id: crypto.randomUUID() }]), /already selected/);
  assert.throws(() => save([{ ...row, P3: 'Yes' }]), /valid exclusion/);
  assert.throws(() => save([row], [{ rowId: row.id, field: 'P1', planId: id, email: 'other' }]), /editing/);
  const saved = save([{ ...row, status: 'forged' }]).plans[0];
  assert.deepEqual(saved.exclusions, [row]);
  assert.match(exclusionStatus(row, saved), /^⚠ 1 assignment · P1 EL$/);
  assert.equal(exclusionStatus({ ...row, P1: false }, saved), '');
  const copy = apply('duplicate', { id, revision: saved.revision, name: 'Duplicate' }).plans.at(-1);
  assert.deepEqual(copy.exclusions, [row]);
  assert.equal(exclusionStatus(row, copy), exclusionStatus(row, saved));
  const removed = apply('exclusions', {
    id: copy.id,
    base: [row],
    exclusions: [],
    removals: [{ id: row.id, revision: copy.revision }],
  });
  assert.deepEqual(removed.plans[0].exclusions, [row]);
  assert.deepEqual(removed.plans[1].exclusions, []);
  const matrix = [['Teacher A', 'X', '', '', '', '', '×', row.notes, 'invented']];
  assert.deepEqual(
    importExclusions(matrix, [row], plan, () => false),
    [row],
  );
  assert.throws(() => importExclusions(matrix, [row], { teachers: [] }, () => false), /Unknown/);
  const stale = { ...row, teacherId: crypto.randomUUID() };
  assert.throws(
    () => apply('exclusions', { id, base: [stale], exclusions: [{ ...stale, P3: true }] }),
    /exclusion changed/,
  );
  assert.throws(
    () => apply('exclusions', { id, base: [{ ...row, P1: false }], exclusions: [stale] }),
    /exclusion changed/,
  );
  db.close();
});
