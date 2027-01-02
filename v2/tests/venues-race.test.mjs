import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite, suiteRequest } from '../server/suite.mjs';

// Use the Suite transaction and real role checks with a fresh in-memory school.
// There is no notification provider, live storage or external fetch.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const admin = { role: 'admin', email: 'admin@gsps.edu.sg' };
  const suite = new Suite(sql, {
    ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg',
  });
  db.exec(
    'CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)',
  );
  function transactionSync(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const school = {
    suite,
    ctx: { storage: { transactionSync } },
    async scheduleExpiry() {},
  };
  const call = async (user, action, body) => {
    const request = new Request(
      'https://venues.test/venues/api/' + action,
      body
        ? {
            method: 'POST',
            body: JSON.stringify({ expectedActor: user.email, ...body }),
          }
        : {},
    );
    const response = await suiteRequest(school, request, { user }, 'venues', action);
    return { status: response.status, ...(await response.json()) };
  };
  const rooms = ['A', 'B'].map((unit) => ({
    id: crypto.randomUUID(),
    unit,
    name: 'Room ' + unit,
    capacity: 40,
    buffer: 10,
    enabled: true,
    link: '',
    notes: '',
  }));
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({venues:rooms.map(({id,unit,name})=>({id,unit,name}))}));
  rooms[1].link = rooms[0].id;
  return { admin, call, rooms };
}

test('A rejected reorder writes no revision or decision and only a fresh explicit approval is audited', async (t) => {
  const { admin, call, rooms } = fixture(t);
  const user = { role: 'user', email: 'requester@gsps.edu.sg' };
  const owner='owner@gsps.edu.sg';
  const access=(await call(admin,'state')).access;
  await call(admin,'members',{revision:access.revision, operation:'add', role:'power', emails:owner});
  rooms[0].owners=[owner];
  rooms[0].restricted = false;
  await call(admin, 'save', { revision: 0, data: { rooms, bookings: [] } });
  const first = {
    id: crypto.randomUUID(), series: crypto.randomUUID(), owner: user.email, room: rooms[0].id,
    kind: 'Booking', status: 'Confirmed', date: '2099-01-05', from: '08:00', to: '08:30', size: 4, purpose: 'Practice',
  };
  const later = { ...first, id: crypto.randomUUID(), date: '2099-01-12', status: 'Pending' };
  const visible=(await call(user,'state')).data.rooms;
  const hold = await call(user, 'save', { revision: 1, data: { rooms:visible, bookings: [first, later] } });
  assert.equal(hold.revision, 2);
  hold.data.bookings[0].date = '2099-01-19';
  const blocked = await call(user, 'save', { revision: 2, data: hold.data });
  assert.equal(blocked.status, 400);
  assert.match(blocked.error, /first occurrence/);
  const reviewed = await call(admin, 'state');
  assert.equal(reviewed.revision, 2);
  assert.deepEqual(reviewed.data.bookings, [first, later]);
  const setup='Venue A ('+rooms[0].id+') free to notify, owners changed';
  assert.deepEqual(reviewed.history.map(entry => entry.action), ['save', setup]);
  const amended = { ...later, purpose: 'Updated practice' };
  const change = await call(user, 'save', { revision: 2, data: { rooms:visible, bookings: [first, amended] } });
  assert.equal(change.revision, 3);
  reviewed.data.bookings[1].status = 'Confirmed';
  assert.equal((await call(admin, 'save', { revision: 2, data: reviewed.data })).status, 409);
  const latest = await call(admin, 'state');
  assert.deepEqual(latest.data.bookings[1], amended);
  latest.data.bookings[1].status = 'Confirmed';
  assert.equal((await call(admin, 'save', { revision: 3, data: latest.data })).revision, 4);
  const final = await call(admin, 'state');
  assert.equal(final.history[0].actor, admin.email);
  assert.deepEqual(final.history.map(entry => entry.action), ['Confirmed ' + later.id, 'save', 'save', setup]);
});

test('Thirty staff requests for a shared room leave one booking and 29 stale revisions', async (t) => {
  const { admin, call, rooms } = fixture(t);
  const initial = await call(admin, 'save', {
    revision: 0,
    data: { rooms, bookings: [] },
  });
  assert.equal(initial.revision, 1);
  const staff = Array.from({ length: 30 }, (_, i) => ({
    role: 'user',
    email: 'staff' + i + '@gsps.edu.sg',
  }));
  const requests = staff.map(({ email }, i) => ({
    id: crypto.randomUUID(),
    kind: 'Booking',
    status: 'Confirmed',
    date: '2098-12-31',
    series: '',
    room: rooms[i % 2].id,
    owner: email,
    size: 4,
    purpose: 'Private ' + i,
    from: '07:00',
    to: '07:30',
  }));
  const result = await Promise.all(
    staff.map((person, i) =>
      call(person, 'save', {
        revision: 1,
        data: { rooms, bookings: [requests[i]] },
      }),
    ),
  );
  assert.equal(result.filter((r) => r.status === 200).length, 1);
  assert.equal(result.filter((r) => r.status === 409).length, 29);
  const index = result.findIndex((r) => r.status === 200);
  const winner = requests[index],
    loser = index % 2 ? 0 : 1;
  const state = await call(staff[loser], 'state');
  assert.equal(state.revision, 2);
  assert.equal(state.data.bookings.length, 1);
  assert.equal(state.data.bookings[0].owner, undefined);
  assert.equal(state.data.bookings[0].purpose, undefined);
  const retry = (from, date) =>
    call(staff[loser], 'save', {
      revision: state.revision,
      data: {
        rooms,
        bookings: [
          ...state.data.bookings,
          {
            ...requests[loser],
            from,
            date,
            to: '08:30',
          },
        ],
      },
    });
  for (const [from, date] of [
    ['07:00', winner.date],
    ['07:30', winner.date],
  ]) {
    const result = await retry(from, date);
    assert.equal(result.status, 400);
    assert.match(result.error, /unavailable/);
  }
  assert.equal((await retry('08:00', winner.date)).revision, 3);
  const saved = await call(admin, 'state');
  assert.equal(saved.data.bookings.length, 2);
  assert.deepEqual(saved.data.bookings[0], winner);
  assert.equal(saved.data.bookings[1].owner, staff[loser].email);
  assert.equal(saved.data.bookings[1].from, '08:00');
});
