import { reviewedAction } from '../tests/fixtures/deploy.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../server/store.mjs';
import { Contacts } from '../server/contacts.mjs';
import { contacts } from '../server/wa.mjs';

function fixture(t, status = 'Active') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = () => [...rows];
    return rows;
  }};
  const admin = { role: 'admin', email: 'admin@gsps.edu.sg' };
  const store = new Store(sql);
  const directory = new Contacts(sql, store, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const apply = (op, body = {}, user = admin) =>
    reviewedAction(store, user, op, { expectedActor: user.email, ...body });
  const draft = apply('create', {name: 'A'}).plans[0];
  const read = () => directory.run(admin, 'data').rows;
  directory.run(admin, 'add-contact', {
    requestId: crypto.randomUUID(), expectedActor: admin.email, name: 'Initial',
    email: 'example@gsps.edu.sg', status,
  });
  const list = () => directory.refreshTeachers(admin, {
    expectedActor: admin.email, planId: draft.id, independent: true,
  }).contacts;
  const [choice] = list();
  const body = {
    id: draft.id, revision: draft.revision, contactId: choice.id,
    expectedStatus: choice.status, expectedBasicName: choice.basicName, expectedName: choice.name, basicName: 'Teacher',
  };
  function publishReviewed(plan) {
    const target = {id:plan.id, revision:plan.revision};
    const review = apply('contact-pull-review', target);
    const decisions = review.rows.map(row => ({
      id:row.id, preferred:row.preferred,fields:Object.fromEntries(row.fields.map(field => [field.key,'draft'])),
    }));
    const saved = apply('pull-contacts', {...target, source:review.source,operationId:crypto.randomUUID(),decisions});
    return apply('publish',{id:plan.id,revision:saved.pullReceipt.revision});
  }
  return { sql, admin, store, directory, list, read, apply, body, publishReviewed };
}

test('a new draft row keeps the permanent identity and publication never duplicates it', t => {
  const { sql, apply, publishReviewed, body, list, read, admin, directory } = fixture(t);
  const [profile] = sql.exec('SELECT * FROM contact_profiles');
  assert.deepEqual(list(), [{id: body.contactId, name: 'Initial', basicName: 'Initial', status: 'Active'}]);
  const before = read();
  const draft = apply('link-teacher', {...body, staffId:crypto.randomUUID(), status:'Deploy'}).plans[0];
  const [row] = draft.teachers;
  assert.equal(row.staffId, profile.staff);
  assert.notEqual(row.id, profile.staff);
  assert.notEqual(row.id, body.contactId);
  assert.equal(row.status, 'Active');
  assert.equal(row.ttbName, 'Teacher');
  assert.deepEqual(read(), before);
  assert.deepEqual(list(), []);
  assert.equal(draft.audit[0].action, 'link-teacher');
  assert.throws(() => apply('link-teacher', {...body, revision:draft.revision}), /already linked/);
  publishReviewed(draft);
  assert.equal(read().length, 1);
  assert.equal(read()[0].directoryOnly, false);
  assert.equal(directory.run(admin, 'bootstrap').people.length, 1);
  assert.equal(contacts(sql).length, 1);
  assert.equal(contacts(sql)[0].id, profile.staff);
  assert.deepEqual(sql.exec('SELECT * FROM contact_profiles')[0], profile);
  const second = apply('create', {name:'B'}).plans.find(p => p.name === 'B');
  apply('publish', {id:second.id, revision:second.revision});
  assert.deepEqual(read(), before);
});

test('reject unauthorized, stale, conflicting and published plan links without a plan change', t => {
  const { sql, apply, publishReviewed, body, store, admin } = fixture(t);
  const start = store.read(admin);
  assert.throws(() => apply('link-teacher',body,{...admin,role:'power'}), /Administrator/);
  assert.throws(() => apply('link-teacher',{...body, expectedActor:'other'}), /Account changed/);
  assert.throws(() => apply('link-teacher',{...body, revision:0}), /plan has changed/);
  for (const change of [{expectedName:'changed'}, {contactId:crypto.randomUUID()}, {expectedStatus:'Inactive'}])
    assert.throws(() => apply('link-teacher',{...body,...change}), /Contact changed/);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)',crypto.randomUUID(),JSON.stringify({email:'EXAMPLE@gsps.edu.sg'}));
  assert.throws(() => apply('link-teacher',body), /duplicate/);
  assert.deepEqual(store.read(admin), start);
  const latest = publishReviewed(body).plans[0];
  assert.throws(() => apply('link-teacher',{...body, revision:latest.revision}), /unpublished/);
});

test('inactive profiles stay inactive and distinct staff cannot collide by basic name', t => {
  const { directory, admin, apply, publishReviewed, body, read, sql } = fixture(t,'Inactive');
  const draft = apply('link-teacher',body).plans[0];
  assert.equal(draft.teachers[0].status, 'Inactive');
  directory.run(admin,'add-contact',{expectedActor:admin.email, requestId:crypto.randomUUID(), name:'Another'});
  const other = read().find(r => r.name==='Another');
  assert.throws(() => apply('link-teacher', {
    ...body, revision:draft.revision, contactId:other.id, expectedName:'Another', expectedBasicName:'Another',
    expectedStatus:'Active', basicName:' TEACHER ',
  }), /existing teacher/);
  publishReviewed(draft);
  const view = directory.run(admin,'bootstrap');
  assert.equal(view.inactivePeople.length,1);
  assert.equal(view.people.length,1);
  assert.equal(contacts(sql).length,1);
});
