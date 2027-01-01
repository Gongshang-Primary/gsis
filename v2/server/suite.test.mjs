import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { equipmentRequest, initialise } from './equipment-db.mjs';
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
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT NOT NULL)');
  return new Suite(sql, {
    ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg',
  });
}
async function withEquipment(t, suite) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default {}',
      d1Databases: ['EQUIPMENT'],
    }),
  );
  t.after(() => mf.dispose());
  return {
    suite,
    sql: suite.sql,
    env: { EQUIPMENT: await mf.getD1Database('EQUIPMENT') },
  };
}
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const user = { email: 'staff@gsps.edu.sg', role: 'user' };
const guest = { email: '', role: 'user' };
test('school defaults, distinct roles, same school only and revocation', async (t) => {
  const s = fixture(t);
  const school = await withEquipment(t, s);
  for (const app of ['lord', 'venues', 'calendar', 'roster', 'overlord', 'starlord', 'layout']) {
    assert.equal(
      s.role(app, user.email),
      ['lord', 'venues', 'calendar', 'roster'].includes(app) ? 'user' : null,
    );
    assert.equal(s.role(app, 'someone@gsps.edu.sg.other'), null);
    assert.equal(s.role(app, ''), ['layout', 'starlord'].includes(app) ? 'user' : null);
    assert.deepEqual(
      s.members
        .get(app)
        .read()
        .members.map((m) => m.role),
      ['admin', 'admin'],
    );
    assert.throws(() => s.run(app, 'members', user, { expectedActor: user.email }), /Administrator|Access/);
  }
  const directory = s.run('roster', 'state', admin).access;
  const calendarRevision = s.run('calendar', 'state', admin).access.revision;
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
  assert.ok(changed.revision > directory.revision);
  assert.equal(s.run('calendar', 'state', admin).access.revision, calendarRevision);
  assert.throws(() => s.run('roster', 'state', user), /Access/);
  s.run('roster', 'members', admin, {
    ...body,
    operation: 'remove',
    revision: changed.revision,
  });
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
test('LORD school users book but cannot change inventory or see private details of other bookings', async (t) => {
  const s = fixture(t);
  const school = await withEquipment(t, s);
  const write = (app, user, revision, data) =>
    equipmentRequest(school, app, 'save', user, {
      expectedActor: user.email,
      revision,
      data,
    });
  const item = {
    action: 'item',
    name: 'Cameras',
    capacity: 5,
    enabled: true,
    buffer: 10,
    location: 'Desk',
  };
  const base = await write('overlord', admin, 0, item);
  await assert.rejects(() => write('lord', user, 1, item), /OVERLORD/);
  const booking = await write('lord', user, 1, {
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
  assert.doesNotMatch(
    JSON.stringify(await equipmentRequest(school, 'lord', 'state', other)),
    /Personal|staff@/,
  );
  assert.doesNotMatch(
    JSON.stringify(await equipmentRequest(school, 'starlord', 'state', guest)),
    /Personal|staff@|Desk/,
  );
  await assert.rejects(
    () =>
      write('lord', other, 2, {
        action: 'cancel',
        id: booking.data.bookings[0].id,
      }),
    /open booking/,
  );
});

test('R uses published staff only, settings are visible to school and only admin can save settings', async (t) => {
  const { defaultQuotaSettings } = await import('../public/roster-quota.js');
  const s = fixture(t);
  const settings = { ...defaultQuotaSettings(), siuePercent: 175 };
  const save = (actor, data, revision = 0) =>
    s.run('roster', 'save', actor, {
      data,
      revision,
      expectedActor: actor.email,
    });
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

test('D1 migrates the V2 inventory once and conflicting writers cannot duplicate movements', async (t) => {
  const s = fixture(t),
    school = await withEquipment(t, s),
    db = school.env.EQUIPMENT;
  const item = {
    id: crypto.randomUUID(),
    name: 'Tablet',
    location: 'Office',
    enabled: true,
    capacity: 10,
    buffer: 0,
  };
  const data = {
    items: [item],
    bookings: [],
    events: [{ id: 'prior', action: 'item' }],
  };
  s.sql.exec('INSERT INTO suite_documents VALUES(?,?,?)', 'equipment', 23, JSON.stringify(data));
  const read = () => equipmentRequest(school, 'overlord', 'state', admin);
  school.env.REIGN_FOLDER_ID = 'archive_folder';
  school.env.GOOGLE_PICKER_API_KEY = 'browser_key';
  assert.equal((await read()).revision, 23);
  assert.equal((await read()).reignFolderId, 'archive_folder');
  for (const [module, actor] of [
    ['lord', admin],
    ['starlord', guest],
    ['lord', user],
  ]) {
    const state = await equipmentRequest(school, module, 'state', actor);
    assert.equal(state.reignFolderId, undefined);
    assert.equal(state.googlePickerApiKey, undefined);
  }
  const write = () =>
    equipmentRequest(school, 'lord', 'save', user, {
      expectedActor: user.email,
      revision: 23,
      data: {
        action: 'book',
        item: item.id,
        requested: 4,
        date: '2027-07-14',
        from: '10:00',
        to: '10:30',
      },
    });
  const race = await Promise.allSettled([write(), write()]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(race.find((r) => r.status === 'rejected').reason.status, 409);
  await initialise(db, s.sql);
  const result = await read();
  assert.equal(result.revision, 24);
  assert.equal(result.data.bookings.length, 1);
  assert.equal(result.data.events.length, 2);
  assert.equal(result.data.items.length, 1);
  assert.equal(s.sql.exec("SELECT revision FROM suite_documents WHERE module='equipment'")[0].revision, 23);
});

test('Roster calendar persists alone without a publication and never writes to Calendar or a timetable', (t) => {
  const s = fixture(t);
  const power = { role: 'power', email: 'officer@gsps.edu.sg' };
  s.members.get('roster').write(admin.email, power.email, null, 'power');
  const record = (actor, alias, revision) =>
    s.run('roster', 'save', actor, {
      expectedActor: actor.email,
      revision,
      data: { absenceEntry: { alias, date: '2027-03-09' } },
    });
  const calendar = s.run('calendar', 'state', admin);
  record(user, 'staff', 0);
  assert.throws(() => record(power, 'other', 0), /Refresh/);
  record(power, 'other', 1);
  assert.equal(s.run('roster', 'state', user).data.absenceCalendar.length, 1);
  const state = s.run('roster', 'state', admin);
  assert.equal(state.data.absenceCalendar.length, 2);
  assert.deepEqual(state.data.days, {});
  assert.deepEqual(state.data.published, {});
  assert.deepEqual(state.data.runs, []);
  assert.deepEqual(s.run('calendar', 'state', admin), calendar);
});

test('absence search returns only active names and linked addresses for absence managers', (t) => {
  const s = fixture(t);
  const power = { email: 'officer@gsps.edu.sg', role: 'power' };
  s.members.get('roster').write(admin.email, power.email, null, 'power');
  const teachers = ['Deploy', 'Active', 'Inactive'].map((status, i) => ({
    id: crypto.randomUUID(), staffId: crypto.randomUUID(), ttbName: 'Example ' + i, status,
  }));
  s.sql.exec('INSERT INTO publications VALUES(?)', JSON.stringify({teachers}));
  const add = (id, profile) =>
    s.sql.exec('INSERT INTO contact_profiles VALUES(?,?)', id, JSON.stringify(profile));
  for (const [i, teacher] of teachers.entries())
    add(teacher.staffId, {email: 'test' + i + '@gsps.edu.sg', mobile: '81234567', statutoryName: 'Private'});
  add('outside', {directoryName: 'External', email: 'outside@gsps.edu.sg'});
  add('hidden', {directoryName: 'Hidden', directoryStatus: 'Inactive', email: 'hidden@gsps.edu.sg'});
  add('unlinked', {directoryName: 'Unlinked', email: ''});
  const expected = [
    {name: 'Example 0', email: 'test0@gsps.edu.sg'},
    {name: 'Example 1', email: 'test1@gsps.edu.sg'},
    {name: 'External', email: 'outside@gsps.edu.sg'},
  ];
  const state = actor => s.run('roster','state',actor);
  assert.equal(state(user).absenceContacts, undefined);
  for (const actor of [power, admin]) assert.deepEqual(state(actor).absenceContacts,expected);
  assert.equal(state(power).quotaInputs, undefined);
  const duty = (revision,onDuty) =>
    s.run('roster','save',admin,{revision,expectedActor:admin.email,data:{onDuty}});
  duty(0, {'2027-01-08':[user.email]});
  assert.deepEqual(state(user).absenceContacts,expected);
  duty(1,{});
  assert.equal(state(user).absenceContacts,undefined);
});

test('Calendar roles separate main events, parent drafts, staff publication and administration', (t) => {
  const s = fixture(t);
  const parent = { email: 'parent@gsps.edu.sg', role: 'parent-cal' };
  const power = { email: 'power@gsps.edu.sg', role: 'power' };
  const state = (actor) => s.run('calendar', 'state', actor);
  const assign = (actor, operation = 'add', app = 'calendar') => s.run(app, 'members', admin, {
    expectedActor: admin.email, operation, emails: actor.email, role: actor.role,
    revision: s.run(app, 'state', admin).access.revision,
  });
  const save = (actor, data, revision = state(actor).revision) =>
    s.run('calendar', 'save', actor, { expectedActor: actor.email, revision, data });
  assert.throws(() => assign(parent, 'add', 'roster'), /role/);
  assign(parent);
  assign(power);
  assert.equal(s.role('calendar', parent.email), 'parent-cal');
  assert.equal(s.role('roster', parent.email), 'user');
  assert.equal(state(admin).access.members.find((m) => m.email === parent.email).role, 'parent-cal');
  assert.throws(() => s.run('calendar', 'members', parent, { expectedActor: parent.email }), /Administrator/);
  const event = {
    id: crypto.randomUUID(), start: '2027-03-01', end: '2027-03-01', title: 'Assembly',
    from: '', to: '', lane: 'Day', audience: 'Staff', parentText: '', venue: 'Hall', notes: 'Private',
  };
  const hidden = { ...event, id: crypto.randomUUID(), title: 'Hidden', hidden: true };
  save(admin, { years: { 2027: {
    terms: [], lanes: ['Day'], dayNotes: { '2027-03-01': 'Internal' }, events: [hidden],
  } } });
  const main = state(power).data;
  main.years[2027].events.push(event);
  save(power, main);
  main.years[2027].events[1].title = 'Revised';
  save(power, main);
  const publish = { publishYear: '2027', visible: true };
  save(power, publish);
  save(user, { eventRequest: {
    action: 'submit', title: 'Request', start: event.start, end: event.end, from: '', to: '', venue: '', notes: '',
  } });
  const draft = state(parent);
  assert.equal(draft.access, undefined);
  assert.equal(draft.data.requests, undefined);
  const entry = draft.data.years[2027];
  assert.equal(entry.events.length, 1);
  assert.equal(entry.events[0].title, 'Revised');
  assert.equal(entry.events[0].notes, undefined);
  assert.equal(entry.dayNotes, undefined);
  assert.equal(entry.published, undefined);
  for (const actor of [power, parent]) {
    const data = state(actor).data;
    data.years[2027].lanes.push('Forbidden');
    assert.throws(() => save(actor, data));
    for (const action of ['settings', 'start', 'finish'])
      assert.throws(() => save(actor, { calendarControl: { action } }));
  }
  for (const cmd of [publish, { ...publish, visible: false }, { eventRequest: { action: 'submit' } }])
    assert.throws(() => save(parent, cmd), /parent calendar/);
  for (const change of [
    (y) => { y.events[0].title = 'Main change'; },
    (y) => { y.events[0].staffVenueOnly = true; },
    (y) => { y.events[0].id = hidden.id; },
    (y) => { y.events[0].hidden = true; },
    (y) => { y.events[0].audience = 'Staff and parents'; },
    (y) => { y.events[0].parentDetails = 'Not cloned'; },
    (y) => y.events.pop(),
    (y) => y.events.push(hidden),
    (y) => { y.visible = false; },
  ]) {
    const altered = structuredClone(draft.data);
    change(altered.years[2027]);
    assert.throws(() => save(parent, altered));
  }
  Object.assign(entry.events[0], { audience: 'Staff and parents', parentText: 'Family', parentDetails: 'Details' });
  save(parent, draft.data, draft.revision);
  assert.throws(() => save(parent, draft.data, draft.revision), /Another user/);
  assert.equal(state(user).data.years[2027].events[0].audience, 'Staff');
  const saved = state(admin).data;
  assert.equal(saved.requests.length, 1);
  const attributedHidden = { ...hidden, createdBy: admin.email, lastEditedBy: admin.email };
  assert.deepEqual(saved.years[2027].events[0], attributedHidden);
  assert.equal(saved.years[2027].events[1].createdBy, power.email);
  assert.equal(saved.years[2027].events[1].lastEditedBy, parent.email);
  assert.equal(saved.years[2027].events[1].notes, 'Private');
  assert.equal(saved.years[2027].events[1].parentDetails, 'Details');
  save(power, publish);
  assert.equal(state(user).data.years[2027].events[0].parentText, 'Family');
  Object.assign(entry.events[0], { audience: 'Staff', parentText: '', parentDetails: '' });
  save(parent, draft.data);
  const edited = state(power).data;
  edited.years[2027].events.pop();
  save(power, edited);
  assert.deepEqual(state(admin).data.years[2027].events, [attributedHidden]);
  assign({ ...parent, role: 'user' }, 'change');
  assert.throws(() => state(parent), /Access changed/);
  assign(parent, 'change');
  assign(parent, 'remove');
  assert.equal(s.role('calendar', parent.email), 'user');
  assert.equal(state(admin).access.history[0].before, 'parent-cal');
});

test('The built client is served at the Roster entry only, preserving script response headers',async()=>{
  const env={
    LOCAL_EMAIL:'fixture@gsps.edu.sg',
    SCHOOL:{getByName:()=>({entryRole:()=> 'admin'})},
    ASSETS:{fetch:request=>new Response(new URL(request.url).pathname,{headers:{'Content-Type':'text/javascript'}})},
  };
  for(const app of ['roster','calendar','venues','overlord']) {
    const response=await suiteFetch(new Request('http://localhost/'+app+'/suite.js'),env,app);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Content-Type'),'text/javascript');
    assert.equal(response.headers.get('Cache-Control'),'private, no-store');
    assert.equal(await response.text(),app==='roster'?'/roster-start.js':'/suite.js');
  }
});
