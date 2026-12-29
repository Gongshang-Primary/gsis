import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Contacts, contactsFetch } from './contacts.mjs';
import { Store } from './store.mjs';
import { authenticate, signIn } from './auth.mjs';
const email = 'reader@gsps.edu.sg';
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const reader = { email, role: 'user' };
const id = () => crypto.randomUUID();
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...params) {
      const result = db.prepare(query).all(...params);
      result.toArray = () => Array.from(result);
      return result;
    },
  };
  const store = new Store(sql);
  const contacts = new Contacts(sql, store, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const rows = [
    { id: id(), staffId: id(), status: 'Deploy', ttbName: 'One' },
    { id: id(), staffId: id(), status: 'Active', ttbName: 'Two' },
  ];
  const publish = (teachers) =>
    sql.exec('INSERT INTO publications (data) VALUES(?)', JSON.stringify({ teachers }));
  const request = (user, action, body) =>
    contacts.run(user, action, body ? { expectedActor: user.email, ...body } : null);
  const save = (changes, user = admin, key = id()) =>
    request(user, user === admin ? 'save-data' : 'save-diy', { requestId: key, changes });
  const edit = (field, value, idx = 0, expected = '') => ({ id: rows[idx].id, field, value, expected });
  return { contacts, rows, publish, request, save, edit };
}
test('all school accounts can read Contacts, but a profile edit requires a unique published identity', (t) => {
  const { contacts, rows, publish, request, save, edit } = fixture(t);
  assert.equal(contacts.role(email), 'user');
  assert.equal(contacts.role('someone@other.example'), null);
  assert.equal(contacts.role('admin@gsps.edu.sg.other.example'), null);
  assert.equal(request(reader, 'bootstrap').access, undefined);
  assert.throws(() => request(reader, 'data'), /Administrator/);
  assert.throws(() => request(reader, 'users', { operation: 'add' }), /Administrator/);
  assert.throws(() => request(reader, 'save-signature-settings', { subjects: [] }), /Administrator/);
  publish(rows);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
  assert.throws(() => save([edit('GSPS email', email), edit('GSPS email', email, 1)]), /one current contact/);
  assert.throws(() => save([edit('GSPS email', 'other@gsps.edu.sg.evil')]), /valid/);
  save([edit('GSPS email', email)]);
  assert.equal(request(reader, 'diy').rows.length, 1);
  assert.throws(() => save([edit('Mobile No', '81234567', 1)], reader), /cannot edit/);
  assert.throws(() => save([edit('GSPS email', 'other@gsps.edu.sg')], reader), /cannot edit/);
  assert.throws(() => save([edit('Mobile No', '123')], reader), /eight digit/);
  const receipt = id();
  const changes = [edit('Statutory Name', 'Jane'), edit('Mobile No', '8123 4567')];
  save(changes, reader, receipt);
  assert.equal(save(changes, reader, receipt).saved, true);
  assert.equal(request(reader, 'save-receipt', { requestId: receipt }).saved, true);
  assert.equal(request(admin, 'save-receipt', { requestId: receipt }).saved, false);
  assert.deepEqual(request(reader, 'diy').rows[0].values, ['Jane', '81234567']);
  assert.throws(() => save(changes, reader), /changed/);
  assert.throws(() => request(reader, 'save-diy', { expectedActor: admin.email }), /Account changed/);
  publish([{ ...rows[0], id: id(), ttbName: 'Changed' }]);
  assert.equal(request(reader, 'bootstrap').people[0].statutoryName, 'Jane');
  publish([{ ...rows[0], staffId: id() }]);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
});
test('Contacts roles, signature configuration and access are independent of Deploy', (t) => {
  const { contacts, request } = fixture(t);
  const revision = request(admin, 'bootstrap').access.revision;
  request(admin, 'users', { revision, operation: 'add', role: 'power', emails: email });
  assert.equal(contacts.role(email), 'power');
  assert.equal(request({ ...reader, role: 'power' }, 'data').editable, false);
  assert.throws(
    () =>
      request(admin, 'users', {
        revision: contacts.members.read().revision,
        operation: 'remove',
        emails: admin.email,
      }),
    /two administrators/,
  );
  request(admin, 'save-signature-settings', { subjects: ['EL'], expectedRevision: 0 });
  assert.deepEqual(request(admin, 'bootstrap').signatureSettings.subjects, ['EL']);
  assert.throws(
    () => request(admin, 'save-signature-settings', { subjects: ['CL'], expectedRevision: 0 }),
    /changed/,
  );
});
test('school sign in shares identity, checks Contacts access and rejects cross origin writes', async () => {
  const origin = 'https://gsis.gsps.edu.sg';
  const env = {
    GOOGLE_CLIENT_ID: 'test',
    SCHOOL: {
      getByName: () => ({
        lookupSession: (key, contacts) =>
          contacts && key.startsWith('school-v2:') ? { email, role: 'user', exp: Date.now() } : null,
      }),
    },
  };
  const screen = await signIn(env, true);
  assert.match(screen.headers.get('Set-Cookie'), /^__Host-gsis_school_v2_contacts_login=/);
  assert.match(await screen.text(), /\/contacts\/api\/login/);
  const headers = {
    Cookie: '__Host-gsis_school_v2=sample',
    Origin: 'https://other.example',
    'Content-Type': 'application/json',
  };
  const req = new Request(origin + '/contacts/api/save-diy', { method: 'POST', headers, body: '{}' });
  assert.equal(await authenticate(req, env), null);
  assert.equal((await authenticate(req, env, true)).user.email, email);
  assert.equal((await contactsFetch(req, env)).status, 403);
  assert.equal((await contactsFetch(new Request(origin + '/contacts/api/bootstrap'), env)).status, 401);
  assert.equal(
    (
      await contactsFetch(
        new Request(origin + '/contacts/api/state', { headers: { Cookie: headers.Cookie } }),
        env,
      )
    ).status,
    404,
  );
});
test('directory only contacts require admin and survive publication with DIY linked by email', (t) => {
  const { request, publish, rows } = fixture(t);
  const item = { email, name: 'Independent', requestId: id() };
  assert.throws(() => request(reader, 'add-contact', item), /Administrator/);
  request(admin, 'add-contact', item);
  request(admin, 'add-contact', item);
  assert.equal(request(reader, 'bootstrap').people.length, 1);
  const [self] = request(reader, 'diy').rows;
  request(reader, 'save-diy', {
    requestId: id(),
    changes: [{ id: self.id, field: 'Statutory Name', expected: '', value: 'Test Name' }],
  });
  publish(rows);
  assert.equal(request(reader, 'bootstrap').people.length, 3);
  assert.equal(request(reader, 'diy').rows[0].values[0], 'Test Name');
  assert.throws(() => request(admin, 'add-contact', { ...item, requestId: id() }), /exists/);
});
