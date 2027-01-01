import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './lord-fixture.mjs';

test('Reconciling one return keeps the same stock locked for a second outstanding physical check', async (t) => {
  const f = await fixture({ live: 1, spare: 0 });
  t.after(() => f.db.close());
  const item = f.carts[0];
  const loan = f.existing[0];
  Object.assign(loan, { status: 'Returned', unverifiedClosure: true, issue: true });
  loan.items[0].out = 4;
  f.put(loan);
  const earlier = {
    ...loan,
    id: crypto.randomUUID(),
    date: '2020-01-02',
    issue: false,
    unverifiedClosure: false,
    unverifiedReturn: true,
  };
  f.put(earlier);
  const save = (revision, data, actor = f.admin) => f.save(revision, data, actor, 'overlord');
  const resolve = (id) => ({
    action: 'resolveIssue',
    id,
    reason: 'Physically counted this return',
    checked: true,
  });
  const remove = { action: 'deleteItem', id: item.id };
  const first = await save(0, resolve(loan.id));
  assert.equal(first.data.bookings.find((b) => b.id === earlier.id).items[0].returned, 0);
  await assert.rejects(save(first.revision, remove), /outstanding returns/);
  await assert.rejects(
    save(first.revision, { ...item, action: 'item', cart: 'Elsewhere' }, 'fixture-power@gsps.edu.sg'),
    /outstanding returns/,
  );
  const second = await save(first.revision, resolve(earlier.id));
  assert.equal(second.revision, first.revision + 1);
  await assert.rejects(save(first.revision, remove), { status: 409 });
  const result = await save(second.revision, remove);
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.bookings.length, 2);
  for (const b of result.data.bookings) {
    assert.equal(b.items[0].returned, 4);
    assert.equal(b.items[0].id, item.id);
    assert.ok(b.verifiedAt);
  }
});
