import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { listKeys, placementRoles } from '../public/program-lists.js';
import { Store } from '../server/store.mjs';

test('Deputy belongs only to departments and is distinct from 2IC', () => {
  for (const kind of listKeys) {
    const roles = placementRoles(kind);
    assert.equal(roles.deputy, kind === 'departments' ? 'Deputy' : undefined);
    assert.equal(roles.second, '2IC');
  }
});

test('Deputy uses the normal staff eligibility, lock, department and audit rules', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => [...rows];
      return rows;
    },
  };
  const store = new Store(sql);
  const user = { role: 'admin', email: 'admin@example.test' };
  const apply = (action, data, locks) =>
    store.apply(user, action, { expectedActor: user.email, ...data }, locks).plans[0];
  const { id } = apply('create', { name: 'Draft' });
  const groups = ['Red', 'Blue'].map((name) => ({ id: crypto.randomUUID(), name }));
  const [red, blue] = groups.map((g) => g.id);
  apply('departments', { id, base: [], departments: groups });
  const event = crypto.randomUUID();
  apply('events', { id, base: [], events: [{ name: 'Fair', id: event }] });
  const { teachers, revision } = apply('teachers', {
    id,
    edits: ['One', 'Two', 'Three'].map((basicName, i) => ({
      id: crypto.randomUUID(), added: true, values: { basicName, status: i === 2 ? 'Active' : 'Deploy' },
    })),
  });
  const [one, two, three] = teachers.map((row) => row.id);
  const save = (placements, locks = [], kind = 'departments') =>
    apply('placements', { id, revision, kind, placements }, locks);
  assert.throws(() => save({ [event]: { deputy: [one] } }, [], 'events'), /Invalid deployment role/);
  assert.throws(() => save({ [red]: { deputy: [three] } }), /Deploy status/);
  assert.throws(() => save({ [red]: { deputy: [one, one] } }), /appears twice/);
  assert.throws(() => save({ [red]: { deputy: [one] }, [blue]: { members: [one] } }), /only one department/);
  const slots = { [red]: { deputy: [one, two] } };
  const lock = { planId: id, rowId: red, field: 'deputy', email: 'other@example.test' };
  assert.throws(() => save(slots, [lock]), /editing this cell/);
  save(slots);
  assert.deepEqual(store.read(user).plans[0].placements.departments, slots);
  const detail = JSON.parse(sql.exec('SELECT data FROM audit ORDER BY rowid DESC LIMIT 1')[0].data).detail;
  assert.match(detail, /Departments · Red · Deputy/);
});
