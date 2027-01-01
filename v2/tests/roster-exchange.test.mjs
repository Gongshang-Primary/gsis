import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { dispatch } from '../server/wa.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { instructions, exchangeCurrent } from '../server/roster-exchange.mjs';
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
test('a changed teaching group cannot reuse an old note, publication, request or queued instruction',t=>{
  const {sql,state,act,block}=setup(t);
  act('a','instruct',{text:'For the original class'});
  const [{id}]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const data=readRoster(sql), day=data.days[date];
  const before={...display(day)[0],coverStaffId:'b'};
  const job={date,rowIds:[before.id],recipient:{id:'b'},exchangeId:data.exchange.notes[0].id};
  const visible={...data,visibility:{[date]:true},published:{[date]:[before]}};
  assert.equal(exchangeCurrent(visible,job),true);
  day.lessons[0].groupOnly=true;
  writeRoster(sql,data);
  const refreshed=state('a').exchange[date].blocks[0];
  assert.notEqual(refreshed.id,block.id);
  assert.equal(refreshed.instruction,'');
  assert.equal(state('b').exchange[date].requests[0].status,'expired');
  assert.throws(()=>act('b','accept',{id}),/expired/);
  assert.equal(exchangeCurrent(visible,job),false);
  act('a','instruct',{id:refreshed.id,text:'Only the new group'});
  const fresh=readRoster(sql);
  assert.deepEqual(instructions(fresh,date,before),[]);
  const published=display(fresh.days[date])[0];
  assert.deepEqual(instructions(fresh,date,published).map(n=>n.text),['Only the new group']);
});

test('an accepted peer duty cannot be moved to a different lesson or teaching group on save or publication',t=>{
  const {sql,act,save,state}=setup(t);
  const [request]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:request.id});
  const before=readRoster(sql);
  for (const patch of [{groupOnly:true},{className:'1U'},{subject:'Music'},{venue:'Hall'}]) {
    const changed=structuredClone(before), day=changed.days[date];
    Object.assign(day.lessons[0],patch);
    assert.throws(()=>save('admin',changed),/peer cover/i);
    const rows=display(day);
    changed.visibility={[date]:true};
    changed.published={[date]:rows};
    changed.archive=[{date,rows,id:crypto.randomUUID(),at:new Date().toISOString()}];
    assert.throws(()=>save('admin',changed),/peer cover/i);
    assert.deepEqual(readRoster(sql),before);
  }
  const next=structuredClone(before);
  next.days[date].lessons.push({id:'extra',teachers:['c'],subject:'Art',periods:'4',className:'2A'});
  save('admin',next);
  assert.equal(state('b').exchange[date].requests[0].status,'accepted');
  assert.deepEqual(readRoster(sql).days[date].assignments,before.days[date].assignments);
});

test('accepted shared cover survives row ordering but cannot lose a member with the same class label',t=>{
  const {sql,act,save,state}=setup(t);
  const seed=readRoster(sql), day=seed.days[date];
  Object.assign(day.lessons[0],{subject:'PAL',venue:'Hall'});
  day.lessons.push({...day.lessons[0],id:'second',teachers:['c']});
  day.absences.push({id:'also',staff:'c',periods:'2-3'});
  save('admin',seed);
  const [block]=state('a').exchange[date].blocks;
  const [request]=act('a','ask',{id:block.id,recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:request.id});
  const reordered=readRoster(sql);
  reordered.days[date].lessons.reverse();
  save('admin',reordered);
  assert.equal(state('b').exchange[date].requests[0].status,'accepted');
  const changed=readRoster(sql);
  changed.days[date].lessons.shift();
  assert.throws(()=>save('admin',changed),/peer cover/i);
  assert.equal(readRoster(sql).days[date].lessons.length,2);
});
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
