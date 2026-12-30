import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { adhocRequest, equipmentRequest, board, initialise } from '../server/equipment-db.mjs';

const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const ref = 'abcdabcd-1234-4567-89ab-123456789abc', slot = crypto.randomUUID();
const jpeg = Buffer.from([255,216,255,192,0,11,8,0,1,0,1,1,1,17,0,255,218,0,8,1,1,0,0,63,0,0,255,217]).toString('base64');
const lookup = { action: 'lookup', ref, name: 'Test Collector', mobile: '+65 8123 4567' };
const collect = { ...lookup, action: 'collect', revision: 0, quantities: { [slot]: 2 }, proofs: [{ slot, jpeg }] };
const back = { ...collect, action: 'return', revision: 1, quantities: { [slot]: 1 }, mobile: '81234567' };
const booking = {
  id: ref, name: 'Cart X', date: today, from: '07:30', to: '10:30', requested: 2, status: 'Booked',
  owner: 'private@gsps.edu.sg', className: 'Private class', subject: 'Private subject', notes: 'Private notes',
  items: [{ id: slot, name: 'Tray', capacity: 3, out: 0, returned: 0, privateField: 'Private' }],
};

async function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const run = (query, values = []) => ({
    bind: (...args) => run(query, args),
    first: async () => db.prepare(query).get(...values),
    all: async () => ({ results: db.prepare(query).all(...values) }),
    execute: () => {
      const stmt = db.prepare(query);
      if (stmt.columns().length) return { results: stmt.all(...values) };
      return { results: [], meta: stmt.run(...values) };
    },
  });
  const equipment = {
    prepare: run,
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const result = statements.map(s => s.execute());
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const school = {
    v2Workspace: true, suite: { role: () => 'user' }, sql: { exec: () => [] },
    env: { EQUIPMENT: equipment, LORD_SCRIPT_AUDIENCE: 'test', LORD_SCRIPT_EMAIL: 'test@gsps.edu.sg' },
  };
  school.equipmentReady = initialise(equipment, school.sql);
  await school.equipmentReady;
  const put = row => db.prepare('INSERT OR REPLACE INTO equipment_bookings VALUES(?,?,?,?)')
    .run(row.id, row.date, row.status, JSON.stringify(row));
  put(booking);
  const count = table => db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
  return { school, call: body => adhocRequest(school, body), db, put, count };
}

test('short reference, wrong dates, missing proof relay, bad phone and private fields', async t => {
  const { school, call, put } = await setup(t);
  const result = await call(lookup);
  assert.doesNotMatch(JSON.stringify(result), /private|8123|Collector|@/i);
  assert.equal(result.booking.ref, ref);
  const state = email => equipmentRequest(school, 'lord', 'state', { email, role: 'user' });
  assert.equal((await state(booking.owner)).data.bookings[0].id, ref);
  assert.doesNotMatch(JSON.stringify(await state('other@gsps.edu.sg')), new RegExp(ref));
  assert.doesNotMatch(JSON.stringify(await board(school.env.EQUIPMENT)), new RegExp(ref));
  for (const change of [{ ref: ref.slice(0,8) }, { action: 'cancel' }, { name: '' }, { mobile: '12345678' }])
    await assert.rejects(call({ ...lookup, ...change }));
  put({ ...booking, date: '2001-01-01' });
  await assert.rejects(call(lookup), { status: 403 });
  put(booking);
  put({ ...booking, id: ref.toUpperCase() });
  await assert.rejects(call(lookup), { status: 403 });
  delete school.env.LORD_SCRIPT_EMAIL;
  await assert.rejects(call(lookup), { status: 503 });
});

test('proofs, quantities and current revision are mandatory before any writes', async t => {
  const { call, count, put } = await setup(t);
  for (const change of [{ revision: 3 }, { proofs: [] }, { proofs: [{ slot, jpeg: 'bad' }] },
    { quantities: { [slot]: 4 } }, { quantities: { [slot]: true } }, { quantities: { [slot]: 1, extra: 1 } }])
    await assert.rejects(call({ ...collect, ...change }));
  put({ ...booking, id: crypto.randomUUID(), date: '2001-01-01', status: 'Collected',
    items: [{ ...booking.items[0], out: 1 }] });
  await assert.rejects(call(collect), /Outstanding return/);
  for (const table of ['lord_adhoc', 'equipment_events', 'lord_outbox']) assert.equal(count(table), 0);
});

test('collector and private contact are distinct from the owner, partial returns require original mobile', async t => {
  const { call, db, count } = await setup(t);
  assert.equal((await call(collect)).booking.status, 'Collected');
  assert.equal((await call(lookup)).revision, 1);
  for (const req of [lookup, back]) await assert.rejects(call({ ...req, mobile: '99999999' }), { status: 403 });
  assert.equal((await call(back)).booking.items[0].returned, 1);
  await assert.rejects(call(back), { status: 409 });
  assert.equal((await call({ ...back, revision: 2 })).booking.status, 'Returned');
  await assert.rejects(call(lookup), { status: 403 });
  for (const table of ['lord_adhoc', 'equipment_events', 'lord_outbox']) assert.equal(count(table), 3);
  for (const table of ['equipment_bookings', 'equipment_events', 'lord_outbox'])
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()), /81234567|Test Collector/);
  assert.equal(db.prepare('SELECT mobile FROM lord_adhoc').get().mobile, '81234567');
  const b = JSON.parse(db.prepare('SELECT record FROM equipment_bookings').get().record);
  assert.equal(b.owner, booking.owner);
  assert.equal(b.collectedBy, 'Ad hoc');
  assert.equal(JSON.parse(db.prepare('SELECT record FROM equipment_events').get().record).actor, 'Ad hoc');
});

test('race commits one contact, one audit and one proof', async t => {
  const { call, count } = await setup(t);
  const results = await Promise.allSettled([call(collect), call({ ...collect, mobile: '91234567' })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
  for (const table of ['lord_adhoc', 'equipment_events', 'lord_outbox']) assert.equal(count(table), 1);
});

test('contact failure rolls back proof, audit, booking and revision', async t => {
  const { call, db, count } = await setup(t);
  db.exec("CREATE TRIGGER deny BEFORE INSERT ON lord_adhoc BEGIN SELECT RAISE(ABORT,'private'); END");
  await assert.rejects(call(collect), { status: 503 });
  for (const table of ['lord_adhoc', 'equipment_events', 'lord_outbox']) assert.equal(count(table), 0);
  assert.equal((await call(lookup)).revision, 0);
  assert.equal((await call(lookup)).booking.status, 'Booked');
});

import { reliefApi } from '../server/lord-entry.mjs';
import { apply } from '../server/suite-equipment.mjs';
test('school user books for self without an admin role, ad hoc can never book', async t => {
  const {school,call}=await setup(t);
  const data={items:[{id:slot,enabled:true,capacity:4,name:'Test',buffer:0}]};
  const cmd={action:'book',item:slot,date:today,from:'08:00',to:'09:00',requested:1,owner:'another@gsps.edu.sg'};
  const user={email:'staff+test@gsps.edu.sg',role:'user'};
  apply(cmd,data,user,'lord');
  assert.equal(data.bookings[0].owner,user.email);
  assert.throws(()=>apply(cmd,{items:data.items},{...user,email:'test@example.org'},'lord'));
  await assert.rejects(call({...lookup,...cmd}));
  await assert.rejects(call({...collect,quantities:{[slot]:3}}));
  const url='https://school.test/v2/lord/api/adhoc';
  const req=(origin,body=lookup)=>new Request(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await reliefApi(school,req('https://other.test'))).status,403);
  assert.equal((await reliefApi(school,new Request(url))).status,405);
  assert.equal((await reliefApi(school,req('https://school.test'))).status,200);
  school.reliefWindow.attempts.set('ref:'+ref,18);
  assert.equal((await reliefApi(school,req('https://school.test'))).status,429);
});
