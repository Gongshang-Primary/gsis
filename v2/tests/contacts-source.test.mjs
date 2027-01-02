import assert from 'node:assert/strict';
import test from 'node:test';
import { directory, id, teacher } from './fixtures/directory.mjs';
import { contactsVersion } from '../server/contacts-source.mjs';

test('Two DIY updates at the same instant have different revisions, an unchanged save and receipt retry do not', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2099-01-01T08:00:00+08:00') });
  const f = directory(t);
  const { draft, diy, row } = f.initial();
  const version = () => f.refresh(draft).source;
  const before = version();
  const key = id();
  diy('Tuesday', '', 'Preferred Name', key);
  const saved = version();
  assert.equal(saved.revision, before.revision + 1);
  diy('Tuesday', '', 'Preferred Name', key);
  assert.deepEqual(version(), saved);
  diy('Tuesday', 'Tuesday');
  assert.deepEqual(version(), saved);
  diy('80000001', '', 'Mobile No');
  assert.equal(version().revision, saved.revision + 1);
  const summary = JSON.stringify(f.refresh(draft));
  for (const value of ['Tuesday', '80000001', teacher.email, row.staffId])
    assert.ok(!summary.includes(value));
});

for (const republish of [false, true])
  test(
    (republish ? 'Republish' : 'Publish') +
      ' refuses a Contacts edit between review and commit without adding a receipt or changing the draft',
    (t) => {
      const f = directory(t);
      const { draft, diy, edition } = f.initial();
      const request = f.request(draft, republish ? edition : undefined);
      const before = f.store.read({ role: 'admin' });
      diy('New name');
      assert.throws(() => f.publish(request), /Contacts changed/);
      assert.equal(
        f.sql.exec('SELECT 1 FROM deploy_publication_receipts WHERE operation=?', request.operationId).length,
        0,
      );
      assert.deepEqual(f.store.read({ role: 'admin' }), before);
    },
  );

test('A rejected edit rolls back the Contacts revision. A new independent contact advances it.', (t) => {
  const f = directory(t);
  const before = contactsVersion(f.sql);
  f.db.exec(
    "CREATE TRIGGER failed BEFORE INSERT ON contact_receipts BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  assert.throws(() => f.add(), /test rollback/);
  assert.deepEqual(contactsVersion(f.sql), before);
  f.db.exec('DROP TRIGGER failed');
  f.add();
  assert.equal(contactsVersion(f.sql).revision, before.revision + 1);
});

test('A new release timestamp alone does not change the directory. A new timetable name does.', (t) => {
  const f = directory(t);
  const { draft, edition } = f.initial();
  const version = () => contactsVersion(f.sql);
  const original = version();
  const replay = f.request(draft, edition);
  f.publish(replay);
  assert.deepEqual(version(), original);
  const after = f.change(draft, { basicName: 'Friday' });
  const req = f.request(after);
  f.publish(req);
  assert.equal(version().revision, original.revision + 1);
  f.publish(req);
  assert.equal(version().revision, original.revision + 1);
});

test('Missing directory receipt cannot be treated as a successful comparison', (t) => {
  const f = directory(t);
  const { draft } = f.initial();
  f.sql.exec('DELETE FROM contacts_source');
  assert.throws(() => f.request(draft), /Contacts is unavailable/);
});
