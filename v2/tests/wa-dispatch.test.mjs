import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeNotices, dispatch, nextDispatch, ownDuties, setupDispatch, whatsapp } from '../server/wa.mjs';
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
  const call = (user, operation, values = {}, send = async () => assert.fail('unexpected request')) =>
    whatsapp(school, user, { operation, expectedActor: user.email, ...values }, send);
  return { school, sql, call };
}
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
  await assert.rejects(call(admin, 'test', { ...testMessage(), name: 'unapproved' }), /not approved/);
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
  const result = await submit({}, '1', {}, async () =>
    Response.json({ error: { message: 'PRIVATE', code: 100 } }, { status: 400 }),
  );
  assert.equal(result.status, 'rejected');
  assert.doesNotMatch(result.detail, /PRIVATE/);
  const urls = [];
  const rows = await retrieve({}, async (url) => {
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
      ...(urls.length === 1 && { paging: { next: 'https://invalid.example', cursors: { after: 'page2' } } }),
    });
  });
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/);
  assert.ok(
    urls.every((u) => u.startsWith('https://graph.facebook.com/v23.0/971916692625997/message_templates?')),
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
