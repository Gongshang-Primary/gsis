import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Contacts, contactsFetch } from './contacts.mjs';
import { contacts as routing } from './wa.mjs';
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
  return { contacts, rows, publish, request, save, edit, routed: () => routing(sql) };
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
  const changes = [edit('Preferred Name', 'Jane'), edit('Mobile No', '8123 4567')];
  save(changes, reader, receipt);
  assert.equal(save(changes, reader, receipt).saved, true);
  assert.equal(request(reader, 'save-receipt', { requestId: receipt }).saved, true);
  assert.equal(request(admin, 'save-receipt', { requestId: receipt }).saved, false);
  assert.deepEqual(request(reader, 'diy').rows[0].values, ['Jane', '81234567']);
  assert.throws(() => save(changes, reader), /changed/);
  assert.throws(() => request(reader, 'save-diy', { expectedActor: admin.email }), /Account changed/);
  publish([{ ...rows[0], id: id(), ttbName: 'Changed' }]);
  assert.equal(request(reader, 'bootstrap').people[0].preferredName, 'Jane');
  publish([{ ...rows[0], staffId: id() }]);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
});
test('school users can find inactive staff without private fields or profile permissions', (t) => {
  const { rows, publish, request, save, edit, routed } = fixture(t);
  assert.deepEqual(request(reader, 'bootstrap').inactivePeople, []);
  publish([{ ...rows[0], status: 'Inactive' }, rows[1]]);
  request(admin, 'add-contact', {
    requestId: id(), name: 'Three', status: 'Inactive', email: 'former@gsps.edu.sg',
  });
  const extra = request(admin, 'data').rows.find((r) => r.directoryOnly);
  save([
    edit('GSPS email', 'one@gsps.edu.sg'),
    edit('GSPS email', 'two@gsps.edu.sg', 1),
    edit('Statutory Name', 'Private name'),
    edit('Mobile No', '81234567'),
    edit('Day of Birth', '15'),
    edit('Month of birth', '6'),
    { id: extra.id, field: 'Role', expected: '', value: 'HOD' },
  ]);
  const full = request(admin, 'bootstrap');
  assert.equal(full.inactivePeople.find((p) => p.id === rows[0].id).mobile, '81234567');
  const power = { email: 'power@gsps.edu.sg', role: 'power' };
  request(admin, 'users', {
    revision: full.access.revision, operation: 'add', role: 'power', emails: power.email,
  });
  for (const user of [reader, power]) {
    const state = request(user, 'bootstrap');
    assert.deepEqual(state.people.map((p) => p.name), ['Two']);
    assert.deepEqual(state.inactivePeople, [
      { id: rows[0].id, name: 'One', role: '', active: 'N', status: 'Inactive' },
      { id: extra.id, name: 'Three', role: 'HOD', active: 'N', status: 'Inactive' },
    ]);
    assert.equal(state.access, undefined);
    assert.throws(() => request(user, 'save-data', {
      requestId: id(), changes: [edit('Status', 'Active', 0, 'Inactive')],
    }), /Administrator/);
  }
  const former = { email: 'former@gsps.edu.sg', role: 'user' };
  assert.throws(() => request(former, 'diy'), /link your school email/);
  assert.throws(() => save([{ id: extra.id, field: 'Mobile No', expected: '', value: '81234567' }], former),
    /link your school email/);
  assert.deepEqual(request(power, 'data').rows.map((p) => p.name), ['Two']);
  assert.deepEqual(routed().map((p) => p.name), ['Two']);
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
    changes: [{ id: self.id, field: 'Preferred Name', expected: '', value: 'Test Name' }],
  });
  publish(rows);
  assert.equal(request(reader, 'bootstrap').people.length, 3);
  assert.equal(request(reader, 'diy').rows[0].values[0], 'Test Name');
  assert.throws(() => request(admin, 'add-contact', { ...item, requestId: id() }), /exists/);
});
test('inactive published profiles retain identity and require an administrator and current edition to reactivate', (t) => {
  const { rows, publish, request, save, edit, routed } = fixture(t);
  publish([{ ...rows[0], status: 'Inactive' }, rows[1]]);
  const [inactive, visible] = request(admin, 'data').rows;
  assert.equal(inactive.id, rows[0].id);
  assert.equal(inactive.status, 'Inactive');
  assert.equal(inactive.directoryOnly, false);
  assert.equal(visible.status, 'Active');
  save([edit('GSPS email', email), edit('Mobile No', '81234567')]);
  assert.equal(request(admin, 'data').rows[0].values[0], email);
  const activate = edit('Status', 'Active', 0, 'Inactive');
  assert.throws(() => save([activate]), /Refresh before saving/);
  assert.ok(Number.isSafeInteger(inactive.edition));
  save([{ ...activate, edition: inactive.edition }]);
  assert.equal(routed()[0].id, rows[0].staffId);
  assert.equal(request(reader, 'bootstrap').people[0].status, 'Active');
  save([{ ...edit('Status', 'Inactive', 0, 'Active'), edition: inactive.edition }]);
  assert.throws(() => request(admin, 'add-contact', { requestId: id(), name: 'ONE' }), /exists/);
  assert.throws(() => save([edit('GSPS email', email, 1)]), /one current contact/);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
  assert.deepEqual(routed(), []);
  const revision = request(admin, 'bootstrap').access.revision;
  request(admin, 'users', { revision, operation: 'add', role: 'power', emails: email });
  const power = { ...reader, role: 'power' };
  for (const user of [admin, power]) {
    assert.deepEqual(request(user, 'bootstrap').people.map((p) => p.id), [visible.id]);
  }
  assert.deepEqual(request(power, 'data').rows.map((p) => p.id), [visible.id]);
  publish([{ ...rows[0], id: id() }]);
  assert.equal(request(power, 'diy').rows[0].values[1], '81234567');
  assert.equal(routed()[0].id, rows[0].staffId);
});

test('directory contacts support blank email and reversible admin status without routing inactive records', (t) => {
  const { request, save, routed } = fixture(t);
  const add = (name, status, address) =>
    request(admin, 'add-contact', { name, status, email: address, requestId: id() });
  add('One (FAJT)');
  add('Two', 'Active', '');
  add('Three', 'Inactive', email);
  assert.throws(() => add('Other', 'Deploy'), /Active or Inactive/);
  assert.throws(() => add('three'), /exists/);
  assert.throws(() => add('Other', 'Active', email), /exists/);
  assert.throws(() => add('Other', 'Active', 'wrong'), /valid/);
  const list = () => request(reader, 'bootstrap').people.map((r) => r.name);
  assert.deepEqual(list(), ['One (FAJT)', 'Two']);
  assert.equal(routed().length, 2);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
  const entry = request(admin, 'data').rows.find((r) => r.name === 'Three');
  assert.equal(entry.directoryOnly, true);
  assert.equal(entry.status, 'Inactive');
  const change = (value, expected = 'Inactive') => ({ id: entry.id, field: 'Status', expected, value });
  assert.throws(() => save([change('Deploy')]), /Active or Inactive/);
  save([change('Active'), { id: entry.id, field: 'Mobile No', expected: '', value: '81234567' }]);
  assert.throws(() => save([change('Active')]), /Record changed/);
  assert.deepEqual(list(), ['One (FAJT)', 'Two', 'Three']);
  assert.equal(request(reader, 'diy').rows[0].id, entry.id);
  assert.throws(() => save([change('Inactive', 'Active')], reader), /cannot edit/);
  assert.equal(routed().find((r) => r.email === email).mobile, '81234567');
  save([change('Inactive', 'Active')]);
  assert.throws(() => request(reader, 'diy'), /link your school email/);
  assert.deepEqual(list(), ['One (FAJT)', 'Two']);
  assert.equal(routed().some((r) => r.email === email), false);
  assert.equal(request(admin, 'data').rows.find((r) => r.id === entry.id).values[2], '81234567');
});

test('directory labels support school filters without creating roles, groups or Deploy edits', (t) => {
  const { contacts, rows, publish, request, save, edit, routed } = fixture(t);
  const labels = [
    'Basic Name',
    'Role',
    'EO Appt Level',
    'Appointment Status',
    'Employment Modifier',
    'Subject Modifier',
    'MK Modifier',
  ];
  const details = ['Example', 'HOD', 'SL', 'Acting', 'SC', 'Music', 'MK'];
  publish(rows);
  request(admin, 'add-contact', { requestId: id(), name: 'Example (MK)', email });
  const info = () => request(admin, 'data');
  const data = info();
  assert.deepEqual(data.directoryFields, labels);
  assert.equal(data.fields.length, 8);
  assert.equal(data.rows[0].directoryValues, undefined);
  const extra = data.rows.find((row) => row.directoryOnly);
  assert.deepEqual(extra.directoryValues, labels.map(() => ''));
  const changes = labels.map((field, i) => ({ id: extra.id, field, value: details[i], expected: '' }));
  for (const { field, value } of changes) assert.throws(() => save([edit(field, value)]), /cannot edit/);
  assert.throws(() => save([{ ...changes[6], value: 'Primary' }]), /Choose MK/);
  assert.throws(() => save([changes[0]], reader), /cannot edit/);
  assert.throws(() => save([{ ...changes[0], field: 'groups' }]), /cannot edit/);
  save(changes);
  assert.throws(() => save([changes[6]]), /changed/);
  assert.deepEqual(info().rows.find((r) => r.id === extra.id).directoryValues, details);
  const display = () => request(reader, 'bootstrap').people.find((r) => r.id === extra.id);
  const person = display();
  assert.equal(person.name, 'Example (MK)');
  assert.deepEqual(
    [person.basicName, person.role, person.eoApptLevel, person.appointmentStatus,
      person.employment, person.subject, person.mk],
    details,
  );
  assert.equal(person.formalRole, '');
  assert.deepEqual(person.groups, []);
  assert.deepEqual(person.teachingAssignments, []);
  assert.equal(contacts.role(email), 'user');
  assert.equal(request(reader, 'diy').directoryFields, undefined);
  assert.equal(request(reader, 'diy').rows[0].directoryValues, undefined);
  publish([{ ...rows[0], id: id() }]);
  assert.equal(display().mk, 'MK');
  save([{ ...changes[6], value: '', expected: 'MK' }]);
  assert.equal(display().mk, '');
  assert.equal(display().role, 'HOD');
  const fields = Object.keys(routed().find((r) => r.email === email)).sort();
  assert.deepEqual(fields, ['email', 'id', 'mobile', 'name']);
});
test('A teacher changes only the preferred name and mobile. The signature uses the current record.',t=>{
  const {rows,publish,request,save,edit}=fixture(t);
  publish(rows);
  save([edit('GSPS email',email),edit('Statutory Name','Legal Name')]);
  assert.deepEqual(request(reader,'diy').fields,['Preferred Name','Mobile No']);
  assert.deepEqual(request(reader,'signature'),{email,name:'Legal Name',title:'Teacher'});
  for (const key of ['Statutory Name','GSPS email','Role','Basic Name','Status','staffId','EXT','iCON email','CES email'])
    assert.throws(()=>save([edit(key,'Other')],reader),/cannot edit/);
  save([edit('Preferred Name','New Name'),edit('Mobile No','9123 4567')],reader);
  const [person]=request(reader,'bootstrap').people;
  assert.equal(person.statutoryName,'Legal Name');
  assert.equal(person.preferredName,'New Name');
  assert.equal(person.name,'One');
  assert.deepEqual(request(reader,'signature'),{email,name:'New Name',title:'Teacher'});
  save([edit('Preferred Name','',0,'New Name')],reader);
  assert.equal(request(reader,'signature').name,'Legal Name');
});

test('A duplicate or unusable mobile cannot silence an existing route or partially save a personal name',t=>{
  const {rows,publish,save,edit,request,routed}=fixture(t);
  publish(rows);
  save([edit('GSPS email',email),edit('Mobile No','91234567',1)]);
  for(const number of ['12345678','123','9123 4567']){
    assert.throws(()=>save([edit('Preferred Name','Never'),edit('Mobile No',number)],reader),/mobile/i);
    assert.deepEqual(request(reader,'diy').rows[0].values,['','']);
  }
  assert.throws(()=>save([edit('Mobile No','91234567')]),/mobile/i);
  assert.equal(routed().filter(r=>r.mobile==='91234567').length,1);
  save([edit('Mobile No','81234567')],reader);
  assert.equal(routed().find(r=>r.email===email).id,rows[0].staffId);
  save([edit('Mobile No','',0,'81234567')],reader);
  assert.ok(!routed().find(r=>r.email===email).mobile);
});

test('A saved DIY reference cannot confirm a different employee or an account that has lost access',t=>{
  const {publish,rows,edit,save,request}=fixture(t);
  publish(rows);
  save([edit('GSPS email',email)]);
  const key=id();
  const read=()=>request(reader,'save-receipt',{requestId:key}).saved;
  const changes=[edit('Mobile No','81234567')];
  save(changes,reader,key);
  assert.equal(read(),true);
  assert.throws(()=>save([edit('GSPS email',email)],reader,key),/reference|cannot edit/);
  assert.throws(()=>save([edit('Mobile No','81234568')],reader,key),/reference/);
  save([edit('GSPS email','',0,email),edit('GSPS email',email,1)]);
  assert.equal(read(),false);
  assert.throws(()=>save([edit('Mobile No','81234567',1)],reader,key),/reference/);
  assert.deepEqual(request(reader,'diy').rows[0].values,['','']);
  publish([{...rows[1],status:'Inactive'}]);
  assert.equal(read(),false);
  assert.throws(()=>request(reader,'signature'),/link/);
});
test('An omitted teacher keeps the school address until a deliberate unlink',t=>{
  const {publish,rows,edit,save,request}=fixture(t);
  publish(rows);
  save([edit('GSPS email',email),edit('Mobile No','91234567')]);
  publish([rows[1]]);
  assert.throws(()=>save([edit('GSPS email',email,1)]),/one current contact/);
  assert.throws(()=>save([edit('Mobile No','91234567',1)]),/mobile/i);
  publish(rows);
  assert.equal(request(reader,'diy').rows[0].id,rows[0].id);
  save([edit('GSPS email','',0,email),edit('GSPS email',email,1)]);
  assert.equal(request(reader,'diy').rows[0].id,rows[1].id);
});
