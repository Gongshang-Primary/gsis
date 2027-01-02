import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directory, admin, id, teacher } from './fixtures/directory.mjs';

function fixture(t) {
  const f = directory(t);
  const first = f.initial();
  const review = (plan = first.draft) => f.deploy('contact-pull-review', f.target(plan));
  function decide(plan = first.draft) {
    const { source, rows } = review(plan);
    return {
      ...f.target(plan),
      operationId: id(),
      source,
      decisions: rows.map((r) => ({
        id: r.id,
        preferred: r.preferred,
        fields: Object.fromEntries(r.fields.map(({ key, choice }) => [key, choice])),
      })),
    };
  }
  const save = (body) => f.deploy('pull-contacts', body);
  const plan = (state) => state.plans.find((p) => p.id === first.draft.id);
  return { ...f, ...first, review, decide, save, plan };
}

test('Only an administrator can compare and record a Contacts pull for this draft', (t) => {
  const f = fixture(t);
  const body = f.decide();
  for (const role of ['power', 'user']) {
    for (const action of ['contact-pull-review', 'pull-contacts'])
      assert.throws(
        () => f.deploy(action, body, { ...teacher, role }),
        (e) => e.status === 403,
      );
  }
  assert.equal(f.review().last, undefined);
  assert.equal(f.review().rows.length, 1);
  const result = f.save(body);
  assert.equal(result.pullReceipt.matched, 1);
  assert.equal(result.contactPulls[f.draft.id].source, body.source.revision);
  assert.equal(f.plan(result).revision, body.revision + 1);
  assert.equal(result.contactPulls[f.current.id], undefined);
  assert.equal(f.review(f.plan(result)).last.saved, result.pullReceipt.saved);
  const replay = f.save(body);
  assert.equal(replay.pullReplay, true);
  const changed = structuredClone(body);
  changed.decisions[0].preferred = 'A different choice';
  assert.throws(() => f.save(changed), /another Contacts pull/);
  assert.deepEqual(replay.pullReceipt, result.pullReceipt);
  assert.equal(f.plan(replay).revision, body.revision + 1);
  assert.throws(
    () => f.deploy('pull-contacts', body, { ...admin, email: 'second@gsps.edu.sg' }),
    /another Contacts pull/,
  );
});

test('A pull cannot race a teacher profile edit or a draft save', (t) => {
  const f = fixture(t);
  const before = f.decide();
  f.diy('New');
  assert.throws(() => f.save(before), /Contacts changed/);
  const after = f.decide();
  f.change(f.draft, { basicName: 'Saved' });
  assert.throws(() => f.save(after), /plan has changed/);
  assert.deepEqual(f.sql.exec('SELECT * FROM deploy_contact_pulls').slice(), []);
});

test('Review every match. Keep local name edits and reject forged source values or other planners’ locks', (t) => {
  const f = fixture(t);
  const draft = f.change(f.draft, { basicName: 'Thursday' });
  const body = f.decide(draft);
  assert.throws(() => f.save({ ...body, decisions: [] }), /every matched/);
  assert.equal(body.decisions[0].fields.basicName, 'draft');
  body.decisions[0].fields.basicName = '';
  assert.throws(() => f.save(body), /Choose/);
  const field = body.decisions[0].fields;
  field.basicName = 'Forgery';
  assert.throws(() => f.save(body), /Choose/);
  field.basicName = 'draft';
  assert.throws(
    () =>
      f.store.apply(admin, 'pull-contacts', { expectedActor: admin.email, ...body }, [
        { planId: draft.id, rowId: f.row.id, field: 'basicName', email: teacher.email },
      ]),
    /editing this cell/,
  );
  const kept = f.plan(f.save(body));
  assert.equal(kept.teachers[0].basicName, 'Thursday');
  const second = f.decide(kept);
  assert.equal(second.decisions[0].fields.basicName, 'draft');
  second.decisions[0].fields.basicName = 'contacts';
  assert.equal(f.plan(f.save(second)).teachers[0].basicName, 'Monday');
});

test('Preferred Name stays private until publication. DIY changes require reconciliation', (t) => {
  const f = fixture(t);
  const body = f.decide();
  body.decisions[0].preferred = 'Two\nLines';
  assert.throws(() => f.save(body), /one line/);
  body.decisions[0].preferred = 'Private intent';
  const result = f.save(body);
  const saved = f.plan(result);
  assert.equal(JSON.stringify(result).includes('Private intent'), false);
  assert.equal(JSON.stringify(f.sql.exec('SELECT * FROM audit')).includes('Private intent'), false);
  f.diy('Tuesday');
  const preview = f.review(saved);
  assert.equal(preview.rows[0].conflict, true);
  assert.equal(preview.rows[0].preferred, 'Private intent');
  assert.equal(preview.rows[0].incoming, 'Tuesday');
  const next = f.decide(saved);
  assert.throws(() => f.save(next), /preferred name/);
  next.decisions[0].reviewed = true;
  next.decisions[0].preferred = 'Tuesday';
  const again = f.plan(f.save(next));
  f.diy('Wednesday', 'Tuesday');
  assert.equal(f.review(again).rows[0].preferred, 'Wednesday');
  assert.equal(f.review(again).rows[0].conflict, false);
});

test('An accepted inactive status requires exact confirmation before clearing a duty', (t) => {
  const f = fixture(t);
  const draft = f.change(f.draft, { status: 'Deploy' });
  draft.safety = [{ id: id(), name: 'Recess', teachers: { 0: f.row.id } }];
  f.sql.exec('UPDATE plans SET data=? WHERE id=?', JSON.stringify(draft), draft.id);
  f.contact('save-data', {
    changes: [{ id: f.row.id, field: 'Status', expected: 'Active', value: 'Inactive', edition: f.edition }],
  });
  assert.equal(f.review(draft).rows[0].removes, true);
  const body = f.decide(draft);
  body.decisions[0].fields.status = 'contacts';
  assert.throws(() => f.save(body), /Confirm assignment/);
  assert.throws(
    () => f.save({ ...body, clearAssignmentsRevision: draft.revision - 1 }),
    /Confirm assignment/,
  );
  const updated = f.plan(f.save({ ...body, clearAssignmentsRevision: draft.revision }));
  assert.equal(updated.teachers[0].status, 'Inactive');
  assert.deepEqual(updated.safety[0].teachers, {});
});

test('Unknown source and incomplete matches fail closed and leave the previous receipt intact', (t) => {
  const f = fixture(t);
  const done = f.save(f.decide());
  const saved = f.plan(done);
  f.sql.exec('DELETE FROM publications');
  f.sql.exec('DELETE FROM contact_profiles');
  assert.throws(() => f.review(saved), /previously matched/);
  f.sql.exec('DELETE FROM contacts_source');
  assert.throws(() => f.review(saved), /unavailable/);
  assert.equal(f.sql.exec('SELECT * FROM deploy_pull_receipts').length, 1);
});
