import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, createHash } from 'node:crypto';
import { webhook, settleReceipt } from '../server/wa-inbox.mjs';
import { setupDispatch, whatsapp, rosterInbox } from '../server/wa.mjs';
import { graph, account, sender } from '../server/wa-provider.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';

const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const power = { email: 'power@gsps.edu.sg', role: 'power' };
const duty = { email: 'duty@gsps.edu.sg', role: 'user' };
const viewer = { email: 'viewer@gsps.edu.sg', role: 'user' };
const base = 'https://example.org/v2/roster/api/whatsapp/webhook';
const phone = '6581110000';
const timestamp = (age = 0) => String(Math.floor(Date.now() / 1000) - age);
const message = (id = 'wamid.a', body = 'Hello', age = 0) => ({
  from: phone,
  id,
  type: 'text',
  text: { body },
  timestamp: timestamp(age),
});
const status = (id, action) => ({
  id,
  status: action,
  timestamp: timestamp(),
  errors: [{ code: 12345, message: 'sensitive provider text' }],
});
const payload = (messages = [], statuses = []) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: account,
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: sender },
            contacts: [{ wa_id: phone, profile: { name: 'Test Name' } }],
            messages,
            statuses,
          },
        },
      ],
    },
  ],
});
const sent = (id = 'out.a') => Response.json({ messages: [{ id }] });
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  sql.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT)');
  for (const u of [admin, power, viewer])
    sql.exec("INSERT INTO module_members VALUES('roster',?,?)", u.email, u.role);
  const date = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  writeRoster(sql, { onDuty: { [date]: [duty.email] } });
  const alerts = [];
  const school = {
    sql,
    env: {
      WHATSAPP_APP_SECRET: 'example-app',
      WHATSAPP_ACCESS_TOKEN: 'example-token',
      WHATSAPP_VERIFY_TOKEN: 'verify',
    },
    suite: { role: (app, email) => [admin, power, duty, viewer].find((u) => u.email === email)?.role },
    rosterInbox: (email) => rosterInbox(sql, school.suite.role('roster', email), email),
    inboxAlert: (e) => alerts.push(e),
    ctx: {
      storage: {
        transactionSync: (fn) => {
          db.exec('BEGIN');
          try {
            const result = fn();
            db.exec('COMMIT');
            return result;
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        },
      },
    },
  };
  const post = async (data, secret = 'example-app') => {
    const body = typeof data === 'string' ? data : JSON.stringify(data);
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    return webhook(
      school,
      new Request(base, { method: 'POST', body, headers: { 'X-Hub-Signature-256': 'sha256=' + signature } }),
    );
  };
  const call = (
    operation,
    values = {},
    user = admin,
    send = () => {
      throw Error('Unexpected network request.');
    },
  ) => {
    const selected = values.phone ?? phone;
    const review = {};
    // Existing single officer cases review the latest data at call time.
    // Explicit snapshots below exercise two reviewers and delayed requests.
    if (['Reply', 'Resolve', 'Assign', 'Archive', 'Unarchive', 'Remove'].includes(operation)) {
      review.actionCount = [...sql.exec('SELECT COUNT(*) AS n FROM wa_actions WHERE phone=?', selected)][0].n;
      if (operation === 'Reply')
        review.through = [...sql.exec('SELECT lastId FROM wa_threads WHERE phone=?', selected)][0]?.lastId;
    }
    return whatsapp(
      school,
      user,
      { expectedActor: user.email, operation: 'inbox' + operation, phone, ...review, ...values },
      send,
    );
  };
  return { school, sql, call, post, alerts };
}

test('Webhook verifies subscription, exact signed bytes and pinned business and sender before writing', async (t) => {
  const { school, post, call } = fixture(t);
  const challenge = (token) =>
    webhook(school, new Request(base + '?hub.mode=subscribe&hub.challenge=00123&hub.verify_token=' + token));
  assert.equal(await (await challenge('verify')).text(), '00123');
  assert.equal((await challenge('bad')).status, 403);
  assert.equal((await post(payload([message()]), 'wrong')).status, 403);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('a'.repeat(1048577))).status, 413);
  const bad = payload([message()]);
  bad.entry[0].id = 'not-ours';
  assert.equal((await post(bad)).status, 403);
  const other = payload([message()]);
  other.entry[0].changes[0].value.metadata.phone_number_id = 'wrong';
  assert.equal((await post(other)).status, 403);
  assert.equal((await post(payload([message(), { ...message('b'), from: 'not a phone' }]))).status, 400);
  const [before] = school.sql.exec('SELECT challengeAt,eventAt FROM wa_connection');
  assert.ok(before.challengeAt);
  assert.equal(before.eventAt, null);
  assert.equal((await post(payload([message()]))).status, 200);
  assert.ok(school.sql.exec('SELECT eventAt FROM wa_connection')[0].eventAt);
  delete school.env.WHATSAPP_APP_SECRET;
  assert.equal((await post(payload([message()]))).status, 503);
  assert.equal((await call('List')).threads.length, 1);
});

test('Inbox authorization is fresh, separate from template testing and restricted to individual actors', async (t) => {
  const { school, call, post } = fixture(t);
  await post(payload([message()]));
  for (const operation of ['List', 'Thread', 'Templates', 'Media', 'Reply', 'Assign', 'Read', 'Resolve']) {
    await assert.rejects(call(operation, {}, viewer), { status: 403 });
    await assert.rejects(call(operation, { expectedActor: power.email }), { status: 403 });
  }
  const list = await call('List', {}, duty);
  assert.deepEqual(list.people, [admin.email, duty.email, power.email]);
  assert.equal(list.ready, true);
  assert.equal(list.configured, true);
  assert.doesNotMatch(JSON.stringify(list), /example-token|example-app|wamid/);
  await assert.rejects(call('List', {}, { ...duty, role: 'admin' }), { status: 403 });
  school.rosterInbox = () => false;
  await assert.rejects(call('Thread', {}, duty), { status: 403 });
});

test('Shared read watermark, assignment, resolve and reopen preserve new messages on stale actions and replay', async (t) => {
  const { post, call, alerts } = fixture(t);
  for (let i = 0; i < 2; i++) assert.equal((await post(payload([message()]))).status, 200);
  const { thread, messages } = await call('Thread');
  assert.equal(alerts.length, 1);
  assert.equal(thread.unread, 1);
  assert.equal(thread.name, 'Test Name');
  assert.equal((await call('List', { q: 'ello', filter: 'unread' })).threads.length, 1);
  assert.equal((await call('List', { q: '%' })).threads.length, 0);
  const through = messages[0].id;
  await assert.rejects(call('Assign', { through, assignedTo: viewer.email }));
  assert.equal((await call('Assign', { through, assignedTo: duty.email })).thread.assignedTo, duty.email);
  await call('Resolve', { through, resolved: true });
  assert.equal((await call('List', { filter: 'resolved' })).threads[0].unread, 0);
  await post(payload([message()]));
  assert.equal((await call('Thread')).thread.resolved, true);
  await post(payload([message('second', '2')]));
  assert.equal(alerts.at(-1).menuResponse, true);
  assert.equal((await call('Read', { through })).thread.unread, 1);
  await assert.rejects(call('Resolve', { through, resolved: true }), { status: 409 });
  assert.equal((await call('Thread')).audit.length, 2);
  assert.equal((await call('List', { filter: 'open' })).threads.length, 1);
});

test('History cursor and search include old text, even when a delayed message arrives', async (t) => {
  const { call, post } = fixture(t);
  await post(payload(Array.from({ length: 55 }, (_, i) => message('item' + i, 'item ' + i, i))));
  const page = await call('Thread');
  assert.equal(page.messages.length, 50);
  assert.equal(page.more, true);
  const older = await call('Thread', { before: page.messages[0].id });
  assert.equal(older.messages.length, 5);
  assert.equal(older.more, false);
  assert.equal((await call('List', { q: 'ITEM 0' })).threads.length, 1);
  assert.equal((await call('List', { q: '+65 8111' })).threads.length, 1);
  assert.ok(page.thread.replyUntil > Date.now() + 86390000);
});

test('A new message or another officer reply requires fresh review, but an existing receipt survives', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message('start', 'Need pickup')]));
  const first = (await call('Thread')).thread;
  const stale = { through: first.lastId, actionCount: 0, requestId: crypto.randomUUID(), text: 'On the way' };
  const calls = [];
  const send = async () => {
    calls.push('send');
    return sent();
  };
  await post(payload([message('cancel', 'Cancel pickup')]));
  await assert.rejects(call('Reply', stale, power, send), { status: 409 });
  const { lastId } = (await call('Thread')).thread;
  const next = { ...stale, through: lastId, requestId: crypto.randomUUID(), text: 'Understood' };
  const accepted = await call('Reply', next, duty, send);
  await assert.rejects(call('Reply', { ...next, requestId: crypto.randomUUID() }, power, send), {
    status: 409,
  });
  assert.deepEqual(await call('Reply', next, duty, send), accepted);
  assert.deepEqual(calls, ['send']);
});

test('A message arriving during template review prevents the send', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message('start', 'Need pickup')]));
  const { templates, updatedAt } = await call('Templates');
  const { name, language, components } = templates.find((r) => r.name === 'hello_world');
  const through = (await call('Thread')).thread.lastId;
  const args = {
    through,
    actionCount: 0,
    name,
    language,
    updatedAt,
    requestId: crypto.randomUUID(),
    fields: {},
  };
  const calls = [];
  await assert.rejects(
    call('Reply', args, power, async (url, opts) => {
      if (opts.method) {
        calls.push('send');
        return sent();
      }
      calls.push('lookup');
      await post(payload([message('cancel', 'Cancel pickup')]));
      return Response.json({
        data: [{ name, language, components, category: 'UTILITY', status: 'APPROVED' }],
      });
    }),
    { status: 409 },
  );
  assert.deepEqual(calls, ['lookup']);
  assert.equal((await call('Thread')).messages.length, 2);
});

test('An officer handoff invalidates earlier reviews without changing the read cursor rule', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const old = { through, actionCount: 0 };
  await assert.rejects(
    call('Reply', {
      through,
      actionCount: undefined,
      requestId: crypto.randomUUID(),
      text: 'Earlier client',
    }),
    { status: 409 },
  );
  await assert.rejects(
    call('Reply', { through: undefined, actionCount: 0, requestId: crypto.randomUUID(), text: 'No review' }),
    { status: 409 },
  );
  await call('Assign', { ...old, assignedTo: duty.email });
  await call('Read', old, power);
  await assert.rejects(call('Assign', { ...old, assignedTo: power.email }), { status: 409 });
  await assert.rejects(call('Resolve', { ...old, resolved: true }), { status: 409 });
  await assert.rejects(call('Archive', { ...old, archived: false, confirmed: true }), { status: 409 });
  await assert.rejects(call('Remove', { ...old, archived: false, confirmed: true }), { status: 409 });
  await assert.rejects(call('Reply', { ...old, requestId: crypto.randomUUID(), text: 'Hi' }), {
    status: 409,
  });
  const { thread } = await call('Thread');
  assert.equal(thread.assignedTo, duty.email);
  assert.equal(thread.actionCount, 1);
  await call('Resolve', { through, actionCount: thread.actionCount, resolved: true });
  assert.equal((await call('Thread')).thread.actionCount, 2);
  await call('Resolve', { through, actionCount: 2, resolved: false });
  await assert.rejects(call('Remove', { through, actionCount: 1, confirmed: true, archived: false }), {
    status: 409,
  });
});

test('Text reply claims once, retries share the receipt, wrong content cannot reuse an ID', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const args = { requestId: crypto.randomUUID(), text: 'Hello back' };
  const calls = [];
  const send = async (url, opts) => {
    calls.push({ url, opts });
    return sent();
  };
  await Promise.all([call('Reply', args, power, send), call('Reply', args, power, send)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, graph + sender + '/messages');
  assert.equal(JSON.parse(calls[0].opts.body).to, phone);
  assert.equal((await call('Reply', args, power, send)).status, 'accepted');
  await assert.rejects(call('Reply', { ...args, text: 'Other' }, power, send), { status: 409 });
  await assert.rejects(call('Reply', { ...args, phone: '6582220000' }, power, send), { status: 404 });
  assert.equal((await call('Thread')).messages.length, 2);
  assert.equal(calls.length, 1);
});

test('Expired text blocked. A template requires a matching approved live definition and fresh access', async (t) => {
  const { call, post, school } = fixture(t);
  await post(payload([message('old', 'Hello', 86400)]));
  const requestId = crypto.randomUUID();
  await assert.rejects(call('Reply', { requestId, text: 'late' }), { status: 409 });
  const { templates, updatedAt } = await call('Templates', {}, duty);
  const { name, language, components } = templates.find((r) => r.name === 'hello_world');
  const args = { name, language, updatedAt, requestId, fields: {} };
  const meta = () =>
    Response.json({ data: [{ name, language, components, category: 'UTILITY', status: 'APPROVED' }] });
  await assert.rejects(
    call('Reply', args, duty, async () => Response.json({ data: [] })),
    { status: 409 },
  );
  let count = 0;
  assert.equal(
    (
      await call('Reply', args, duty, async (url, opts) => {
        if (!opts.method) return meta();
        count++;
        return sent();
      })
    ).status,
    'accepted',
  );
  await assert.rejects(
    call('Reply', { ...args, requestId: crypto.randomUUID() }, duty, async () => {
      school.rosterInbox = () => false;
      return meta();
    }),
    { status: 403 },
  );
  assert.equal(count, 1);
});

test('Delivery receipts are monotone, accept early events, never leak errors or change inbound content', async (t) => {
  const { call, post, sql } = fixture(t);
  await post(payload([message()], [status('out.a', 'delivered'), status('template', 'failed')]));
  const args = { requestId: crypto.randomUUID(), text: 'OK' };
  assert.equal((await call('Reply', args, admin, async () => sent())).status, 'delivered');
  sql.exec("INSERT INTO wa_jobs(id,status,receipt) VALUES('id','accepted','template')");
  settleReceipt(sql, 'template');
  const [job] = sql.exec('SELECT status,detail FROM wa_jobs');
  assert.equal(job.status, 'failed');
  assert.match(job.detail, /12345/);
  assert.doesNotMatch(job.detail, /sensitive/);
  await post(
    payload(
      [],
      [
        status('out.a', 'read'),
        status('out.a', 'sent'),
        status('out.a', 'failed'),
        status('wamid.a', 'failed'),
      ],
    ),
  );
  const { messages } = await call('Thread');
  assert.deepEqual(
    messages.map((m) => m.status),
    ['received', 'read'],
  );
});

test('Unconfirmed sends cannot automatically replay', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const args = { requestId: crypto.randomUUID(), text: 'Hi' };
  assert.equal((await call('Reply', args)).status, 'uncertain');
  let count = 0;
  assert.equal(
    (
      await call('Reply', args, admin, async () => {
        count++;
        return sent();
      })
    ).status,
    'uncertain',
  );
  assert.equal(count, 0);
});

test('Attachments use only verified thread IDs, fetch from allowlisted hosts and recheck access', async (t) => {
  const { call, school, post } = fixture(t);
  const image = { ...message(), type: 'image', image: { id: '1234', caption: 'Image' }, text: undefined };
  await post(payload([image]));
  const [m] = (await call('Thread')).messages;
  assert.equal(m.media, true);
  assert.equal(Object.hasOwn(m, 'mediaId'), false);
  assert.equal(Object.hasOwn(m, 'receipt'), false);
  const jpeg = new Uint8Array([255, 216, 255, 224, 255, 217]);
  const meta = (url = 'https://lookaside.fbsbx.com/image', data = jpeg) =>
    Response.json({
      id: '1234',
      mime_type: 'image/jpeg',
      url,
      sha256: createHash('sha256').update(data).digest('base64'),
    });
  let requests = 0;
  await assert.rejects(
    call('Media', { id: m.id }, admin, async () => {
      requests++;
      return meta('https://lookaside.fbsbx.com.example.org');
    }),
    { status: 502 },
  );
  assert.equal(requests, 1);
  const file = (data = jpeg) => new Response(data, { headers: { 'Content-Type': 'image/jpeg' } });
  await assert.rejects(
    call('Media', { id: m.id }, admin, async (url) =>
      String(url).startsWith(graph) ? meta() : file(jpeg.slice(0, 4)),
    ),
    { status: 502 },
  );
  const invalid = new TextEncoder().encode('<script>');
  await assert.rejects(
    call('Media', { id: m.id }, admin, async (url) =>
      String(url).startsWith(graph) ? meta(undefined, invalid) : file(invalid),
    ),
    { status: 502 },
  );
  const response = await call('Media', { id: m.id }, admin, async (url) =>
    String(url).startsWith(graph) ? meta() : file(),
  );
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.equal((await response.arrayBuffer()).byteLength, jpeg.length);
  await assert.rejects(
    call('Media', { id: m.id }, admin, async (url) => {
      if (String(url).startsWith(graph)) return meta();
      school.rosterInbox = () => false;
      return file();
    }),
    { status: 403 },
  );
});

test('Message and alert commit together. Media never acts as urgent text or menu input', async (t) => {
  const { call, post, school, alerts } = fixture(t);
  const queue = school.inboxAlert;
  school.inboxAlert = () => {
    throw Error('Queue unavailable');
  };
  await assert.rejects(post(payload([message()])), /Queue unavailable/);
  assert.deepEqual((await call('List')).threads, []);
  school.inboxAlert = queue;
  await post(
    payload([
      message(),
      { ...message('pic'), type: 'image', text: undefined, image: { caption: '2', id: '1234' } },
    ]),
  );
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].threadId, alerts[1].threadId);
  assert.equal(alerts[1].menuResponse, false);
  assert.equal(alerts[1].text, '');
  assert.equal((await call('Thread')).messages.at(-1).text, '2');
});

test('Delayed older messages enter history without reopening, alerting or extending the reply window', async (t) => {
  const { post, call, alerts } = fixture(t);
  await post(payload([message()]));
  const { thread } = await call('Thread');
  await call('Resolve', { through: thread.lastId, resolved: true });
  await post(payload([message('late', 'Earlier', 60)]));
  const history = await call('Thread');
  assert.equal(history.messages.length, 2);
  assert.equal(history.thread.resolved, true);
  assert.equal(history.thread.unread, 0);
  assert.equal(history.thread.replyUntil, thread.replyUntil);
  assert.equal(alerts.length, 1);
});

test('Archiving and unarchiving are explicit admin actions independent of resolving or marking read', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const body = { through, archived: false, confirmed: true };
  for (const operation of ['Archive', 'Unarchive', 'Remove']) {
    for (const user of [power, duty, viewer])
      await assert.rejects(call(operation, body, user), { status: 403 });
    await assert.rejects(call(operation, { ...body, confirmed: false }), /Confirm/);
  }
  assert.equal((await call('Archive', body)).thread.archived, true);
  assert.equal((await call('List', { filter: 'open' })).threads.length, 0);
  assert.equal((await call('List', { filter: 'unread' })).threads[0].archived, true);
  assert.equal((await call('List', { filter: 'archived' })).threads.length, 1);
  await assert.rejects(call('Remove', body), { status: 409 });
  await post(payload([message('new', 'Still visible')]));
  await assert.rejects(call('Unarchive', { ...body, archived: true }), { status: 409 });
  const latest = (await call('Thread', {}, power)).thread;
  assert.equal(latest.archived, true);
  assert.equal(latest.unread, 2);
  await call('Resolve', { through: latest.lastId, resolved: true }, power);
  assert.equal((await call('List', { filter: 'resolved' })).threads.length, 0);
  await call('Unarchive', { through: latest.lastId, archived: true, confirmed: true });
  assert.equal((await call('List', { filter: 'resolved' })).threads.length, 1);
  const { audit, messages } = await call('Thread');
  assert.deepEqual(
    audit.map((a) => a.action),
    ['Unarchived', 'Resolved', 'Archived'],
  );
  assert.equal(messages.length, 2);
});

test('Dispatch cleanup preserves old resolved conversations including archived ones', async (t) => {
  const { school, sql, call, post } = fixture(t);
  await post(payload([message(), { ...message('b'), from: '6581110001' }]));
  for (const thread of (await call('List')).threads) {
    await call('Resolve', { phone: thread.phone, through: thread.lastId, resolved: true });
    if (thread.phone === phone)
      await call('Archive', { through: thread.lastId, archived: false, confirmed: true });
  }
  sql.exec('UPDATE wa_messages SET at=1');
  sql.exec('UPDATE wa_actions SET at=1');
  sql.exec('UPDATE wa_threads SET inboundAt=1');
  await whatsapp(school, admin, { operation: 'state', expectedActor: admin.email });
  assert.equal((await call('List')).threads.length, 2);
  assert.equal((await call('Thread')).messages.length, 1);
  assert.equal((await call('Thread')).audit.length, 2);
  assert.equal((await call('Thread')).thread.archived, true);
});

test('Confirmed removal only clears that thread. Replayed webhooks cannot restore it', async (t) => {
  const { sql, call, post, alerts } = fixture(t);
  const other = { ...message('another'), from: '6581110001' };
  await post(payload([message(), other]));
  const through = (await call('Thread')).thread.lastId;
  await call('Assign', { through, assignedTo: power.email });
  await call('Archive', { through, archived: false, confirmed: true });
  sql.exec('INSERT INTO wa_menu_sessions VALUES(?,?,?,?)', phone, 'staff', 1, 2);
  sql.exec("INSERT INTO wa_jobs(id,status,payload) VALUES('menu:wamid.a','queued','secret')");
  const result = await call('Remove', { through, archived: true, confirmed: true });
  assert.deepEqual(result, { removed: true });
  assert.equal(sql.exec('SELECT * FROM wa_archives').length, 0);
  assert.equal(sql.exec('SELECT * FROM wa_actions').length, 0);
  assert.equal(sql.exec('SELECT * FROM wa_menu_sessions').length, 0);
  assert.equal(sql.exec('SELECT payload FROM wa_jobs')[0].payload, null);
  assert.deepEqual(
    sql.exec('SELECT phone FROM wa_messages').map((r) => r.phone),
    [other.from],
  );
  assert.equal(sql.exec('SELECT actor FROM wa_removed')[0].actor, admin.email);
  assert.doesNotMatch(JSON.stringify(sql.exec('SELECT * FROM wa_replay')), /wamid|Hello|6581110000/);
  await post(payload([message()]));
  assert.equal(alerts.length, 2);
  await assert.rejects(call('Thread'), { status: 404 });
  await post(payload([message('fresh')]));
  const fresh = await call('Thread');
  assert.equal(fresh.messages.length, 1);
  assert.equal(fresh.thread.archived, false);
  assert.equal(fresh.thread.assignedTo, '');
  await assert.rejects(call('Remove', { through, archived: false, confirmed: true }), { status: 409 });
});

test('Duty access expires immediately when removed and never includes the testing dashboard', async (t) => {
  const { school, sql, call, post } = fixture(t);
  await post(payload([message()]));
  assert.equal((await call('List', {}, duty)).threads.length, 1);
  await assert.rejects(whatsapp(school, duty, { expectedActor: duty.email, operation: 'state' }), {
    status: 403,
  });
  writeRoster(sql, { onDuty: {} });
  await assert.rejects(call('Thread', {}, duty), { status: 403 });
  await assert.rejects(
    call('Assign', { assignedTo: duty.email, through: (await call('Thread')).thread.lastId }),
  );
  assert.deepEqual((await call('List', {}, power)).people, [admin.email, power.email]);
});

test('Receipt refresh correlates retry IDs and returns only outbound states in the authorised thread', async t=>{
  const {call,post,school}=fixture(t);
  const other='6582220000';
  await post(payload([message(),{...message('other.in'),from:other}]));
  const args={requestId:crypto.randomUUID(),text:'Private reply'};
  const reply=await call('Reply',args,power,async()=>sent());
  const second=await call('Reply',{...args,phone:other,requestId:crypto.randomUUID()},admin,async()=>sent('other.out'));
  const [inbound,outbound]=(await call('Thread')).messages;
  assert.equal(reply.id,outbound.id);
  assert.deepEqual(await call('Reply',args,power),reply);
  assert.equal(reply.status,'accepted');
  const ids=[inbound.id,reply.id,second.id,999];
  assert.deepEqual(structuredClone(await call('Receipts',{ids},duty)),{messages:[reply]});
  const poll=async()=>structuredClone((await call('Receipts',{ids},power)).messages);
  for (const [event,expected] of [['sent','sent'],['failed','failed'],['sent','failed'],['delivered','delivered'],
    ['failed','delivered'],['read','read'],['read','read'],['delivered','read']]) {
    await post(payload([], [status('out.a',event),status('out.a',event)]));
    const detail=expected==='failed'?'Delivery failed (code 12345).':'Meta confirmed '+expected+'.';
    assert.deepEqual(await poll(),[{id:reply.id,status:expected,detail}]);
  }
  assert.equal((await call('Reply',args,power)).status,'read');
  assert.equal((await call('Thread')).thread.unread,1);
  await assert.rejects(call('Receipts',{ids},viewer),{status:403});
  await assert.rejects(call('Receipts',{ids,expectedActor:admin.email},power),{status:403});
  await assert.rejects(call('Receipts',{ids,phone:'6583330000'}),{status:404});
  await assert.rejects(call('Receipts',{ids,phone:'unspecified'}),{status:400});
  for(const bad of [undefined,null,[],['1'],[0],[-1],[0.5],[2**53],Array.from({length:51},(_,i)=>i+1)])
    await assert.rejects(call('Receipts',{ids:bad}),{status:400});
  assert.equal((await call('Receipts',{ids:Array.from({length:50},(_,i)=>i+1)})).messages.length,1);
  school.suite.role=()=>'user';
  // Removing the role at the source must also revoke access on the next refresh.
  await assert.rejects(call('Receipts',{ids},power),{status:403});
});

test('Late lower receipts cannot downgrade saved replies and jobs after transient event expiry',async t=>{
  const {call,post,sql}=fixture(t);
  await post(payload([message()]));
  const args={requestId:crypto.randomUUID(),text:'Reply'};
  await call('Reply',args,admin,async()=>sent());
  sql.exec("INSERT INTO wa_jobs(id,status,receipt) VALUES('menu','accepted','out.a')");
  await post(payload([], [status('out.a','read')]));
  sql.exec("UPDATE wa_receipts SET at=0");
  await post(payload([], [status('out.a','failed'),status('out.a','delivered')]));
  assert.equal((await call('Thread')).messages.at(-1).status,'read');
  assert.equal(sql.exec("SELECT status FROM wa_jobs WHERE id='menu'")[0].status,'read');
});

test('Roster API receipt poll performs no writes and expires with the session',async t=>{
  const {suiteRequest}=await import('../server/suite.mjs');
  const {school,sql,post,call}=fixture(t);
  await post(payload([message()]));
  const {id}=await call('Reply',{requestId:crypto.randomUUID(),text:'test'},admin,async()=>sent());
  sql.exec("UPDATE wa_messages SET status='sending',at=0 WHERE id=?",id);
  const poll=user=>suiteRequest(school,new Request(base.replace('/webhook',''),{
    method:'POST',body:JSON.stringify({expectedActor:user.email,operation:'inboxReceipts',phone,ids:[id]}),
  }),{user,sessionId:'session'},'roster','whatsapp');
  sql.exec('PRAGMA query_only=ON');
  for(const user of [admin,power,duty,viewer]){
    school.lookupSession=()=>user;
    const response=await poll(user);
    assert.equal(response.status,user===viewer?403:200);
    if(response.ok) assert.equal((await response.json()).messages[0].status,'uncertain');
  }
  school.lookupSession=()=>null;
  assert.equal((await poll(admin)).status,401);
});

test('Receipt polling ages a stalled reply without writing and accepts later evidence',async t=>{
  const {sql,post,call}=fixture(t);
  await post(payload([message()]));
  const {id}=await call('Reply',{requestId:crypto.randomUUID(),text:'test'},admin,async()=>sent());
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  sql.exec("UPDATE wa_messages SET status='sending',detail='Waiting',at=? WHERE id=?",now-60000,id);
  const poll=async()=> (await call('Receipts',{ids:[id]})).messages[0];
  assert.equal((await poll()).status,'sending');
  sql.exec("UPDATE wa_messages SET at=? WHERE id=?",now-60001,id);
  const aged=await poll();
  assert.equal(aged.status,'uncertain');
  assert.equal(sql.exec('SELECT status FROM wa_messages WHERE id=?',id)[0].status,'sending');
  const full=(await call('Thread')).messages.find(row=>row.id===id);
  assert.equal(full.status,aged.status);
  assert.equal(full.detail,aged.detail);
  await post(payload([], [status('out.a','delivered')]));
  assert.equal((await poll()).status,'delivered');
});

test('Read the exact lost reply receipt without submitting content again or exposing another actor or conversation', async (t) => {
  const { call, post, school } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const requestId = crypto.randomUUID(),
    lookup = { requestId, through };
  let calls = 0;
  const provider = async () => {
    calls++;
    return sent('private-receipt');
  };
  const check = () => call('ReplyStatus', lookup, power, provider);
  assert.deepEqual(await check(), { status: 'missing' });
  assert.equal(calls, 0);
  const body = { ...lookup, text: 'Private reply' };
  const sentReply = await call('Reply', body, power, provider);
  assert.deepEqual(await check(), sentReply);
  assert.deepEqual(await call('ReplyStatus', lookup, admin, provider), { status: 'missing' });
  await assert.rejects(call('ReplyStatus', { ...lookup, expectedActor: admin.email }, power, provider), {
    status: 403,
  });
  await assert.rejects(call('ReplyStatus', { ...lookup, requestId: 'wrong' }, power, provider), {
    status: 400,
  });
  await assert.rejects(call('ReplyStatus', { ...lookup, through: null }, power, provider), { status: 400 });
  const other = '6582220000';
  await post(payload([{ ...message('other'), from: other }]));
  const otherId = (await call('Thread', { phone: other })).thread.lastId;
  await assert.rejects(call('ReplyStatus', { ...lookup, phone: other }, power, provider), { status: 404 });
  assert.deepEqual(
    await call('ReplyStatus', { ...lookup, phone: other, through: otherId }, power, provider),
    { status: 'missing' },
  );
  await post(payload([], [status('private-receipt', 'delivered')]));
  const receipt = await check();
  assert.equal(receipt.id, sentReply.id);
  assert.equal(receipt.status, 'delivered');
  assert.deepEqual(Object.keys(receipt).sort(), ['detail', 'id', 'status']);
  assert.doesNotMatch(JSON.stringify(receipt), /private|@|6581110000/i);
  assert.deepEqual(await call('Reply', body, power, provider), receipt);
  assert.equal(calls, 1);
  school.rosterInbox = () => false;
  await assert.rejects(check(), { status: 403 });
});

test('An unrecorded reply keeps its original ID and cannot cross a removal and recreation of the same number', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const lookup = { requestId: crypto.randomUUID(), through };
  let sends = 0;
  const provider = async () => {
    sends++;
    return sent();
  };
  assert.deepEqual(await call('ReplyStatus', lookup, admin, provider), { status: 'missing' });
  await call('Remove', { through, confirmed: true, archived: false });
  await post(payload([message('replacement')]));
  await assert.rejects(call('ReplyStatus', lookup, admin, provider), { status: 404 });
  await assert.rejects(call('Reply', { ...lookup, text: 'Original message' }, admin, provider), {
    status: 404,
  });
  assert.equal(sends, 0);
});

test('Reply lookup ages only its own stalled result, never writes and never calls the provider', async (t) => {
  const { call, post, sql } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const lookup = { requestId: crypto.randomUUID(), through };
  const { id } = await call('Reply', { ...lookup, text: 'Uncertain' }, admin, async () => sent());
  sql.exec("UPDATE wa_messages SET status='sending',at=? WHERE id=?", Date.now() - 61000, id);
  assert.equal((await call('ReplyStatus', lookup)).status, 'uncertain');
  assert.equal(sql.exec('SELECT status FROM wa_messages WHERE id=?', id)[0].status, 'sending');
});

test('An accepted reply with a lost browser response is reconciled by ID after navigation without calling the provider', async (t) => {
  const { replySession } = await import('../public/inbox-replies.js');
  const { call, post, sql } = fixture(t);
  const ctx = { user: { ...power } };
  const replies = replySession(ctx);
  await post(payload([message()]));
  const { firstId, thread } = await call('Thread');
  replies.enter(phone, firstId);
  const draft = replies.draft(phone);
  draft.text = 'Private reply';
  draft.template = { key: 'notice:en', values: { name: 'Private template' } };
  const action = replies.start(phone, thread.lastId, { text: draft.text }, draft.text);
  let calls = 0;
  const provider = async () => {
    calls++;
    return sent('lost-response');
  };
  await call('Reply', action.payload, power, provider);
  // Discard the response deliberately. No current message can be assumed
  // to be ours, even if its display text is identical.
  await post(payload([message('later', 'Private reply')]));
  const reopened = replySession(ctx);
  assert.equal(reopened.pending.get(phone), action);
  assert.throws(
    () => reopened.start(phone, thread.lastId, { text: 'different' }),
    /Check the conversation/,
  );
  assert.throws(() => reopened.retry(action), /Check the original reply/);
  assert.deepEqual(Object.keys(action.lookup).sort(), ['phone', 'requestId', 'through']);
  await post(payload([], [status('lost-response', 'delivered')]));
  sql.exec('PRAGMA query_only=ON');
  const verified = await call('ReplyStatus', action.lookup, power, provider);
  reopened.finish(action, verified, true);
  assert.equal(verified.status, 'delivered');
  assert.equal(calls, 1);
  assert.equal(draft.text, '');
  assert.equal(draft.template.values.name, 'Private template');
  assert.equal(reopened.pending.size, 0);
  assert.throws(() => reopened.retry(action), /expired/);
});

test('A delayed original template request racing the reviewed retry claims one send and one receipt', async (t) => {
  const { call, post } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const { templates, updatedAt } = await call('Templates', {}, duty);
  const { name, language, components } = templates.find((t) => t.name === 'hello_world');
  const lookup = { requestId: crypto.randomUUID(), through };
  const request = { ...lookup, name, language, fields: {}, updatedAt };
  let start, release;
  const waiting = new Promise((resolve) => (start = resolve));
  const resume = new Promise((resolve) => (release = resolve));
  let sends = 0,
    checks = 0;
  const provider = async (url, opts) => {
    if (!opts.method) {
      if (!checks++) {
        start();
        await resume;
      }
      return Response.json({
        data: [{ name, language, components, category: 'UTILITY', status: 'APPROVED' }],
      });
    }
    sends++;
    return sent();
  };
  const original = call('Reply', request, duty, provider);
  await waiting;
  assert.deepEqual(await call('ReplyStatus', lookup, duty), { status: 'missing' });
  const retry = await call('Reply', request, duty, provider);
  release();
  assert.deepEqual(await original, retry);
  assert.equal(retry.status, 'accepted');
  assert.equal(sends, 1);
  await post(payload([], [status('out.a', 'read')]));
  const verified = await call('ReplyStatus', lookup, duty);
  assert.equal(verified.id, retry.id);
  assert.equal(verified.status, 'read');
  assert.equal(checks, 2);
});

test('Roster API checks reply identity and current session with read only storage', async (t) => {
  const { suiteRequest } = await import('../server/suite.mjs');
  const { school, sql, post, call } = fixture(t);
  await post(payload([message()]));
  const through = (await call('Thread')).thread.lastId;
  const args = { requestId: crypto.randomUUID(), through };
  const stored = await call('Reply', { ...args, text: 'Private' }, admin, async () => sent());
  const check = (user) =>
    suiteRequest(
      school,
      new Request(base.replace('/webhook', ''), {
        method: 'POST',
        body: JSON.stringify({ expectedActor: user.email, operation: 'inboxReplyStatus', phone, ...args }),
      }),
      { user, sessionId: 'session' },
      'roster',
      'whatsapp',
    );
  t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected network request.');
  });
  sql.exec('PRAGMA query_only=ON');
  for (const user of [admin, power, duty, viewer]) {
    school.lookupSession = () => user;
    const response = await check(user);
    assert.equal(response.status, user === viewer ? 403 : 200);
    if (response.ok)
      assert.deepEqual(await response.json(), user === admin ? stored : { status: 'missing' });
  }
  school.lookupSession = () => null;
  assert.equal((await check(admin)).status, 401);
  assert.equal(fetch.mock.calls.length, 0);
});
