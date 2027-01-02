import assert from 'node:assert/strict';
import test from 'node:test';
import { school, booking, admin, officer, id, date, room } from './fixtures/publication.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
test('Admin cannot pass an arbitrary object in a zero acknowledgement', (t) => {
  const f = school(t),
    r = f.request();
  r.venueReview.acknowledged = { marker: 'private'.repeat(2000) };
  assert.throws(() => f.commit(r), /review|invalid|acknowledg/i);
});
test('Guard historical editions without a register against retiring current stock', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  const prior = f.sql.exec('SELECT data FROM publications WHERE rowid=?', f.old)[0];
  const archived = JSON.parse(prior.data);
  delete archived.venues;
  delete archived.venueSchema;
  f.sql.exec('UPDATE publications SET data=? WHERE rowid=?', JSON.stringify(archived), f.old);
  assert.throws(() => f.commit(f.request(1, true)), /register|historical|invalid|room|inventory/i);
});
test('Guard malformed historical string list', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  const prior = f.sql.exec('SELECT data FROM publications WHERE rowid=?', f.old)[0];
  const archived = JSON.parse(prior.data);
  archived.venues = ['A', 'B'];
  delete archived.venueSchema;
  f.sql.exec('UPDATE publications SET data=? WHERE rowid=?', JSON.stringify(archived), f.old);
  assert.throws(() => f.commit(f.request(1, true)), /register|historical|invalid|room|inventory/i);
});
test('A just ended lesson keeps physical turnaround after a rename before a new booking', (t) => {
  const f = school(t),
    d = '2099-01-04';
  f.edit((data) => (data.rooms.find((r) => r.id === f.a.id).buffer = 60));
  writeRoster(f.sql, { days: { [d]: { date: d, lessons: [{ venue: f.a.short, periods: '2' }] } } });
  const next = () => f.book(booking(f.a, { date: d, from: '09:00', to: '09:30' }));
  assert.throws(next, /timetable/i);
  f.rename(f.a, { short: 'RR2' });
  f.commit(f.request());
  assert.throws(next, /timetable/i);
});
test('Linked room with buffer cancels a pending booking when alias resolves a linked time', (t) => {
  const f = school(t, { pending: true });
  f.edit((data) => {
    const r = data.rooms.find((r) => r.id === f.a.id);
    r.link = f.b.id;
    r.buffer = 60;
  });
  const b = booking(f.b, { from: '09:00', to: '09:30', status: 'Pending' });
  f.book(b);
  f.timetable('Science', true);
  f.rename(f.a, { short: 'Science' });
  const req = f.request(1);
  assert.equal(req.venueReview.pending, 1);
  f.commit(req);
  assert.equal(f.current().bookings[0].timetableConflict, 'suspended');
});
test('Stale approval rejected and nonholder has no private cancelled row', (t) => {
  const f = school(t, { pending: true });
  const b = booking(f.b, { status: 'Pending' });
  f.book(b);
  const approver = f.suite.run('venues', 'state', officer);
  assert.equal(approver.data.bookings[0].owner, b.owner);
  f.venue([f.b]);
  f.commit(f.request(1));
  approver.data.bookings[0].status = 'Confirmed';
  assert.throws(
    () =>
      f.suite.run('venues', 'save', officer, {
        revision: approver.revision,
        expectedActor: officer.email,
        data: approver.data,
      }),
    /refresh/i,
  );
  assert.equal(f.suite.run('venues', 'state', officer).data.bookings.length, 0);
  const holder = { role: 'user', email: b.owner };
  assert.equal(f.suite.run('venues', 'state', holder).data.bookings[0].status, 'Cancelled');
  assert.throws(() => f.edit((d) => (d.bookings[0].status = 'Confirmed')));
});
test('Stale unchanged confirmation rejects a new operational conflict with one substituted room', (t) => {
  const f = school(t);
  f.book(booking(f.a), booking(f.c));
  f.rename(f.a, { short: 'Dawn' });
  f.rename(f.c, { short: 'Sun' });
  f.timetable('Dawn');
  const req = f.request(1);
  f.timetable('Sun');
  assert.throws(() => f.commit(req), /review/i);
});
test('New publication with many retired rooms must not make ordinary Venues save impossible', (t) => {
  const f = school(t),
    data = f.current();
  const base = data.rooms[0];
  while (data.rooms.length < 1000)
    data.rooms.push({ ...base, id: id(), unit: 'Z' + data.rooms.length, enabled: false });
  f.sql.exec("UPDATE suite_documents SET data=? WHERE module='venues'", JSON.stringify(data));
  const edit = () =>
    f.edit((d) => {
      d.rooms.find((r) => r.id === f.a.id).notes += '!';
    });
  edit();
  f.venue([], [room('Z9999', 'New')]);
  const before = f.latest();
  f.commit(f.request());
  assert.equal(f.latest(), before+1);
  assert.equal(f.current().rooms.length,1001);
  assert.doesNotThrow(edit);
});
test('A pending booking survives unchanged identity and the original approver retains access', (t) => {
  const f = school(t, { pending: true });
  f.book(booking(f.b, { status: 'Pending' }));
  f.rename(f.b, { unit: 'Y9', name: 'Renamed', short: 'NewAlias' });
  f.commit(f.request(0));
  const a = f.suite.run('venues', 'state', officer);
  assert.equal(a.data.bookings[0].status, 'Pending');
  a.data.bookings[0].status = 'Confirmed';
  f.suite.run('venues', 'save', officer, {
    revision: a.revision,
    expectedActor: officer.email,
    data: a.data,
  });
  assert.equal(f.current().bookings[0].status, 'Confirmed');
});
test('Explicit reviewed empty register can retire all three current rooms', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.venue([f.a, f.b, f.c]);
  f.commit(f.request(1));
  assert.deepEqual(f.state().deployedIds, []);
  assert.equal(f.current().bookings[0].status, 'Cancelled');
});
