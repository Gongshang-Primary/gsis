import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { cancelTimetableConflicts } from '../server/venue-source.mjs';

test('Applied timetable follows a renamed room while approval access follows the current owner', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const person = (name, role) => ({ email: name + '@gsps.edu.sg', role });
  const admin = person('admin', 'admin'),
    holder = person('holder', 'user');
  const former = person('former', 'power'),
    current = person('current', 'power');
  const suite = new Suite(sql, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const state = (user) => suite.run('venues', 'state', user);
  const save = (user, { revision, data }) =>
    suite.run('venues', 'save', user, { revision, data, expectedActor: user.email });
  db.exec(
    'CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)',
  );
  for (const owner of [former, current])
    sql.exec("INSERT INTO module_members VALUES ('venues',?,'power')", owner.email);

  const plan = crypto.randomUUID(),
    room = crypto.randomUUID(),
    date = '2099-01-05';
  const publish = (unit) =>
    sql.exec(
      'INSERT INTO publications VALUES(?)',
      JSON.stringify({ id: plan, venues: [{ id: room, unit, name: 'Studio' }] }),
    );
  publish('Old unit');
  const setup = state(admin);
  Object.assign(setup.data.rooms[0], { enabled: true, special: true, owners: [former.email] });
  save(admin, setup);
  const draft = state(holder);
  const slots = ['07:30', '08:00', '08:30', '09:00', '09:30'];
  for (let i = 0; i < 4; i++)
    draft.data.bookings.push({
      id: crypto.randomUUID(),
      kind: 'Booking',
      room,
      date,
      from: slots[i],
      to: slots[i + 1],
      owner: holder.email,
      status: 'Pending',
      size: 2,
      purpose: 'Private activity',
    });
  save(holder, draft);
  const approval = state(former);
  for (const i of [0, 1, 3]) approval.data.bookings[i].status = 'Confirmed';
  save(former, approval);
  const stale = state(former);
  stale.data.bookings[2].status = 'Confirmed';
  const transfer = state(admin);
  transfer.data.rooms[0].owners = [current.email];
  save(admin, transfer);
  assert.throws(() => save(former, stale), { status: 409 });

  publish('New unit');
  const day = { date, staplerDate: date, lessons: [{ periods: '2-3', venue: 'Old unit' }] };
  const applied = { days: { [date]: day } };
  writeRoster(sql, applied);
  const notify = t.mock.fn();
  cancelTimetableConflicts(sql, {}, applied, [], admin.email, Date.parse(date + 'T07:00:00+08:00'), notify);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(notify.mock.calls[0].arguments[0].rooms[0].unit, 'New unit');
  const history = state(holder).data.bookings;
  assert.deepEqual(
    history.map((b) => b.status),
    ['Confirmed', 'Cancelled', 'Pending', 'Confirmed'],
  );
  assert.equal(history[1].timetableConflict, 'suspended');
  const redacted = state(former);
  assert.doesNotMatch(
    JSON.stringify(redacted),
    /Private activity|holder@|current@|Old unit|timetableConflict/,
  );
  const review = state(current);
  assert.equal(review.data.bookings.length, 3);
  const pending = review.data.bookings.find((b) => b.status === 'Pending');
  assert.equal(pending.owner, holder.email);
  pending.status = 'Confirmed';
  assert.throws(() => save(current, review), /Roster timetable/);
  assert.deepEqual(state(holder).data.bookings, history);
});
