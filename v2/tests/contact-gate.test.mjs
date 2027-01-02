import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directory, admin, id, teacher } from './fixtures/directory.mjs';
import { contactsVersion } from '../server/contacts-source.mjs';

function setup(t) {
  const f = directory(t);
  const first = f.initial();
  const { draft, row, edition } = first;
  const profile = () =>
    JSON.parse(f.sql.exec('SELECT data FROM contact_profiles WHERE staff=?', row.staffId)[0].data);
  const original = () => f.sql.exec('SELECT data FROM publications WHERE rowid=?', edition)[0].data;
  const compare = (plan = draft) => f.deploy('contact-pull-review', f.target(plan));
  function pull(plan = draft, values = {}) {
    const { source, rows } = compare(plan);
    const decisions = rows.map((r) => ({
      id: r.id,
      preferred: r.preferred,
      fields: Object.fromEntries(r.fields.map((field) => [field.key, field.choice])),
      ...values,
    }));
    return f
      .deploy('pull-contacts', { ...f.target(plan), operationId: id(), source, decisions })
      .plans.find((p) => p.id === plan.id);
  }
  return { ...f, ...first, profile, original, compare, pull };
}

test('Monday preferred name and timetable edit, Tuesday DIY, Friday explicit keep and publish once', (t) => {
  const f = setup(t);
  const before = f.original();
  const name = f.change(f.draft, { basicName: 'Friday' });
  const monday = f.pull(name, { preferred: 'Planner' });
  const previous = f.request(monday);
  assert.equal(previous.contacts.proposals, 1);
  f.diy('Tuesday');
  f.diy('80000001', '', 'Mobile No');
  const blocked = f.request(monday);
  assert.equal(blocked.contacts.fresh, false);
  assert.equal(blocked.contacts.changed, 1);
  assert.equal(blocked.venueReview, undefined);
  assert.equal(blocked.contacts.last.source, previous.contactsRevision);
  const beforeAttempt = f.store.read(admin);
  assert.throws(
    () => f.publish({ ...blocked, contacts: { fresh: true }, venueReview: previous.venueReview }),
    /Contacts changed/,
  );
  assert.throws(() => f.publish(previous), /Contacts changed/);
  assert.deepEqual(f.store.read(admin), beforeAttempt);
  const comparison = f.compare(monday);
  assert.equal(comparison.rows[0].conflict, true);
  assert.equal(comparison.rows[0].incoming, 'Tuesday');
  assert.equal(comparison.rows[0].preferred, 'Planner');
  const friday = f.pull(monday, { reviewed: true });
  assert.equal(f.profile().preferredName, 'Tuesday');
  const request = f.request(friday);
  const saved = f.publish(request);
  assert.equal(f.profile().preferredName, 'Planner');
  assert.equal(f.profile().mobile, '80000001');
  assert.equal(f.profile().email, teacher.email);
  assert.equal(saved.published.teachers[0].ttbName, 'Friday');
  assert.equal(f.original(), before);
  assert.equal(f.publish(request).publicationReplay, true);
  const current = saved.plans.find((p) => p.id === friday.id);
  const next = f.request(current);
  assert.equal(next.contacts.fresh, true);
  assert.equal(next.contacts.proposals, 0);
  assert.equal(next.contacts.last.source, request.contactsRevision);
  f.diy('Later', 'Planner');
  assert.equal(f.publish(request).publicationReplay, true);
  assert.equal(f.profile().preferredName, 'Later');
  assert.equal(f.compare(current).rows[0].preferred, 'Later');
});

test('A mobile only change blocks publication. A Power User sees counts, never the directory or private choices', (t) => {
  const f = setup(t);
  const power = { ...teacher, role: 'power' };
  const request = (plan) => f.deploy('publication-review', { ...f.target(plan), operationId: id() }, power);
  f.diy('80000002', '', 'Mobile No');
  const result = request(f.draft);
  assert.equal(result.contacts.fresh, false);
  assert.equal(result.contacts.changed, 0);
  for (const privateValue of ['80000002', teacher.email, f.row.staffId, 'Monday'])
    assert.ok(!JSON.stringify(result).includes(privateValue));
  const pulled = f.pull();
  const req = { ...f.target(pulled), operationId: id() };
  const review = f.deploy('publication-review', req, power);
  assert.equal(review.contacts.fresh, true);
  assert.ok(f.deploy('publish', { ...req, ...review }, power).publicationReceipt);
  assert.equal(f.profile().mobile, '80000002');
});

test('A stale status cannot restore an inactive recipient by copying the draft or republishing an edition', (t) => {
  const f = setup(t);
  f.contact('save-data', {
    changes: [{ id: f.row.id, field: 'Status', expected: 'Active', value: 'Inactive', edition: f.edition }],
  });
  const duplicate = f
    .deploy('duplicate', { ...f.target(f.draft), name: 'Duplicate' })
    .plans.find((p) => p.name === 'Duplicate');
  for (const req of [f.request(f.draft), f.request(duplicate), f.request(f.draft, f.edition)]) {
    assert.equal(req.contacts.fresh, false);
    assert.throws(() => f.publish(req), /Contacts changed/);
  }
  assert.equal(f.compare(duplicate).rows[0].fields[0].choice, 'contacts');
  const draft = f.pull(f.draft);
  assert.equal(draft.teachers[0].status, 'Inactive');
  const next = f.publish(f.request(draft));
  assert.equal(next.published.teachers[0].status, 'Inactive');
  assert.equal(f.request(f.draft, f.edition).contacts.fresh, false);
});

test('Immutable publication without evidence requires a separate exact copy, never the current draft', (t) => {
  const f = setup(t);
  const before = f.original();
  f.change(f.current, { basicName: 'Different later edit' });
  f.sql.exec('DELETE FROM deploy_contact_bases WHERE target=?', 'edition:' + f.edition);
  const req = f.request(f.draft, f.edition);
  assert.equal(req.contacts.fresh, false);
  assert.throws(() => f.publish({ ...req, id: f.draft.id }), /Contacts changed/);
  const options = { edition: f.edition, name: 'Exact historical draft' };
  assert.throws(() => f.deploy('recover', options, { ...teacher, role: 'power' }), /Administrator/);
  const draft = f.deploy('recover', options).plans.find((p) => p.name === options.name);
  assert.equal(draft.teachers[0].basicName, 'Monday');
  assert.notEqual(draft.id, f.current.id);
  assert.equal(draft.publishedAt, undefined);
  assert.equal(f.request(draft).contacts.fresh, false);
  const saved = f.pull(draft);
  assert.equal(f.request(saved).contacts.fresh, true);
  assert.equal(f.original(), before);
});

test('Late failure after preference, edition and directory updates rolls back all three and allows one retry', (t) => {
  const f = setup(t);
  const draft = f.pull(f.draft, { preferred: 'Later' });
  const request = f.request(draft);
  const before = contactsVersion(f.sql);
  const state = f.store.read(admin);
  f.db.exec(
    "CREATE TRIGGER reject_receipt BEFORE INSERT ON deploy_publication_receipts BEGIN SELECT RAISE(ABORT,'final failure'); END",
  );
  assert.throws(() => f.publish(request), /final failure/);
  assert.deepEqual(f.store.read(admin), state);
  assert.deepEqual(contactsVersion(f.sql), before);
  assert.equal(f.profile().preferredName, undefined);
  assert.equal(f.compare(draft).rows[0].preferred, 'Later');
  f.db.exec('DROP TRIGGER reject_receipt');
  f.publish(request);
  assert.equal(f.profile().preferredName, 'Later');
  assert.equal(f.publish(request).publicationReplay, true);
});

test('A newer live edition blocks another confirmed republish even if its Contacts names and room impacts match', (t) => {
  const f = setup(t);
  const a = f.request(f.draft, f.edition);
  const second = { ...teacher, role: 'power' };
  const target = { edition: f.edition, operationId: id() };
  const b = { ...target, ...f.deploy('publication-review', target, second) };
  f.publish(a);
  assert.throws(() => f.deploy('republish', b, second), /Review the latest/);
  assert.equal(f.publish(a).publicationReplay, true);
});
test('An incomplete source cannot produce a current comparison or a pull', (t) => {
  const f = setup(t);
  const req = f.request(f.draft);
  f.db.exec('DROP TRIGGER contacts_source_UPDATE');
  assert.throws(() => f.request(f.draft), /unavailable/);
  assert.throws(() => f.pull(), /unavailable/);
  assert.throws(() => f.publish(req), /unavailable/);
});
