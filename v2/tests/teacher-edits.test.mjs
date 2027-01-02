import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../server/store.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new Store({ exec: (query, ...args) => db.prepare(query).all(...args) });
  const user = { email: 'planner@example.test', role: 'admin' };
  const apply = (action, body) => store.apply(user, action, { expectedActor: user.email, ...body }).plans[0];
  const plan = apply('create', { name: 'Synthetic' });
  const first = apply('teachers', {
    id: plan.id,
    edits: ['Alpha', 'Beta'].map((basicName) => ({
      added: true,
      id: crypto.randomUUID(),
      values: { basicName },
    })),
  });
  const update = (edits, revision = first.revision) => apply('teachers', { id: plan.id, revision, edits });
  const [a, b] = first.teachers;
  const read = () => store.read(user).plans[0];
  return { update, a, b, read };
}

test('A stale name from an older Contacts review cannot undo a newer teacher edit', (t) => {
  const { update, a, b, read } = fixture(t);
  update([{ id: a.id, values: { basicName: 'Newest' } }]);
  const latest = read();
  for (const original of [{ basicName: a.basicName }, {}, undefined, null])
    assert.throws(
      () =>
        update([
          { id: b.id, values: { notes: 'Uncommitted' }, original: { notes: '' } },
          { id: a.id, values: { basicName: 'Earlier' }, original },
        ]),
      /teacher.*changed|refresh|review/i,
    );
  assert.deepEqual(read(), latest);
  const merged = update([{ id: a.id, values: { notes: 'My separate edit' }, original: { notes: '' } }]);
  assert.equal(merged.teachers[0].basicName, 'Newest');
  assert.equal(merged.teachers[0].notes, 'My separate edit');
});

test('A background refresh that advances the revision still checks the exact original value', (t) => {
  const { update, a, read } = fixture(t);
  update([{ id: a.id, values: { basicName: 'Newest' } }]);
  assert.throws(
    () =>
      update(
        [{ id: a.id, values: { basicName: 'Earlier' }, original: { basicName: a.basicName } }],
        read().revision,
      ),
    /teacher.*changed|refresh|review/i,
  );
  const next = update(
    [{ id: a.id, values: { basicName: 'Reviewed' }, original: { basicName: 'Newest' } }],
    read().revision,
  );
  assert.equal(next.teachers[0].basicName, 'Reviewed');
});
