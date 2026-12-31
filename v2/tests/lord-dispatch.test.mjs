import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setupDispatch } from '../server/wa.mjs';
import { dispatchLord, lordChannels, lordStatus, nextLordAlarm } from '../server/lord-dispatch.mjs';
import retained from '../server/wa-templates.json' with { type: 'json' };

const now = Date.parse('2027-01-04T10:00:00+08:00');
const owner = 'teacher@gsps.edu.sg';
const booked = {
  id: 'booking1', name: 'Test cart', owner, status: 'Booked', requested: 1,
  date: '2027-01-06', from: '08:00', to: '09:00', createdAt: new Date(now - 1000).toISOString(),
  notifyV2: { whatsapp: true, telegram: true },
};
const overdue = {
  ...booked, id: 'late', date: '2027-01-04', status: 'Collected', collectedBy: owner,
  createdAt: new Date(now - 10000000).toISOString(),
  collectedAt: new Date(now - 7000000).toISOString(), items: [{ out: 1, returned: 0 }],
};

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (query, ...args) => db.prepare(query).all(...args) };
  setupDispatch(sql);
  db.exec(`CREATE TABLE equipment_bookings(id TEXT PRIMARY KEY,day TEXT,status TEXT,record TEXT);
    CREATE TABLE publications(data TEXT);
    CREATE TABLE module_members(module TEXT,email TEXT,role TEXT);
    CREATE TABLE contact_profiles(staff TEXT,data TEXT);
    INSERT INTO module_members VALUES('overlord','admin@gsps.edu.sg','admin');`);
  for (const [i, email] of [owner, 'admin@gsps.edu.sg'].entries()) {
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', 'staff' + i,
      JSON.stringify({ directoryName: 'Teacher ' + i, email, mobile: '8000000' + i }));
  }
  sql.exec('UPDATE wa_settings SET enabled=1, catalog=?, updatedAt=?', JSON.stringify(retained), now);
  sql.exec("UPDATE wa_connection SET checkedAt=?,problem=''", now);
  const equipment = {
    prepare(query) {
      const stmt = db.prepare(query);
      return { bind: (...args) => ({
        all: async () => ({ results: stmt.all(...args) }), first: async () => stmt.get(...args),
      }) };
    },
  };
  const env = {
    EQUIPMENT: equipment, WHATSAPP_ACCESS_TOKEN: 'unit',
    LORD_WHATSAPP_ENABLED: 'true', LORD_SCHOOL_AGREEMENT: 'true', LORD_V2_LINKS_READY: 'true',
    LORD_TELEGRAM_ENABLED: 'true', LORD_TELEGRAM_BOT_TOKEN: '123:unit', LORD_TELEGRAM_CHAT_ID: '-1234',
  };
  const put = (b) => sql.exec('INSERT OR REPLACE INTO equipment_bookings VALUES(?,?,?,?)',
    b.id, b.date, b.status, JSON.stringify(b));
  const calls = [];
  const send = async (url, options) => {
    calls.push({ url, options, payload: JSON.parse(options.body) });
    return Response.json(url.startsWith('https://api.telegram.org/')
      ? { ok: true, result: { message_id: 4 } } : { messages: [{ id: 'receipt' }] });
  };
  return { school: { env, sql }, put, calls, send, sql };
}

test('disabled channels do not wake up and old bookings never backfill', async (t) => {
  const { school, put, calls, send } = setup(t);
  put({ ...overdue, notifyV2: undefined });
  assert.deepEqual(lordChannels(school), { whatsapp: true, telegram: true });
  await dispatchLord(school, send, now);
  assert.equal(calls.length, 0);
  school.env.LORD_TELEGRAM_ENABLED = 'false';
  school.env.LORD_SCHOOL_AGREEMENT = 'false';
  assert.equal(nextLordAlarm(school, now), Infinity);
  assert.deepEqual(lordChannels(school), { whatsapp: false, telegram: false });
});

test('one borrower receipt across concurrent wakes, replay and restart', async (t) => {
  const { school, put, calls, send } = setup(t);
  put(booked);
  await Promise.all([dispatchLord(school, send, now), dispatchLord({ ...school }, send, now)]);
  assert.match(lordStatus(school, booked), /Accepted/);
  await dispatchLord({ ...school }, send, now + 60000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.to, '6580000000');
  assert.equal(calls[0].payload.template.name, 'lord_booking_success_v18');
  assert.equal(calls[0].payload.template.components[1].parameters[0].text, '?v2=1&bookingId=booking1&flow=view');
});

test('ambiguous responses and interruption never replay a provider call', async (t) => {
  const { school, put, calls, send } = setup(t);
  put(booked);
  await dispatchLord(school, async () => { throw Error('lost response'); }, now);
  assert.match(lordStatus(school, booked), /Review/);
  await dispatchLord({ ...school }, send, now + 60000);
  assert.equal(calls.length, 0);
});

test('admin channels work independently without a teacher route and target only configured destinations', async (t) => {
  const { school, put, calls, send } = setup(t);
  school.env.LORD_V2_LINKS_READY = 'false';
  put(booked);
  put(overdue);
  await dispatchLord(school, send, now);
  await dispatchLord({ ...school }, send, now + 300000);
  assert.equal(calls.length, 2);
  const wa = calls.find((c) => c.payload.template);
  assert.equal(wa.payload.to, '6580000001');
  assert.equal(wa.payload.template.name, 'lord_cart_overdue_v18');
  const telegram = calls.find((c) => c.payload.chat_id);
  assert.equal(telegram.payload.chat_id, '-1234');
  assert.equal(telegram.options.redirect, 'manual');
  assert.equal(telegram.payload.link_preview_options.is_disabled, true);
  assert.match(telegram.payload.text, /OVERLORD/);
});

test('no fallback catalogue, altered template, cancelled booking or inactive destination can send', async (t) => {
  const { school, put, sql, calls, send } = setup(t);
  put(booked);
  sql.exec('UPDATE wa_settings SET catalog=NULL');
  await dispatchLord(school, send, now);
  const changed = structuredClone(retained);
  changed.find((r) => r.key === 'lord_bookingSuccess').components[0].text += ' extra';
  sql.exec('UPDATE wa_settings SET catalog=?', JSON.stringify(changed));
  await dispatchLord(school, send, now + 60000);
  sql.exec('UPDATE wa_settings SET catalog=?', JSON.stringify(retained));
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryStatus','Inactive')");
  await dispatchLord(school, send, now + 120000);
  put({ ...booked, status: 'Cancelled' });
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryStatus','Active')");
  await dispatchLord(school, send, now + 180000);
  assert.equal(calls.length, 0);
});

test('legacy equipment saves with no messaging settings keep the same email queue and no dispatch tags', async (t) => {
  const { equipmentRequest } = await import('../server/equipment-db.mjs');
  const { school, sql } = setup(t);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const run = (query, values = []) => ({
    bind: (...args) => run(query, args),
    first: async () => db.prepare(query).get(...values),
    all: async () => ({results:db.prepare(query).all(...values)}),
    execute: () => {
      const statement = db.prepare(query);
      if (statement.columns().length) return { results: statement.all(...values) };
      return { results: [], meta: statement.run(...values) };
    },
  });
  sql.exec('CREATE TABLE suite_documents(module TEXT,revision INTEGER,data TEXT)');
  school.env = {
    EQUIPMENT: { prepare: run, batch: async (statements) => statements.map((s) => s.execute()) },
    LORD_SCRIPT_AUDIENCE: 'unit', LORD_SCRIPT_EMAIL: 'test@gsps.edu.sg',
  };
  school.suite = { role: (app) => app === 'overlord' ? 'admin' : 'user' };
  school.v2Workspace = true;
  const save = (app, revision, data) => equipmentRequest(school, app, 'save',
    { email: owner, role: school.suite.role(app) }, { expectedActor: owner, revision, data });
  const item = await save('overlord', 0,
    { action: 'item', name: 'Unit test', capacity: 2, enabled: true, buffer: 0 });
  const saved = await save('lord', 1, {
    action: 'book', item: item.data.items[0].id, date: '2099-01-09', from: '10:00', to: '11:00',
    requested: 1,
  });
  assert.equal(saved.data.bookings[0].notice.whatsapp, 'WhatsApp disabled');
  assert.equal(saved.data.bookings[0].notice.email, 'Queued');
  assert.equal(JSON.parse(db.prepare('SELECT record FROM equipment_bookings').get().record).notifyV2, undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM lord_outbox WHERE type='mail'").get().n, 1);
  assert.equal(nextLordAlarm(school, now), Infinity);
  await dispatchLord(school, () => assert.fail('No provider call expected'), now);
});

test('a definitive refusal is recorded separately from ambiguity and never replayed automatically', async (t) => {
  const { school, put, calls, send } = setup(t);
  put(booked);
  await dispatchLord(school, async () => Response.json({ error: { code: 131026 } }, { status: 400 }), now);
  assert.equal(lordStatus(school, booked), 'Rejected');
  await dispatchLord(school, send, now + 60000);
  assert.equal(calls.length, 0);
});

test('admin notification history strips recipient and provider identifiers', async () => {
  const { lordHistory } = await import('../server/lord-dispatch.mjs');
  const db = new DatabaseSync(':memory:');
  const sql = { exec: q => db.prepare(q).all() };
  assert.deepEqual(lordHistory({sql}), []);
  db.exec("INSERT INTO lord_sends VALUES('lord:01234567-abcd:whatsapp:overdue:private','Accepted',100,'secret')");
  assert.deepEqual(lordHistory({sql}), [
    { reference: 'Loan 01234567', channel: 'WhatsApp', kind: 'overdue', status: 'Accepted', at: 100 },
  ]);
  db.close();
});

test('bounded batches resume from the cursor and recheck live cancellations before sending', async (t) => {
  const { school, put, calls, send } = setup(t);
  for (let i = 10; i < 25; i++) put({ ...booked, id: String(i) });
  await dispatchLord(school, async (...args) => {
    put({ ...booked, id: '11', status: 'Cancelled' });
    return send(...args);
  }, now);
  assert.equal(calls.length, 11);
  await dispatchLord(school, send, now + 60000);
  assert.equal(calls.length, 14);
  assert.equal(lordStatus(school, { ...booked, id: '11', status: 'Cancelled' }, now), 'Skipped');
  assert.equal(new Set(calls.map((c) => c.payload.template.components[1].parameters[0].text)).size, 14);
});

test('missing WhatsApp approval cannot exhaust the dispatch budget or block Telegram', async (t) => {
  const { school, put, calls, send, sql } = setup(t);
  sql.exec('UPDATE wa_settings SET catalog=NULL');
  for (let i = 0; i < 20; i++) put({ ...booked, id: String(i) });
  put(overdue);
  await dispatchLord(school, send, now);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.chat_id, '-1234');
});

test('isolated receipt only permits the marked borrower once and never replays outside the test', async (t) => {
  const { bookingChannels, lordReadiness } = await import('../server/lord-dispatch.mjs');
  const { school, put, calls, send } = setup(t);
  const marker = 'LORD-UAT-20261230-01';
  Object.assign(school.env, { LORD_UAT_ONLY: 'true', LORD_UAT_MARKER: marker, LORD_UAT_EMAIL: owner });
  const b = { ...booked, notes: marker, notice: { whatsapp: 'Queued' } };
  assert.deepEqual(bookingChannels(school, b, 'another@gsps.edu.sg'), {});
  assert.deepEqual(bookingChannels(school, booked, owner), {});
  assert.deepEqual(bookingChannels(school, { ...b, owner: 'admin@gsps.edu.sg' }, owner), {});
  b.notifyV2 = bookingChannels(school, b, owner);
  assert.deepEqual(b.notifyV2, { whatsapp: true, telegram: false, uat: marker });
  const info = JSON.stringify(lordReadiness(school, [{ type: 'photo', pending: 3 }]));
  assert.match(info, /Isolated receipt test/);
  assert.match(info, /1 for review/);
  assert.doesNotMatch(info, /@|20261230|80000000|123:unit|-1234/);
  put({ ...b, id: 'a-wrong', owner: 'admin@gsps.edu.sg' });
  put({ ...b, id: 'a-wrong-marker', notes: 'x' });
  put({ ...b, id: 'another', date: '2027-01-04', from: '10:04', to: '10:55' });
  put(b);
  put(overdue);
  await dispatchLord(school, send, now);
  await dispatchLord(school, send, now + 60000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.to, '6580000000');
  assert.equal(calls[0].payload.template.name, 'lord_booking_success_v18');
  delete school.env.LORD_UAT_ONLY;
  assert.deepEqual(lordChannels(school), { whatsapp: false, telegram: false });
  delete school.env.LORD_UAT_EMAIL;
  delete school.env.LORD_UAT_MARKER;
  put({ ...overdue, status: 'Returned' });
  await dispatchLord(school, send, now + 120000);
  assert.equal(calls.length, 1);
});

test('an unverified catalogue, shared phone or unapproved missing-photo workflow cannot dispatch', async (t) => {
  const { school, put, calls, send, sql } = setup(t);
  put(booked);
  sql.exec("UPDATE wa_connection SET problem='offline'");
  assert.match(lordStatus(school, booked, now), /Blocked.*connection/);
  await dispatchLord(school, send, now);
  sql.exec("UPDATE wa_connection SET problem=''");
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','80000000')");
  assert.match(lordStatus(school, booked, now), /Blocked.*unique mobile/);
  await dispatchLord(school, send, now + 60000);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.mobile','80000001') WHERE staff='staff1'");
  school.env.LORD_FOLLOWUPS_APPROVED = 'true';
  put({ ...booked, date: '2027-01-04', from: '09:00', to: '11:00', notice: { whatsapp: 'Skipped' } });
  await dispatchLord(school, send, now + 120000);
  assert.equal(calls.length, 0);
});

test('closing summary goes once to enabled Telegram and verified OVERLORD admins, never during UAT',async t=>{
  const {notifyEvening}=await import('../server/lord-dispatch.mjs');
  const {school,calls,send,put}=setup(t);
  put({...overdue,sweepDay:'2027-01-04',status:'Returned'});
  await notifyEvening(school,1,send,now);
  assert.equal(calls.length,0);
  school.env.LORD_EVENING_CLOSE='true';
  await notifyEvening(school,1,send,now);
  await notifyEvening(school,1,send,now);
  assert.equal(calls.length,2);
  assert.equal(calls[1].payload.template.name,'lord_force_close_v18');
  assert.equal(calls[1].payload.to,'6580000001');
  school.env.LORD_UAT_ONLY='true';
  await notifyEvening(school,1,send,now+86400000);
  assert.equal(calls.length,2);
});

test('daily duty reminder reaches only the same day ad hoc collector once on an imported loan', async t => {
  const {school, sql, put, calls, send} = setup(t);
  school.env.LORD_ADHOC_LINKS_READY = 'true';
  sql.exec('CREATE TABLE lord_adhoc(booking TEXT,action TEXT,name TEXT,mobile TEXT)');
  const loan = {...overdue, collectedBy:'Ad hoc', to:'10:05', notifyV2:{reliefDay:'2027-01-04'}};
  for (const b of [loan, {...loan,id:'old',notifyV2:{reliefDay:'2027-01-03'}},
    {...loan,id:'landline',mobile:'61234567'}, {...loan,id:'wrongday',collectedAt:new Date(now-86400000).toISOString()},
    {...loan,id:'closed',status:'Returned'}, {...loan,id:'legacy',notifyV2:undefined}]) {
    put(b);
    sql.exec('INSERT INTO lord_adhoc VALUES(?,?,?,?)',b.id,'collect','Relief',b.mobile||'81234567');
  }
  await dispatchLord(school,send,now);
  await dispatchLord(school,send,now+60000);
  assert.equal(calls.length,1);
  assert.equal(calls[0].payload.to,'6581234567');
  assert.match(JSON.stringify(calls[0].payload),/bookingId=late&flow=adhoc-return/);
});

test('A current relief collection on an imported booking without a creation time sends one reminder only',async t=>{
  const {school,sql,put,calls,send}=setup(t);
  school.env.LORD_ADHOC_LINKS_READY='true';
  sql.exec('CREATE TABLE lord_adhoc(booking TEXT,action TEXT,name TEXT,mobile TEXT)');
  const loan={...overdue,id:'import',createdAt:undefined,collectedBy:'Ad hoc',to:'10:05',
    notifyV2:{reliefDay:'2027-01-04'}};
  put(loan);
  put({...loan,id:'unknown',notifyV2:{whatsapp:true,telegram:true}});
  sql.exec('INSERT INTO lord_adhoc VALUES(?,?,?,?)',loan.id,'collect','Relief','81234567');
  await dispatchLord(school,send,now);
  await dispatchLord(school,send,now+60000);
  await dispatchLord(school,send,now+3600000);
  assert.equal(calls.length,1);
  assert.equal(calls[0].payload.to,'6581234567');
  assert.match(JSON.stringify(calls[0].payload),/bookingId=import&flow=adhoc-return/);
});
