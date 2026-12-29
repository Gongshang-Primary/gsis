import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite, suiteFetch } from './suite.mjs';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const result = db.prepare(query).all(...args);
      result.toArray = () => result.slice();
      return result;
    },
  };
  sql.exec('CREATE TABLE publications(data TEXT NOT NULL)');
  sql.exec('CREATE TABLE auth_sessions(id TEXT PRIMARY KEY,email TEXT)');
  return new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
}
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const user = { email: 'staff@gsps.edu.sg', role: 'user' };
const guest = { email: '', role: 'user' };
test('school defaults, distinct roles, same school only and revocation', (t) => {
  const s = fixture(t);
  for (const app of ['lord', 'venues', 'calendar', 'roster', 'overlord', 'starlord', 'layout']) {
    assert.equal(
      s.role(app, user.email),
      ['lord', 'venues', 'calendar', 'roster'].includes(app) ? 'user' : null,
    );
    assert.equal(s.role(app, 'someone@gsps.edu.sg.other'), null);
    assert.equal(s.role(app, ''), ['layout', 'starlord'].includes(app) ? 'user' : null);
    assert.deepEqual(
      s.run(app, 'state', admin).access.members.map((m) => m.role),
      ['admin', 'admin'],
    );
    assert.throws(() => s.run(app, 'members', user, { expectedActor: user.email }), /Administrator|Access/);
  }
  const directory = s.run('roster', 'state', admin).access;
  s.sql.exec("INSERT INTO auth_sessions VALUES ('roster:one',?),('calendar:one',?)", user.email, user.email);
  const body = {
    expectedActor: admin.email,
    revision: directory.revision,
    operation: 'add',
    emails: user.email,
    role: 'power',
  };
  const changed = s.run('roster', 'members', admin, body);
  assert.equal(s.role('roster', user.email), 'power');
  assert.equal(s.role('calendar', user.email), 'user');
  assert.equal(s.sql.exec("SELECT email FROM auth_sessions WHERE id='roster:one'")[0].email, '');
  assert.equal(s.sql.exec("SELECT email FROM auth_sessions WHERE id='calendar:one'")[0].email, user.email);
  assert.throws(() => s.run('roster', 'state', user), /Access/);
  s.run('roster', 'members', admin, { ...body, operation: 'remove', revision: changed.revision });
  assert.equal(s.role('roster', user.email), 'user');
});
test('public views project published data only. Anonymous POST rejected before storage', async (t) => {
  const s = fixture(t);
  s.sql.exec(
    'INSERT INTO publications VALUES(?)',
    JSON.stringify({
      name: 'Term',
      teachers: [{ ttbName: 'private' }],
      venues: [{ unit: 'A1', id: 1, notes: 'private' }],
      ip: { venues: { 1: { form: '1P', notes: 'private' } } },
    }),
  );
  const state = s.run('layout', 'state', guest);
  assert.equal(state.plan.ip.venues[1].form, '1P');
  assert.doesNotMatch(JSON.stringify(state), /private|@gsps/);
  for (const app of ['starlord', 'layout', 'overlord', 'calendar', 'venues', 'lord', 'roster']) {
    const url = 'https://gsis.gsps.edu.sg/' + app + '/api/';
    const env = {
      GOOGLE_CLIENT_ID: 'placeholder',
      SCHOOL: { getByName: () => ({ fetch: () => new Response('Public') }) },
    };
    const result = await suiteFetch(new Request(url + 'state'), env, app);
    assert.equal(result.status, ['layout', 'starlord'].includes(app) ? 200 : 401);
    assert.equal((await suiteFetch(new Request(url + 'save', { method: 'POST' }), env, app)).status, 401);
  }
});
test('LORD school users book but cannot change inventory or see private details of other bookings', (t) => {
  const s = fixture(t);
  const write = (app, user, revision, data) =>
    s.run(app, 'save', user, { expectedActor: user.email, revision, data });
  const item = { action: 'item', name: 'Cameras', capacity: 5, enabled: true, buffer: 10, location: 'Desk' };
  const base = write('overlord', admin, 0, item);
  assert.throws(() => write('lord', user, 1, item), /OVERLORD/);
  const booking = write('lord', user, 1, {
    action: 'book',
    item: base.data.items[0].id,
    date: '2027-08-02',
    from: '08:00',
    to: '10:00',
    requested: 3,
    owner: admin.email,
    notes: 'Personal',
  });
  assert.equal(booking.data.bookings[0].owner, user.email);
  const other = { email: 'other@gsps.edu.sg', role: 'user' };
  assert.doesNotMatch(JSON.stringify(s.run('lord', 'state', other)), /Personal|staff@/);
  assert.doesNotMatch(JSON.stringify(s.run('starlord', 'state', guest)), /Personal|staff@|Desk/);
  assert.throws(
    () => write('lord', other, 2, { action: 'cancel', id: booking.data.bookings[0].id }),
    /open booking/,
  );
});

test('R uses published staff only, settings are visible to school and only admin can save settings', async (t) => {
  const { defaultQuotaSettings } = await import('../public/roster-quota.js');
  const s = fixture(t);
  const settings = { ...defaultQuotaSettings(), siuePercent: 175 };
  const save = (actor, data, revision = 0) =>
    s.run('roster', 'save', actor, { data, revision, expectedActor: actor.email });
  const power = { email: 'officer@gsps.edu.sg', role: 'power' };
  s.members.get('roster').write(admin.email, power.email, null, 'power');
  assert.throws(() => save(user, { quotaSettings: settings }), /administrators/);
  assert.throws(() => save(power, { quotaSettings: settings }), /administrators/);
  assert.throws(() => save(admin, { quotaSettings: { ...settings, weeklyPeriods: -2 } }), /positive/);
  const saved = save(admin, { quotaSettings: settings });
  assert.equal(saved.data.quotaSettings.siuePercent, 175);
  assert.deepEqual(saved.quotaInputs.staff, []);
  const person = {
    id: crypto.randomUUID(),
    staffId: crypto.randomUUID(),
    ttbName: 'Example',
    status: 'Deploy',
  };
  s.sql.exec(
    'INSERT INTO publications VALUES(?)',
    JSON.stringify({ name: 'UAT', revision: 2, teachers: [person] }),
  );
  const state = (actor) => s.run('roster', 'state', actor);
  assert.equal(state(admin).quotaInputs.staff[0].id, person.staffId);
  for (const actor of [power, user]) {
    const read = state(actor);
    assert.equal(read.data.quotaSettings.siuePercent, 175);
    assert.equal(read.quotaInputs, undefined);
    assert.doesNotMatch(JSON.stringify(read), /Example/);
  }
  save(power, { onDuty: { '2027-01-05': [user.email] } }, 1);
  assert.equal(state(user).quotaInputs.staff[0].id, person.staffId);
  assert.equal(state(power).quotaInputs, undefined);
  save(power, { onDuty: {} }, 2);
  assert.equal(state(user).quotaInputs, undefined);
});
