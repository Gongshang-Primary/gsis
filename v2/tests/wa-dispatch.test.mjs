import { rosterNotices } from '../server/wa-roster.mjs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeNotices,
  dispatch,
  nextDispatch,
  ownDuties,
  setupDispatch,
  whatsapp,
} from '../server/wa.mjs';
import { phone, submit, retrieve } from '../server/wa-provider.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const admin = { email: 'admin@gsps.edu.sg', role: 'admin' },
  power = { email: 'power@gsps.edu.sg', role: 'power' },
  viewer = { email: 'staff@gsps.edu.sg', role: 'user' };
const ok = async () => Response.json({ messages: [{ id: 'receipt' }] });
const testMessage = () => ({
  updatedAt: 0,
  requestId: crypto.randomUUID(),
  mobile: '80000000',
  fields: {},
  name: 'hello_world',
  language: 'en_US',
});
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      return db.prepare(q).all(...args);
    },
  };
  const school = {
    sql,
    env: {},
    ctx: { storage: { transactionSync: (fn) => fn() } },
    scheduleExpiry: async () => {},
    suite: { role: (app, email) => [admin, power, viewer].find((r) => r.email === email)?.role },
  };
  setupDispatch(sql);
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT)');
  sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',
    'staff',
    JSON.stringify({ directoryName: 'Sample', mobile: '80000000', email: viewer.email }),
  );
  const call = (
    user,
    operation,
    values = {},
    send = async () => assert.fail('unexpected request'),
  ) => whatsapp(school, user, { operation, expectedActor: user.email, ...values }, send);
  return { school, sql, call };
}
test('Queued venue notices recheck the room assignment and module role before dispatch', async (t) => {
  const { school, sql, call } = fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
  await call(admin, 'configure', { enabled: true });
  sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
  sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
  const owner = 'owner@gsps.edu.sg', other = 'other@gsps.edu.sg';
  const members = [admin, power, {email:owner,role:'power'}, {email:other,role:'power'}];
  for (const [i, {email, role}] of members.entries()) {
    sql.exec('INSERT INTO module_members VALUES(?,?,?)', 'venues', email, role);
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', email,
      JSON.stringify({directoryName:'Example ' + i, mobile:'8000001' + i, email}));
  }
  const room = {id:'lab', unit:'Lab', special:true, owners:[power.email, owner]};
  const data = {rooms:[room], bookings:[{ id:'one', room:room.id, kind:'Booking', status:'Pending',
    date:publication().date, from:'09:00', to:'10:00', owner:viewer.email }]};
  changeNotices(sql, 'venues', data, {}, viewer.email, 1);
  const jobs = () => sql.exec("SELECT id,status FROM wa_jobs WHERE name IN ('venue_approval','venue_booking') ORDER BY rowid");
  assert.equal(jobs().length, 3);
  assert.ok(jobs().every(j => j.status === 'queued' && !j.id.includes('other')));
  room.owners = [owner];
  sql.exec('INSERT INTO suite_documents VALUES(?,?)', 'venues', JSON.stringify(data));
  sql.exec("DELETE FROM module_members WHERE module='venues' AND email=?", owner);
  sql.exec('INSERT INTO module_members VALUES(?,?,?)', 'roster', owner, 'admin');
  let attempts = 0;
  await dispatch(school, async () => { attempts++; return ok(); });
  assert.equal(attempts, 0);
  // Only currently eligible contacts reach the missing template check.
  assert.deepEqual(jobs().filter(j => j.status === 'cancelled').map(j => decodeURIComponent(j.id.split(':').at(-1))).sort(),
    [owner, power.email].sort());
  assert.equal(jobs().filter(j => j.status === 'blocked').length, 1);
});
test('Default off. Enforce roles, actor and credential independently of the client', async (t) => {
  const { school, sql, call } = fixture(t);
  const s = await call(power, 'state');
  assert.equal(s.enabled, false);
  assert.equal(s.ready, false);
  assert.equal(s.templates.length, 55);
  assert.equal(nextDispatch(sql, school.env), Infinity);
  await assert.rejects(call(viewer, 'test', testMessage()), /Power User/);
  await assert.rejects(call(power, 'state', { expectedActor: admin.email }), /changed/);
  await assert.rejects(call(power, 'configure', { enabled: true }), /Administrator/);
  await assert.rejects(call(admin, 'configure', { enabled: true }), /credential/);
  await assert.rejects(call(admin, 'test', testMessage()), /credential/);
});
test('Explicit manual sends are idempotent, masked and separate from the automatic switch', async (t) => {
  const { school, call } = fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
  let count = 0;
  const sample = testMessage();
  const send = async (url, options) => {
    count++;
    assert.equal(url, 'https://graph.facebook.com/v23.0/1330932803442822/messages');
    assert.equal(JSON.parse(options.body).to, '6580000000');
    return ok();
  };
  for (const who of [admin, power]) {
    assert.equal((await call(who, 'test', sample, send)).status, 'accepted');
    assert.equal((await call(who, 'test', sample, send)).status, 'accepted');
  }
  assert.equal(count, 2);
  const state = await call(admin, 'state');
  assert.equal(state.enabled, false);
  assert.doesNotMatch(JSON.stringify(state), /test-only|80000000/);
  assert.match(state.history[0].recipient, /•••• 0000/);
  await assert.rejects(
    call(admin, 'test', { ...testMessage(), name: 'unapproved' }),
    /not approved/,
  );
  await assert.rejects(call(admin, 'test', { ...testMessage(), updatedAt: 2 }), /changed/);
  const uncertain = testMessage();
  assert.equal(
    (
      await call(admin, 'test', uncertain, async () => {
        throw Error('timeout');
      })
    ).status,
    'uncertain',
  );
  assert.equal((await call(admin, 'test', uncertain, send)).status, 'uncertain');
  assert.equal(count, 2);
});
test('Only pinned Graph endpoints receive credentials and provider errors stay private', async () => {
  assert.equal(phone('+65 8000 0000'), '6580000000');
  assert.equal(phone('+44 1234567890'), '441234567890');
  assert.throws(() => phone('123'));
  const result = await submit(credentials, '6580000000', {}, async () =>
    Response.json({ error: { message: 'PRIVATE', code: 100 } }, { status: 400 }),
  );
  assert.equal(result.status, 'rejected');
  assert.doesNotMatch(result.detail, /PRIVATE/);
  const urls = [];
  const rows = await retrieve(credentials, async (url) => {
    urls.push(url.href);
    return Response.json({
      data: [
        {
          name: 'test',
          language: 'en_GB',
          status: 'APPROVED',
          components: [{ type: 'BODY', text: 'Hello', example: 'SECRET' }],
        },
      ],
      ...(urls.length === 1 && {
        paging: { next: 'https://invalid.example', cursors: { after: 'page2' } },
      }),
    });
  });
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/);
  assert.ok(
    urls.every((u) =>
      u.startsWith('https://graph.facebook.com/v23.0/971916692625997/message_templates?'),
    ),
  );
});
function publication() {
  const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const id = crypto.randomUUID(),
    rows = [
      {
        id: 'a',
        className: '1A',
        subject: 'EL',
        period: 3,
        venue: 'A',
        coverStaffId: 'staff',
        cover: 'Sample',
      },
    ];
  const data = {
    archive: [{ date, id, rows, at: new Date().toISOString() }],
    published: { [date]: rows },
    days: { [date]: emptyDay(date) },
    visibility: { [date]: true },
  };
  return { date, id, data };
}
test('No backfill. Visible assignments dispatch once, only recipient can acknowledge the latest publication', async (t) => {
  const { school, sql, call } = fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
  const { date, id, data } = publication();
  writeRoster(sql, data);
  changeNotices(sql, 'roster', data, {}, admin.email, 1);
  await call(admin, 'configure', { enabled: true });
  const send = async () => {
    n++;
    return ok();
  };
  let n = 0;
  await dispatch(school, send);
  assert.equal(n, 0);
  changeNotices(sql, 'roster', data, {}, admin.email, 1);
  assert.ok(Number.isFinite(nextDispatch(sql, school.env)));
  await dispatch(school, send);
  await dispatch(school, send);
  assert.equal(n, 1);
  await assert.rejects(call(admin, 'ack', { date, publication: id }), /Refresh/);
  await assert.rejects(call(viewer, 'ack', { date, publication: crypto.randomUUID() }), /Refresh/);
  await call(viewer, 'ack', { date, publication: id });
  assert.equal(ownDuties(sql, data, viewer.email)[date].acknowledged, true);
  assert.deepEqual(ownDuties(sql, data, admin.email), {});
});
test('Disabling dispatch, changing a contact and hiding a roster each cancel queued notices', async (t) => {
  for (const reason of ['hide', 'disable', 'new phone']) {
    const { school, sql, call } = fixture(t);
    school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
    const { date, data } = publication();
    await call(admin, 'configure', { enabled: true });
    changeNotices(sql, 'roster', data, {}, admin.email, 1);
    if (reason === 'hide') data.visibility[date] = false;
    if (reason === 'disable') await call(admin, 'configure', { enabled: false });
    if (reason === 'new phone') sql.exec('DELETE FROM contact_profiles');
    writeRoster(sql, data);
    await dispatch(school, async () => assert.fail('stale send'));
    assert.equal(sql.exec("SELECT COUNT(*) AS n FROM wa_jobs WHERE status='cancelled'")[0].n, 1);
  }
});
test('Timer reads only current and next configured date without historical reports', async (t) => {
  const { sql } = fixture(t);
  const { noticeRoster } = await import('../server/suite-roster-storage.mjs');
  const { date, id, data } = publication();
  data.days['2020-01-01'] = {};
  data.days['2099-01-01'] = {};
  data.runs = [{ date, at: '2027-01-01', id: 'one', text: 'PRIVATE HISTORY' }];
  writeRoster(sql, data);
  const lite = noticeRoster(sql, date, date);
  assert.deepEqual(Object.keys(lite.days), [date]);
  assert.equal(lite.archive[0].id, id);
  assert.equal(lite.published[date].length, 1);
  assert.doesNotMatch(JSON.stringify(lite), /PRIVATE HISTORY/);
  assert.deepEqual(noticeRoster(sql, date, date, true).days, {});
});

test('Admins can set notification rules, preview without side effects and suppress individual categories', async (t) => {
  const { sql, call, school } = fixture(t);
  const { date, data } = publication();
  writeRoster(sql, data);
  const initial = await call(admin, 'state');
  const options = {
    revision: initial.revision,
    enabled: ['inbox_alert'],
    timing: { ...initial.timing, reminderMinutes: 15, escalationMinutes: 7 },
  };
  await assert.rejects(call(power, 'categories', options), /Administrator/);
  await assert.rejects(
    call(admin, 'categories', { ...options, timing: { ...options.timing, escalationMinutes: 16 } }),
    /lead times/,
  );
  await assert.rejects(
    call(admin, 'categories', {
      ...options,
      menu: {
        enabled: true,
        links: initial.menu.links.map((x) => (x.key === 'office' ? { ...x, url: '' } : x)),
      },
    }),
    /Office number/,
  );
  await assert.rejects(
    call(admin, 'categories', {
      ...options,
      menu: {
        enabled: false,
        links: initial.menu.links.map((l) => ({ ...l, url: 'https://gsps.edu.sg.fake.invalid/' })),
      },
    }),
    /school link/,
  );
  const changed = await call(admin, 'categories', options);
  assert.equal(changed.timing.reminderMinutes, 15);
  await assert.rejects(call(admin, 'categories', options), /Refresh/);
  const result = await call(power, 'preview', { date });
  assert.equal(result.messages[0].status, 'Category off');
  assert.doesNotMatch(JSON.stringify(result), /80000000|publication=/);
  assert.equal(sql.exec("SELECT COUNT(*) n FROM wa_jobs WHERE status='queued'")[0].n, 0);
  school.env.WHATSAPP_ACCESS_TOKEN = 'fake';
  await call(admin, 'configure', { enabled: true });
  changeNotices(sql, 'roster', data, {}, admin.email, 1);
  assert.equal(sql.exec("SELECT COUNT(*) n FROM wa_jobs WHERE status='queued'")[0].n, 0);
});
test('Only a rejected automatic notice can be retried once and only while current', async (t) => {
  const { sql, call, school } = fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN = 'fake';
  await call(admin, 'configure', { enabled: true });
  const { data } = publication();
  writeRoster(sql, data);
  changeNotices(sql, 'roster', data, {}, admin.email, 1);
  const reject = async () => Response.json({ error: { code: 100 } }, { status: 400 });
  await dispatch(school, reject);
  const rejected = (await call(admin, 'state')).history.find((r) => r.status === 'rejected');
  assert.equal(rejected.retryable, true);
  const req = { id: rejected.id, requestId: crypto.randomUUID() };
  await assert.rejects(call(power, 'retry', req), /Administrator/);
  await call(admin, 'retry', req);
  await call(admin, 'retry', req);
  assert.equal(sql.exec("SELECT COUNT(*) n FROM wa_jobs WHERE status='queued'")[0].n, 1);
  await dispatch(school, reject);
  assert.equal(
    (await call(admin, 'state')).history.some((r) => r.retryable),
    false,
  );
  await assert.rejects(
    call(admin, 'retry', { ...req, requestId: crypto.randomUUID() }),
    /no longer/,
  );
});
test('Verified inbound menu supports public links and restricted urgent handoff, no unsolicited retransmission', async (t) => {
  const { sql, school, call } = fixture(t);
  const { inboxAlert } = await import('../server/wa.mjs');
  school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
  const date = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  writeRoster(sql, { onDuty: { [date]: [admin.email] } });
  sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',
    'boss',
    JSON.stringify({ email: admin.email, mobile: '81111111', directoryName: 'Test Officer' }),
  );
  const state = await call(admin, 'state');
  const menu = state.menu;
  menu.links[3].url = '+6560000000';
  menu.enabled = true;
  await call(admin, 'categories', { menu, enabled: state.categories.map((c) => c.key) });
  const known = '6580000000',
    guest = '6581000000';
  for (const number of [known, guest])
    sql.exec(
      "INSERT INTO wa_threads(phone,name,inboundAt,lastId) VALUES(?,'',?,0)",
      number,
      Date.now(),
    );
  const input = (from, text) =>
    inboxAlert(school, {
      id: crypto.randomUUID(),
      from,
      text,
      timestamp: Date.now(),
      threadId: from === known ? 1 : 2,
    });
  input(guest, '1');
  assert.equal(sql.exec('SELECT * FROM wa_jobs WHERE payload IS NOT NULL').length, 0);
  await call(admin, 'configure', { enabled: true });
  input(guest, '1');
  input(guest, '2');
  assert.equal(sql.exec('SELECT * FROM wa_menu_sessions').length, 0);
  input(known, '2');
  assert.equal(sql.exec('SELECT * FROM wa_menu_sessions').length, 1);
  input(known, 'Help with P3');
  const outbound = [];
  await dispatch(school, async (url, init) => {
    outbound.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: crypto.randomUUID() }] });
  });
  assert.ok(
    outbound.some((m) => m.to === guest && m.text?.body.includes('https://roster.gsps.edu.sg/')),
  );
  assert.ok(outbound.some((m) => m.to === guest && m.text?.body.includes('registered staff')));
  const forwards = outbound.filter((m) => m.template?.name === 'gsis_urgent_forward_v1');
  assert.equal(forwards.length, 1);
  assert.equal(forwards[0].to, '6581111111');
  assert.match(JSON.stringify(forwards[0]), /Help with P3/);
  assert.equal(sql.exec("SELECT COUNT(*) n FROM wa_messages WHERE direction='out'")[0].n, 4);
  await dispatch(school, async () => assert.fail('replayed message'));
});

test('Daily Notify permits a single reviewed manual send to the current visible recipient only', async (t) => {
  const { sql, call, school } = fixture(t);
  const { date, data } = publication();
  data.onDuty = { [date]: [viewer.email] };
  school.env.WHATSAPP_ACCESS_TOKEN = 'test';
  writeRoster(sql, data);
  await call(admin, 'configure', { enabled: true });
  await assert.rejects(call(power, 'dailyNotices', { date }), /duty officer/);
  const result = await call(viewer, 'dailyNotices', { date });
  const [teacher] = result.messages;
  assert.equal(teacher.canSend, true);
  assert.doesNotMatch(JSON.stringify(result), /6580000000/);
  const req = {
    date,
    publication: result.publication,
    requestId: crypto.randomUUID(),
    staff: teacher.id,
    recipient: teacher.recipient,
    reviewId: teacher.reviewId,
    status: teacher.status,
  };
  await assert.rejects(call(admin, 'dailySend', { ...req, recipient: 'somebody else' }), /changed/);
  assert.equal((await call(viewer, 'dailySend', req)).queued, true);
  await assert.rejects(call(viewer, 'dailySend', req), /already/);
  let sends = 0;
  await dispatch(school, async () => {
    sends++;
    return ok();
  });
  assert.equal(sends, 1);
  const refreshed = await call(admin, 'dailyNotices', { date });
  assert.equal(refreshed.messages[0].canSend, false);
  assert.equal(refreshed.messages[0].status, 'accepted');
  data.visibility[date] = false;
  writeRoster(sql, data);
  await assert.rejects(call(viewer, 'dailyNotices', { date }), /visible/);
});

const credentials = {
  WHATSAPP_ACCESS_TOKEN: 'example-token',
  WHATSAPP_APP_SECRET: 'example-secret',
  WHATSAPP_VERIFY_TOKEN: 'example-verify',
};
function mockConnection(number = '1330932803442822') {
  return async (url, options) => {
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(options.headers.Authorization, 'Bearer example-token');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.method, undefined);
    if (url.pathname.endsWith('/1330932803442822')) {
      assert.ok(url.searchParams.get('fields').includes('display_phone_number'));
      return Response.json({
        id: number,
        display_phone_number: '+65 9783 6300',
        status: 'CONNECTED',
        code_verification_status: 'VERIFIED',
      });
    }
    assert.ok(url.pathname.endsWith('/message_templates'));
    const { default: templates } = await import('../server/wa-templates.json', {
      with: { type: 'json' },
    });
    return Response.json({ data: templates });
  };
}
test('Admin checks only read the school account. Activation preserves categories and records no secrets', async (t) => {
  const { school, call } = fixture(t);
  school.env = { ...credentials };
  await assert.rejects(call(power, 'connect', { revision: 0 }), /Administrator/);
  await assert.rejects(call(power, 'checkConnection'), /Administrator/);
  const check = await call(admin, 'checkConnection', {}, mockConnection());
  assert.equal(check.enabled, false);
  assert.equal(check.menu.enabled, false);
  assert.equal(check.connection.problem, '');
  assert.ok(check.updatedAt && check.connection.checkedAt);
  assert.equal(check.connection.eventAt, null);
  assert.deepEqual(check.connection.missing, []);
  const prefs = await call(admin, 'categories', { revision: 0, enabled: ['relief_assignment'] });
  const activated = await call(admin, 'connect', { revision: prefs.revision }, mockConnection());
  assert.equal(activated.enabled, true);
  assert.equal(activated.menu.enabled, true);
  assert.deepEqual(
    activated.categories.filter((r) => r.enabled).map((r) => r.key),
    ['relief_assignment'],
  );
  assert.doesNotMatch(JSON.stringify(activated), /example-(token|secret|verify)/);
  assert.equal(activated.history[0].status, 'enabled');
});
test('No activation with missing secrets, wrong sender, failed or partial catalogue', async (t) => {
  const { school, call } = fixture(t);
  school.env = { WHATSAPP_ACCESS_TOKEN: credentials.WHATSAPP_ACCESS_TOKEN };
  await assert.rejects(call(admin, 'connect', { revision: 0 }), /three/);
  school.env = { ...credentials };
  const first = await call(admin, 'checkConnection', {}, mockConnection());
  const mismatch = await call(admin, 'connect', { revision: 0 }, mockConnection('other'));
  assert.equal(mismatch.enabled, false);
  assert.match(mismatch.connection.problem, /unexpected sender ID/);
  const failed = await call(admin, 'connect', { revision: 0 }, (url, options) =>
    url.pathname.endsWith('/1330932803442822')
      ? mockConnection()(url, options)
      : Response.json({ error: { code: 190, message: 'private' } }, { status: 401 }),
  );
  assert.match(failed.connection.problem, /access token/);
  assert.doesNotMatch(failed.connection.problem, /private/);
  assert.equal(failed.updatedAt, first.updatedAt);
  assert.equal(failed.enabled, false);
  const partial = await call(admin, 'connect', { revision: 0 }, (url, options) =>
    url.pathname.endsWith('/1330932803442822')
      ? mockConnection()(url, options)
      : Response.json({ data: [], paging: { next: 'never' } }),
  );
  assert.equal(partial.enabled, false);
  assert.match(partial.connection.problem, /Incomplete/);
  assert.equal(partial.updatedAt, first.updatedAt);
});
test('Revocation, newer settings or a switch off during the probe override activation', async (t) => {
  const { school, call } = fixture(t);
  school.env = { ...credentials };
  const interrupted = async (fn) =>
    call(admin, 'connect', { revision: 0 }, async (url, options) => {
      if (url.pathname.endsWith('/message_templates')) await fn();
      return mockConnection()(url, options);
    });
  await assert.rejects(
    interrupted(() => call(admin, 'configure', { enabled: false })),
    /changed/,
  );
  await assert.rejects(
    interrupted(() => call(admin, 'categories', { revision: 0, enabled: [] })),
    /changed/,
  );
  await assert.rejects(
    interrupted(() => {
      school.suite.role = () => 'power';
    }),
    /Access changed/,
  );
  assert.equal((await call(power, 'state')).enabled, false);
});
test('Timeouts and contradictory receipts are held. Meta quality review is not delivery', async () => {
  for (const [status, data] of [
    [408, { error: { code: 100 } }],
    [503, { error: { code: 190 } }],
    [400, { error: { code: 100 }, messages: [{ id: 'receipt' }] }],
  ]) {
    const result = await submit(credentials, '6580000000', {}, async () =>
      Response.json(data, { status }),
    );
    assert.equal(result.status, 'uncertain');
  }
  const held = await submit(credentials, '6580000000', {}, async () =>
    Response.json({ messages: [{ id: 'receipt', message_status: 'held_for_quality_assessment' }] }),
  );
  assert.equal(held.status, 'accepted');
  assert.match(held.detail, /Held/);
});

test('Read the pinned phone directly and reject a different number or disconnected sender', async (t) => {
  const { school, call } = fixture(t);
  school.env = { ...credentials };
  const direct = {
    id: '1330932803442822',
    display_phone_number: '+6597836300',
    status: 'CONNECTED',
    code_verification_status: 'EXPIRED',
  };
  for (const [fields, expected] of [
    [{ display_phone_number: '+6580000000' }, /display number/],
    [{ status: 'DISCONNECTED', code_verification_status: 'VERIFIED' }, /active registration/],
    [{ status: undefined }, /active registration/],
    [{}, /^$/],
  ]) {
    const state = await call(admin, 'checkConnection', {}, (url, options) =>
      url.pathname.endsWith('/1330932803442822')
        ? Response.json({ ...direct, ...fields })
        : mockConnection()(url, options),
    );
    assert.match(state.connection.problem, expected);
    assert.equal(state.enabled, false);
  }
});

test('Queued morning and evening reports recheck the saved timetable before sending', async t => {
  for (const status of ['closed', 'suspended', 'empty', 'open']) {
    const { school, sql, call } = fixture(t);
    school.env.WHATSAPP_ACCESS_TOKEN = 'test-only';
    await call(admin, 'configure', {enabled:true});
    const {date, data} = publication();
    const lesson = {id:'lesson', teachers:['staff'], subject:'Math', periods:'3', className:'1A'};
    const day = data.days[date];
    day.staff = [{id:'staff', name:'Sample', group:'EO', quota:'3', available:'0-16'}];
    day.lessons = [lesson];
    data.onDuty = {[date]:[viewer.email]};
    const morning = Date.parse(date + 'T05:45:00+08:00');
    const evening = Date.parse(date + 'T16:00:00+08:00') - 86400000;
    for (const now of [evening, morning]) {
      const [job] = rosterNotices({date, now, mode:'scheduled', data,
        contacts:[{id:'staff', name:'Sample', email:viewer.email, mobile:'80000000'}]});
      assert.equal(job.templateKey, now === morning ? 'relief_morning' : 'relief_evening');
      sql.exec("INSERT INTO wa_jobs (id, name, status, due, payload) VALUES (?, ?, 'queued', ?, ?)",
        job.key, job.templateKey, job.dueAt, JSON.stringify(job));
    }
    if (status === 'closed') day.schoolDay = false;
    if (status === 'suspended') lesson.suspended = true;
    if (status === 'empty') day.lessons = [];
    writeRoster(sql, data);
    let count = 0;
    await dispatch(school, async () => { count++; return ok(); }, evening + 60000);
    await dispatch(school, async () => { count++; return ok(); }, morning + 60000);
    assert.equal(count, status === 'open' ? 2 : 0, status);
    assert.equal(sql.exec("SELECT COUNT(*) n FROM wa_jobs WHERE status='cancelled'")[0].n,
      status === 'open' ? 0 : 2, status);
  }
});

test('Queued final and missed allocation summaries stop on closure, correction or expiry', async t => {
  for (const outcome of ['final','missed','gaps']) for (const state of ['closed','fresh','expired','replaced']) {
    const {school,sql,call}=fixture(t);
    school.env.WHATSAPP_ACCESS_TOKEN='test-only';
    await call(admin,'configure',{enabled:true});
    const {date,data}=publication();
    const at=Date.parse(date+'T06:30:00+08:00');
    const day=data.days[date];
    day.staff=[{id:'staff',name:'Sample',group:'EO',quota:'4',available:'0-16'}];
    day.lessons=[{id:'m',teachers:['staff'],subject:'Math',periods:'3',className:'1A'}];
    data.onDuty={[date]:[viewer.email]};
    data.runs=outcome==='missed'?[]:[{id:'draft',date,at:new Date(at-60000).toISOString()}];
    if (outcome==='gaps') day.absences=[{id:'a',staff:'staff',periods:'3'}];
    const [job]=rosterNotices({date,now:at,mode:'scheduled',data,contacts:[
      {id:'staff',name:'Sample',email:viewer.email,mobile:'80000000'},
    ]});
    assert.equal(job.templateKey,{final:'relief_final',missed:'smc_attention',gaps:'relief_manual_review'}[outcome]);
    sql.exec("INSERT INTO wa_jobs (id,name,status,due,payload) VALUES (?,?,'queued',?,?)",
      job.key,job.templateKey,job.dueAt,JSON.stringify(job));
    if (state==='closed') day.schoolDay=false;
    if (state==='replaced') {
      if (outcome==='missed') data.runs.push({id:'draft',date,at:new Date(at-60000).toISOString()});
      else day.absences=outcome==='gaps'?[]:[{id:'a',staff:'staff',periods:'3'}];
    }
    writeRoster(sql,data);
    let count=0;
    await dispatch(school, async()=>{count++;return ok();},at+(state==='expired'?30:1)*60000);
    assert.equal(count,state==='fresh'?1:0,outcome+' '+state);
  }
});

test('Reassigning a pending room back before dispatch leaves one approval and one requester notice', async t=>{
  const {school,sql,call}=fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN='test-only';
  await call(admin,'configure',{enabled:true});
  sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
  sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
  const owners=[power.email,'alternate@gsps.edu.sg'];
  for(const [index,email] of owners.entries()){
    sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",email);
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',email,
      JSON.stringify({directoryName:'Owner '+index,mobile:'8000002'+index,email}));
  }
  const booking={id:'one',room:'lab',kind:'Booking',status:'Pending',date:publication().date,
    from:'09:00',to:'10:00',owner:viewer.email};
  let previous={};
  for(const [index,owner] of [owners[0],owners[1],owners[0]].entries()){
    const data={rooms:[{id:'lab',unit:'Lab',special:true,owners:[owner]}],bookings:[booking]};
    changeNotices(sql,'venues',data,previous,admin.email,index+1);
    previous=data;
  }
  sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(previous));
  const jobs=()=>sql.exec("SELECT id,name,status,payload FROM wa_jobs WHERE name IN ('venue_approval','venue_booking') ORDER BY rowid");
  assert.equal(jobs().filter(j=>j.name==='venue_booking').length,1);
  assert.equal(jobs()[0].status,'queued');
  assert.equal(jobs()[1].status,'cancelled');
  assert.equal(jobs()[1].payload,null);
  assert.equal(jobs()[3].status,'queued');
  await dispatch(school,async()=>assert.fail('No outbound calls expected.'));
  // With no approved template only the current owner and requester reach template checks.
  assert.deepEqual(jobs().map(j=>j.status),['blocked','cancelled','cancelled','blocked']);
});

for (const scenario of ['current','cancelled','revoked','changed requester']) {
  test('Room rename refreshes only eligible queued notices: '+scenario, async t=>{
    const {school,sql,call}=fixture(t);
    const {venueTemplate,venueApprovalTemplate}=await import('../server/wa-catalog.mjs');
    school.env.WHATSAPP_ACCESS_TOKEN='test-only';
    await call(admin,'configure',{enabled:true});
    sql.exec('UPDATE wa_settings SET catalog=? WHERE id=1',JSON.stringify(
      [venueTemplate,venueApprovalTemplate].map(template=>({...template,status:'APPROVED'}))));
    sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
    sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
    const replacement='replacement@gsps.edu.sg';
    for (const [i,email] of [power.email,replacement].entries()) {
      sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",email);
      sql.exec('INSERT INTO contact_profiles VALUES(?,?)',email,
        JSON.stringify({directoryName:'Example '+i,mobile:'8000002'+i,email}));
    }
    const room={id:'lab',unit:'Old',name:'Science',special:true,owners:[power.email]};
    const data={rooms:[room],bookings:[{id:'one',room:'lab',kind:'Booking',status:'Pending',
      date:publication().date,from:'09:00',to:'10:00',owner:viewer.email}]};
    changeNotices(sql,'venues',data,{},viewer.email,1);
    const previous=structuredClone(data);
    room.owners=[replacement];
    changeNotices(sql,'venues',data,previous,admin.email,2);
    room.unit='B1';
    room.name='New Lab';
    if (scenario==='cancelled') data.bookings[0].status='Cancelled';
    if (scenario==='revoked') sql.exec('DELETE FROM module_members WHERE email=?',replacement);
    if (scenario==='changed requester') sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryName','Different') WHERE staff='staff'");
    sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(data));
    const rendered=[];
    await dispatch(school,async (_,options)=>{
      const {to,template}=JSON.parse(options.body);
      const values=template.components.find(c=>c.type==='body').parameters;
      rendered.push([to,values[template.name===venueTemplate.name ? 2 : 1].text]);
      return ok();
    });
    const requester=['6580000000','B1'], approval=['6580000021','B1 · New Lab'];
    assert.deepEqual(rendered.sort(),scenario==='current' ? [requester,approval] : scenario==='revoked' ? [requester] : []);
  });
}

test('Repeated venue date reversals retain one pending update per booking, recipient and notice type',async t=>{
  const {school,sql,call}=fixture(t);
  school.env.WHATSAPP_ACCESS_TOKEN='test-only';
  await call(admin,'configure',{enabled:true});
  sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
  sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",power.email);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)',power.email,
    JSON.stringify({directoryName:'Reviewer',mobile:'80000023',email:power.email}));
  const room={id:'lab',unit:'Lab',special:true,owners:[power.email]};
  const date=publication().date, later=new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  const booking={id:'one',room:'lab',kind:'Booking',status:'Pending',date,from:'09:00',to:'10:00',owner:viewer.email};
  const data={rooms:[room],bookings:[booking,{...booking,id:'two',from:'11:00',to:'12:00'}]};
  changeNotices(sql,'venues',data,{},viewer.email,1);
  const records=()=>sql.exec("SELECT * FROM wa_jobs WHERE id LIKE 'history:%' ORDER BY id");
  for (const state of ['accepted','uncertain','sending'])
    sql.exec(`INSERT INTO wa_jobs SELECT ?,at,actor,name,recipient,?,detail,due,payload,receipt
      FROM wa_jobs WHERE id='venues:one:1:booked:staff'`,'history:'+state,state);
  const history=records();
  assert.equal(history.length,3);
  for (const [index,next] of [later,date,later,date].entries()) {
    const previous=structuredClone(data);
    booking.date=next;
    changeNotices(sql,'venues',data,previous,viewer.email,index+2);
  }
  // Replaying the first enqueue cannot displace the latest amendment.
  changeNotices(sql,'venues',data,{},viewer.email,1);
  assert.deepEqual(records(),history);
  const pending=sql.exec("SELECT id FROM wa_jobs WHERE status='queued' ORDER BY id").map(row=>row.id);
  const reviewer=encodeURIComponent(power.email);
  assert.deepEqual(pending,['venues:one:5:amended:'+reviewer,'venues:one:5:amended:staff',
    'venues:two:1:booked:'+reviewer,'venues:two:1:booked:staff']);
  assert.equal(sql.exec("SELECT count(*) AS n FROM wa_jobs WHERE status='cancelled' AND payload IS NULL")[0].n,8);
});

for (const source of ['baseline','suspended','reinstated','changed booking holder','retired baseline',
  'retired suspended','retired restored','retired changed reason','retired changed holder','missing room']) {
  test('Automatic venue cancellation rechecks current holder and reason before WhatsApp: '+source,async t=>{
    const {school,sql,call}=fixture(t);
    const {venueCancellationTemplate}=await import('../server/wa-catalog.mjs');
    school.env.WHATSAPP_ACCESS_TOKEN='test-only';
    await call(admin,'configure',{enabled:true});
    sql.exec('UPDATE wa_settings SET catalog=? WHERE id=1',JSON.stringify([{...venueCancellationTemplate,status:'APPROVED'}]));
    sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
    sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
    const data={rooms:[{id:'lab',unit:'Lab'}],bookings:[{id:'one',room:'lab',kind:'Booking',status:'Confirmed',
      date:publication().date,from:'09:00',to:'10:00',owner:viewer.email,purpose:'Private'}]};
    changeNotices(sql,'venues',data,{},viewer.email,1);
    const previous=structuredClone(data);
    const b=data.bookings[0];
    b.status='Cancelled';
    const reason=source.endsWith('suspended') ? 'suspended' : 'baseline';
    b.timetableConflict=reason;
    changeNotices(sql,'venues',data,previous,admin.email,2);
    const retired=source.startsWith('retired');
    if (retired || source==='missing room') data.rooms=[];
    if (retired) b.roomLabel='Lab · Science room';
    if (source==='retired restored') data.rooms=[{id:'lab',unit:'New room'}];
    if (source==='retired changed reason') b.timetableConflict='suspended';
    if (source==='retired changed holder') b.owner=admin.email;
    if (source==='reinstated') b.status='Confirmed';
    if (source==='changed booking holder') b.owner=admin.email;
    sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(data));
    const rendered=[];
    await dispatch(school,async (_,options)=>{
      const {to,template}=JSON.parse(options.body);
      assert.doesNotMatch(options.body,/Private/);
      const parameters=template.components.find(c=>c.type==='body').parameters;
      assert.equal(template.name,'gsis_venue_cancellation_v1');
      assert.equal(template.components.find(c=>c.type==='button').parameters[0].text,b.id);
      assert.equal(parameters[2].text,'09:00 to 10:00');
      rendered.push([to,parameters[3].text,parameters[0].text]);
      return ok();
    });
    assert.deepEqual(rendered,['baseline','suspended','retired baseline','retired suspended','retired restored'].includes(source)
      ? [['6580000000','the '+reason+' timetable requires the room',retired?'Lab · Science room':'Lab']] : []);
  });
}

for (const scenario of ['current','revoked','unassigned','cancelled','approval mode','template pending','amended twice']) {
  test('Immediate venue confirmations recheck the current owner and policy before submission for '+scenario, async t=>{
    const {school,sql,call}=fixture(t);
    const {venueOwnerTemplate,venueApprovalTemplate}=await import('../server/wa-catalog.mjs');
    school.env.WHATSAPP_ACCESS_TOKEN='test-only';
    await call(admin,'configure',{enabled:true});
    sql.exec('UPDATE wa_settings SET catalog=? WHERE id=1',JSON.stringify([
      {...venueOwnerTemplate,status:scenario==='template pending'?'PENDING':'APPROVED'},
      {...venueApprovalTemplate,status:'APPROVED'},
    ]));
    sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
    sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
    sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",power.email);
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',power.email,
      JSON.stringify({directoryName:'Example owner',mobile:'80000020',email:power.email}));
    const room={id:'lab',unit:'B1',name:'Science',restricted:false,owners:[power.email]};
    const booking={id:'one',room:'lab',kind:'Booking',status:'Confirmed',purpose:'Private rehearsal',
      date:publication().date,from:'09:00',to:'10:00',owner:viewer.email};
    const data={rooms:[room],bookings:[booking]};
    changeNotices(sql,'venues',data,{},viewer.email,1);
    if (scenario==='amended twice') {
      for(const [i,from] of ['08:00','09:00'].entries()) {
        const previous=structuredClone(data);
        booking.from=from;
        changeNotices(sql,'venues',data,previous,viewer.email,i+2);
      }
    }
    if (scenario==='revoked') sql.exec('DELETE FROM module_members WHERE email=?',power.email);
    if (scenario==='unassigned') room.owners=[];
    if (scenario==='approval mode') room.restricted=true;
    if (scenario==='cancelled') booking.status='Cancelled';
    room.unit='B2';
    sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(data));
    const rendered=[];
    const send=async (_,options)=>{
      const {to,template}=JSON.parse(options.body);
      const [body,button]=template.components;
      assert.doesNotMatch(options.body,/Private rehearsal|@gsps/);
      rendered.push([to,template.name,body.parameters[1].text,button.parameters[0].text]);
      return ok();
    };
    await dispatch(school,send);
    await dispatch(school,send);
    assert.deepEqual(rendered,['current','amended twice'].includes(scenario)
      ? [['6580000020','gsis_venue_owner_v1','B2 · Science','one']] : []);
  });
}
test('Dispatch history distinguishes officer duty dates from delivery times and protects job identities',async t=>{
  const {sql,call}=fixture(t);
  const at=Date.parse('2027-01-01T16:30+08:00');
  const monday='2027-01-04',name='gsis_relief_evening_v2';
  const entries=[
    ['roster:'+monday+':evening%3A1%20open%3Aok:PRIVATE',name,'read',monday],
    ['roster:'+monday+':morning%3A1%20open%3Aok:PRIVATE','gsis_relief_morning_v1','delivered',monday],
    ['duty-summary:'+monday+':PRIVATE:'+('a'.repeat(64))+':'+at,'relief_evening','queued',monday],
    [JSON.stringify(['blocked',monday,'relief_evening',null,null,'No duty SMC scheduled.']),'relief_evening','blocked',monday],
    ['test:PRIVATE',name,'accepted',undefined],
    ['roster:2027-02-29:evening%3A1:PRIVATE',name,'accepted',undefined],
    ['roster:'+monday+':evening%3A2:PRIVATE','relief_morning','accepted',undefined],
    ['roster:'+monday+':teacher:PRIVATE',name,'accepted',undefined],
    ['duty-summary:'+monday+':PRIVATE:other','venue_booking','accepted',undefined],
  ];
  for(const [id,template,status] of entries)
    sql.exec("INSERT INTO wa_jobs(id,at,actor,name,recipient,status,detail,due) VALUES(?,?,'Roster',?,'***1234',?,'2027-01-02 · text alone is insufficient',?)",
      id,at,template,status,at);
  for(const actor of [power,admin]){
    const {history}=await call(actor,'state');
    assert.deepEqual(history.map(r=>r.dutyDate),entries.map(row=>row[3]).reverse());
    assert.doesNotMatch(JSON.stringify(history),/PRIVATE|summary:|roster:|prefix/i);
    assert.ok(history.every(r=>!r.retryable && r.at===at && r.due===at && !r.id));
  }
});
for (const mode of ['updated','removed','reassigned account','ambiguous account','shared phone','manual','disabled','hidden','retry']) {
  test('Queued duty uses the current mobile only for the same authorised staff account: '+mode,async t=>{
    const {sql,call,school}=fixture(t);
    school.env.WHATSAPP_ACCESS_TOKEN='fixture';
    await call(admin,'configure',{enabled:true});
    const {data,date}=publication();
    writeRoster(sql,data);
    changeNotices(sql,'roster',data,{},admin.email,1);
    if(mode==='manual') {
      const [row]=sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'");
      const job=JSON.parse(row.payload);
      job.key='manual:'+job.publication+':staff';
      sql.exec("UPDATE wa_jobs SET id=?,payload=? WHERE status='queued'",job.key,JSON.stringify(job));
    }
    const profile={directoryName:'Sample',email:viewer.email,mobile:mode==='removed'?'':'91234567'};
    sql.exec("UPDATE contact_profiles SET data=? WHERE staff='staff'",JSON.stringify(profile));
    if(mode==='reassigned account') sql.exec("UPDATE contact_profiles SET staff='someone else'");
    if(mode==='ambiguous account'||mode==='shared phone')
      sql.exec('INSERT INTO contact_profiles VALUES(?,?)','second',JSON.stringify({...profile,
        ...(mode==='shared phone'?{email:power.email}:{mobile:'81234567'})}));
    if(mode==='disabled') await call(admin,'configure',{enabled:false});
    if(mode==='hidden') {data.visibility[date]=false;writeRoster(sql,data);}
    const sent=[];
    const provider=async(_,opts)=>{
      sent.push(JSON.parse(opts.body).to);
      if(mode==='retry' && sent.length===1) return Response.json({error:{code:100}},{status:400});
      return ok();
    };
    await dispatch(school,provider);
    if(!['updated','retry'].includes(mode)) return assert.deepEqual(sent,[]);
    assert.deepEqual(sent,['6591234567']);
    if(mode==='retry') {
      const rejected=(await call(admin,'state')).history.find(r=>r.status==='rejected');
      assert.equal(rejected.recipient,'•••• 4567');
      await call(admin,'retry',{id:rejected.id,requestId:crypto.randomUUID()});
      await dispatch(school,provider);
    }
    const [accepted]=sql.exec("SELECT recipient,receipt FROM wa_jobs WHERE status='accepted'");
    assert.equal(accepted.recipient,'•••• 4567');
    assert.equal(accepted.receipt,'receipt');
    sql.exec("UPDATE contact_profiles SET data=?",JSON.stringify({...profile,mobile:'81230001'}));
    await dispatch(school,provider);
    assert.deepEqual(sent,mode==='retry'?['6591234567','6591234567']:['6591234567']);
    assert.equal(sql.exec("SELECT recipient FROM wa_jobs WHERE status='accepted'")[0].recipient,'•••• 4567');
  });
}

test('A booking confirmation follows an active staff ID to a newly saved mobile exactly once',async t=>{
  const {sql,call,school}=fixture(t);
  const {venueTemplate}=await import('../server/wa-catalog.mjs');
  school.env.WHATSAPP_ACCESS_TOKEN='fixture';
  await call(admin,'configure',{enabled:true});
  sql.exec('UPDATE wa_settings SET catalog=? WHERE id=1',JSON.stringify([{...venueTemplate,status:'APPROVED'}]));
  sql.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT)');
  sql.exec('CREATE TABLE suite_documents(module TEXT,data TEXT)');
  const data={rooms:[{id:'lab',unit:'Science'}],bookings:[]};
  const sends=[];
  for(const id of ['first','second','third']) {
    const prev=structuredClone(data);
    data.bookings.push({id,room:'lab',kind:'Booking',status:'Confirmed',date:publication().date,
      owner:viewer.email,from:'16:30',to:'17:30'});
    sql.exec("DELETE FROM suite_documents WHERE module='venues'");
    sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(data));
    changeNotices(sql,'venues',data,prev,viewer.email,data.bookings.length);
    if(id==='second') sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','91234567')");
    await dispatch(school,async(_,options)=>{
      sends.push(JSON.parse(options.body).to);
      return Response.json({messages:[{id:'proof'+sends.length}]});
    });
  }
  assert.deepEqual(sends,['6580000000','6591234567','6591234567']);
  assert.deepEqual(sql.exec("SELECT recipient,receipt FROM wa_jobs WHERE status='accepted' ORDER BY rowid")
    .map(r=>[r.recipient,r.receipt]),[['•••• 0000','proof1'],['•••• 4567','proof2'],['•••• 4567','proof3']]);
});
