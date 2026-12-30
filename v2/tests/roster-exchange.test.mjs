import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { dispatch } from '../server/wa.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
const date = '2098-01-06';
const user = (id) => ({ email: id + '@gsps.edu.sg', role: id === 'admin' ? 'admin' : 'user' });
function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => [...rows];
      return rows;
    },
  };
  sql.exec('create table publications(data text)');
  sql.exec('create table contact_profiles(staff text,data text)');
  const suite = new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
  const day = emptyDay(date);
  for (const id of ['a', 'b', 'c']) {
    sql.exec(
      'insert into contact_profiles values (?,?)',
      id,
      JSON.stringify({
        directoryName: id.toUpperCase(),
        email: user(id).email,
        mobile: '8000000' + day.staff.length,
      }),
    );
    day.staff.push({ id, name: id.toUpperCase(), group: 'EO', available: '0-16', quota: '4' });
  }
  day.lessons.push({
    id: 'first',
    periods: '2-3',
    subject: 'EL',
    className: '1T',
    teachers: ['a'],
  });
  day.absences.push({ id: 'one', staff: 'a', periods: '2-3', note: 'Private reason' });
  const state = (id) => suite.run('roster', 'state', user(id));
  const save = (id, data) =>
    suite.run('roster', 'save', user(id), {
      expectedActor: user(id).email,
      revision: state(id).revision,
      data,
    });
  save('admin', { days: { [date]: day }, published: {}, runs: [] });
  sql.exec('update wa_settings set enabled=1');
  const block = state('a').exchange[date].blocks[0];
  const act = (who, action, params = {}) =>
    save(who, { lessonAction: { date, id: block.id, action, ...params } });
  const send = async () => {
    const bodies = [];
    await dispatch(
      {
        sql,
        env: { WHATSAPP_ACCESS_TOKEN: 'local' },
        ctx: { storage: { transactionSync: (f) => f() } },
      },
      async (_, req) => {
        bodies.push(JSON.parse(req.body));
        return Response.json({ messages: [{ id: crypto.randomUUID() }] });
      },
    );
    return bodies;
  };
  return { sql, state, act, save, block, send };
}
test('Only the recipient may agree. Each period becomes peer cover. Instructions follow visible cover once per block.', async (t) => {
  const { state, act, save, block, send, sql } = setup(t);
  assert.deepEqual(
    block.choices.map((r) => r.id),
    ['b', 'c'],
  );
  assert.throws(() => act('b', 'instruct', { text: 'fake' }));
  act('a', 'instruct', { text: 'Read page 40' });
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  assert.throws(() => act('a', 'ask', { recipientId: 'c' }));
  assert.equal(state('c').exchange[date], undefined);
  assert.doesNotMatch(JSON.stringify(state('b')), /Private reason|Read page 40/);
  assert.throws(() => act('c', 'accept', { id: req.id }));
  const messages = await send();
  assert.equal(messages.length, 1);
  assert.match(JSON.stringify(messages), /Requests/);
  act('b', 'accept', { id: req.id });
  assert.throws(() => act('b', 'accept', { id: req.id }));
  const data = readRoster(sql),
    day = data.days[date];
  assert.deepEqual(
    day.assignments.map((a) => [a.origin, a.staffId]),
    [
      ['peer', 'b'],
      ['peer', 'b'],
    ],
  );
  assert.deepEqual(await send(), []);
  const rows = display(day);
  save('admin', {
    ...data,
    visibility: { [date]: true },
    published: { [date]: rows },
    archive: [{ id: crypto.randomUUID(), date, rows, at: new Date().toISOString() }],
  });
  assert.equal(state('b').waDuties[date].periods[0].instruction, 'A · Read page 40');
  assert.doesNotMatch(JSON.stringify(state('c')), /Private reason|Read page 40/);
  assert.equal((await send()).filter((m) => JSON.stringify(m).includes('Read page 40')).length, 1);
  act('a', 'instruct', { text: 'Read page 41' });
  act('a', 'instruct', { text: 'Read page 42' });
  const final = await send();
  assert.equal(final.length, 1);
  assert.match(JSON.stringify(final), /Read page 42/);
  assert.match(JSON.stringify(final), /gsis\.gsps\.edu\.sg.*#Duties/);
  assert.doesNotMatch(JSON.stringify(final), /a@gsps|80000000/);
  act('a', 'instruct', { text: '' });
  assert.equal(state('b').waDuties[date].periods[0].instruction, undefined);
});
test('A withdrawn request is never sent. Duplicate school emails cannot impersonate a teacher.', async (t) => {
  const { act, send, sql, state } = setup(t);
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  act('a', 'withdraw', { id: req.id });
  assert.throws(() => act('b', 'accept', { id: req.id }));
  assert.deepEqual(await send(), []);
  sql.exec(
    'insert into contact_profiles values(?,?)',
    'extra',
    JSON.stringify({ directoryName: 'extra', email: user('a').email }),
  );
  assert.throws(() => act('a', 'ask', { recipientId: 'b' }));
  assert.deepEqual(state('a').exchange, {});
});

test('An agreement replaces an automatic draft but cannot displace manual cover', (t) => {
  const { act, sql } = setup(t);
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  const draft = readRoster(sql);
  const day = draft.days[date];
  day.assignments = display(day).map((row) => ({
    demandId: row.id,
    staffId: 'c',
    origin: 'manual',
  }));
  writeRoster(sql, draft);
  assert.throws(() => act('b', 'accept', { id: req.id }));
  for (const item of day.assignments) item.origin = 'automatic';
  writeRoster(sql, draft);
  act('b', 'accept', { id: req.id });
  assert.ok(
    readRoster(sql).days[date].assignments.every((a) => a.staffId === 'b' && a.origin === 'peer'),
  );
});
