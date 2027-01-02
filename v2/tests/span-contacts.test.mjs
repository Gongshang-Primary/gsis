import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../server/store.mjs';
import { reportingChoices } from '../server/span-contacts.mjs';
import { officers, hierarchy } from '../public/span-policy.js';
import { importedLines } from '../public/span-import.js';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = () => [...rows];
    return rows;
  }};
  const store = new Store(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS contact_profiles(staff TEXT PRIMARY KEY, data TEXT NOT NULL)');
  const admin = { role: 'admin', email: 'admin@example.test' };
  const apply = (action, body, user = admin) => store.apply(user, action, { expectedActor: user.email, ...body }).plans[0];
  const { id } = apply('create', { name: 'Draft' });
  const plan = apply('teachers', { id, edits: ['One', 'Two'].map((basicName, i) => ({
    id: crypto.randomUUID(), added: true, values: { basicName, status: i ? 'Inactive' : 'Deploy' },
  })) });
  const profile = (name, status, level) => {
    const staff = crypto.randomUUID();
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', staff, JSON.stringify({
      directoryName: name, directoryId: crypto.randomUUID(), directoryEoLevel: level,
      directoryRole: 'Role', directoryStatus: status, mobile: 'private', email: 'private@example.test',
    }));
    return staff;
  };
  const leader = profile('Head', 'Active', 'SL');
  profile('Support', 'Active', '');
  profile('One', 'Active', 'SL');
  profile('Inactive', 'Inactive', '');
  const pub = structuredClone(plan);
  pub.teachers.forEach((row) => { row.status = 'Active'; });
  sql.exec('INSERT INTO publications VALUES(?)', JSON.stringify(pub));
  const body = { id, revision: plan.revision, expectedActor: admin.email };
  const list = (user = admin) => reportingChoices(store, user, body).rows;
  return { sql, store, admin, apply, plan, leader, body, list };
}

test('only administrators opt in, without exposing a directory or changing teaching status', (t) => {
  const { store, admin, apply, plan, leader, body, list } = fixture(t);
  const candidates = list(), power = { ...admin, role: 'power' };
  assert.deepEqual(candidates.map((o) => o.name).sort(), ['Head', 'Support', 'Two']);
  assert.ok(!JSON.stringify(candidates).includes('private'));
  for (const o of candidates) assert.deepEqual(Object.keys(o), ['id', 'name', 'role', 'leader']);
  assert.throws(() => list(power), /administrator/);
  const [head, support] = ['Head', 'Support'].map((n) => candidates.find((c) => c.name === n));
  const span = { [plan.teachers[0].id]: support.id, [support.id]: head.id };
  const command = { ...body, span, spanContacts: candidates };
  assert.throws(() => apply('span', command, power), /administrator/);
  assert.throws(() => apply('span', { ...command, spanContacts: [...candidates, head] }), /unavailable/);
  assert.throws(() => apply('span', { ...command, spanContacts: [{ ...head, leader: false }] }), /unavailable/);
  const next = apply('span', command);
  for (const key of ['teachers', 'ip', 'placements', 'safety', 'offloads'])
    assert.deepEqual(next[key], plan[key]);
  assert.equal(next.teachers[1].status, 'Inactive');
  assert.deepEqual(hierarchy(officers(next), span).layers.map((l) => l[0].name), ['Head', 'Support', 'One']);
  assert.equal(store.read(admin, true).plans[0].spanContacts.find((o) => o.name === 'Head').staffId, leader);
  assert.ok(!JSON.stringify(store.read(power)).includes(leader));
  const copy = apply('duplicate', { id: plan.id, name: 'Copy', revision: next.revision });
  assert.deepEqual(copy.span, next.span);
  assert.deepEqual(copy.spanContacts, next.spanContacts);
});

test('stale selection and invalid lines fail without saving', (t) => {
  const { sql, apply, store, leader, admin, body, list, plan } = fixture(t);
  const rows = list();
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryStatus','Inactive') WHERE staff=?", leader);
  assert.throws(() => apply('span', { ...body, span: {}, spanContacts: rows }), /unavailable/);
  assert.throws(() => apply('span', { ...body, span: { bogus: 'other' } }), /current officers/);
  assert.deepEqual(store.read(admin).plans[0], plan);
});

test('exact-name import preserves omissions and rejects duplicate names, SL reassignment and cycles', (t) => {
  const { plan, list } = fixture(t);
  const staff = officers({ ...plan, spanContacts: list() });
  const id = (name) => [...staff.values()].find((o) => o.name === name).id;
  const links = importedLines(staff, {}, [['One', 'Support'], ['Support', 'Head']]);
  assert.deepEqual(importedLines(staff, links, [['One', '']]), { [id('Support')]: id('Head') });
  for (const input of [[['One', 'head']], [['Unknown', 'Head']], [['Head', 'One']],
    [['Support', 'One']], [['One', 'One']], [['One', 'Head'], ['One', '']]])
    assert.throws(() => importedLines(staff, links, input));
  staff.set('other', { id: 'other', name: 'Head' });
  assert.throws(() => importedLines(staff, links, [['One', 'Head']]), /ambiguous/);
});
