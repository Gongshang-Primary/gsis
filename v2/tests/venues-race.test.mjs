import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite, suiteRequest } from '../server/suite.mjs';

// Use the Suite transaction and real role checks with a fresh in-memory school.
// There is no notification provider, live storage or external fetch.
test('Thirty staff requests for a shared room leave one booking and 29 stale revisions', async (t) => {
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
  rooms[1].link = rooms[0].id;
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
    status: 'Pending',
    date: '2098-12-31',
    series: '',
    room: rooms[i % 2].id,
    owner: email,
    size: 4,
    purpose: 'Private ' + i,
    from: '23:15',
    to: '23:55',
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
            to: date === winner.date ? '23:40' : '00:30',
          },
        ],
      },
    });
  for (const [from, date] of [
    ['23:30', winner.date],
    ['00:01', '2099-01-01'],
  ]) {
    const result = await retry(from, date);
    assert.equal(result.status, 400);
    assert.match(result.error, /unavailable/);
  }
  assert.equal((await retry('00:05', '2099-01-01')).revision, 3);
  const saved = await call(admin, 'state');
  assert.equal(saved.data.bookings.length, 2);
  assert.deepEqual(saved.data.bookings[0], winner);
  assert.equal(saved.data.bookings[1].owner, staff[loser].email);
  assert.equal(saved.data.bookings[1].from, '00:05');
});
