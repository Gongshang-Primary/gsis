import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, date, tomorrow, sample, alias } from './adhoc-contact-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';

test('Database failure after contact write rolls back source, identity and receipt, then same save can complete', (t) => {
  const f = setup(t),
    before = f.read(),
    choices = f.choices(),
    request = f.payload(choices);
  const count = () => f.sql.exec('SELECT COUNT(*) n FROM contact_profiles')[0].n;
  const n = count();
  f.sql.exec(
    "CREATE TRIGGER synthetic_failure BEFORE INSERT ON contact_receipts BEGIN SELECT RAISE(ABORT,'Simulated receipt failure'); END",
  );
  assert.throws(() => f.call(request), /Simulated receipt failure/);
  assert.equal(count(), n);
  assert.deepEqual(f.receipt(), []);
  assert.deepEqual(f.source(), choices.source);
  assert.deepEqual(f.read(), before);
  f.sql.exec('DROP TRIGGER synthetic_failure');
  const result = f.call(request);
  assert.equal(count(), n + 1);
  assert.equal(f.receipt().length, 1);
  assert.deepEqual(f.read(), before);
  assert.equal(f.profile(result.created.id).directoryStatus, 'Inactive');
});
test('Competing creator with a separately reviewed name cannot duplicate mobile and must perform a fresh review', (t) => {
  const f = setup(t),
    a = f.payload(f.choices()),
    b = f.payload(f.choices('teacher'), { ...sample(), name: 'Bluejay' });
  f.call(a);
  assert.throws(
    () => f.call(b, 'teacher'),
    (e) => e.status === 409,
  );
  assert.throws(
    () => f.call(f.payload(f.choices('teacher'), b.provisional), 'teacher'),
    /mobile|existing|review/i,
  );
  assert.equal(f.receipt().length, 1);
});
test('Replaying a receipt after loss of role or trying another date cannot return an inactive identity', (t) => {
  const f = setup(t),
    req = f.payload(f.choices('admin'));
  f.call(req, 'admin');
  assert.throws(
    () => f.call({ ...req, date: tomorrow }, 'admin'),
    (e) => e.status === 409,
  );
  const other = f.payload(f.choices('teacher'), { ...sample(), mobile: '89994428', name: 'Bluejay' });
  f.call(other, 'teacher');
  const current = f.read();
  current.onDuty[date] = [alias('duty')];
  writeRoster(f.sql, current);
  assert.throws(
    () => f.call(other, 'teacher'),
    (e) => e.status === 403,
  );
  assert.equal(f.receipt().length, 2);
});
test('An ambiguous reply can be checked by refreshing to a new revision without duplicating a teacher', (t) => {
  const f = setup(t),
    request = { ...f.payload(f.choices()), revision: f.rev() };
  const original = f.call(request);
  const ctx = f.state('admin');
  ctx.data.days[tomorrow].staff[0].quota = '3';
  f.save(ctx, 'admin');
  assert.notEqual(request.revision, f.rev());
  try {
    assert.deepEqual(f.call(request).created, original.created);
  } catch (e) {
    assert.equal(e.status, 409);
  }
  assert.deepEqual(f.call({ ...request, revision: f.rev() }).created, original.created);
  assert.equal(f.receipt().length, 1);
});
for (const patch of [{ mobile: '89111138' }, { directoryStatus: 'Active' }, { directoryRole: 'Support' }])
  test('A receipt cannot reissue stale eligible details after changing ' + Object.keys(patch)[0], (t) => {
    const f = setup(t),
      request = f.payload(f.choices()),
      { created } = f.call(request);
    f.change(created.id, patch);
    assert.throws(
      () => f.call(request),
      (e) => e.status === 409,
    );
    assert.equal(f.receipt().length, 1);
    assert.ok(!f.read().days[date].staff.some((p) => p.id === created.id));
  });
test('A date only row without a known identity still works for an unrelated name, with no Contacts or quota mutation', (t) => {
  const f = setup(t),
    source = f.source(),
    local = { id: crypto.randomUUID(), name: 'Fictional visitor' };
  f.insert(local);
  f.assign(local);
  const stored = f.read().days[date].staff.find((s) => s.id === local.id);
  assert.equal(stored.quota, '');
  assert.equal(stored.baseline, false);
  assert.equal(
    f.state().adHocContacts.some((p) => p.id === local.id),
    false,
  );
  assert.deepEqual(f.source(), source);
  assert.equal(f.receipt().length, 0);
});
test('Stale review after changing a mobile is refused even though name, role and all period choices are unchanged', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221');
  const review = f.review(p, f.choices());
  const ctx = f.state(),
    before = f.read();
  ctx.data.days[date].staff.push(f.row(p));
  f.change(p.id, { mobile: '89994428' });
  assert.throws(
    () => f.save(ctx, 'duty', review),
    (e) => e.status === 409,
  );
  assert.deepEqual(f.read(), before);
  f.save(ctx, 'duty', f.review(p, f.choices()));
  f.assign(p);
  assert.equal(f.read().days[date].assignments[0].staffId, p.id);
});
test('Suite request roles and JSON round trip work without access to any endpoints or providers', async (t) => {
  const f = setup(t);
  const denied = await f.localRequest('manager', { operation: 'choices' });
  assert.equal(denied.status, 403);
  const allowed = await f.localRequest('teacher', { operation: 'choices' });
  assert.equal(allowed.status, 200);
  const request = f.payload(await allowed.json());
  const first = await f.localRequest('teacher', request);
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.equal(result.created.status, 'Inactive');
  assert.ok(!JSON.stringify(result).includes('8911'));
  const twice = await f.localRequest('teacher', request);
  assert.equal(twice.status, 200);
  assert.deepEqual((await twice.json()).created, result.created);
  assert.equal(f.receipt().length, 1);
});
