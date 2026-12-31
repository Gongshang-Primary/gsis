import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, view } from '../server/suite-venues.mjs';
const admin = { role: 'admin', email: 'a@gsps.edu.sg' },
  power = { role: 'power', email: 'p@gsps.edu.sg' },
  user = { role: 'user', email: 'b@gsps.edu.sg' };
const id = () => crypto.randomUUID();
const hall = {
  id: id(),
  unit: 'A2-01',
  name: 'Hall',
  enabled: true,
  capacity: 30,
  buffer: 10,
  link: '',
  notes: '',
};
const linked = { ...hall, id: id(), unit: 'A2-02', link: hall.id };
const create = () => ({
  rooms: [hall, linked],
  bookings: [
    {
      id: id(),
      kind: 'Booking',
      room: hall.id,
      date: '2027-04-09',
      from: '09:00',
      to: '10:00',
      purpose: 'Staff only',
      size: 5,
      owner: power.email,
      status: 'Confirmed',
      series: '',
    },
  ],
});
test('Venues validates linked room, direct room, cooldown and capacity', () => {
  const d = create();
  validate(d, {}, admin);
  for (const invalid of [
    { from: '09:20' },
    { from: '10:09' },
    { room: linked.id, from: '08:10', to: '09:00' },
    { date: '2027-02-29' },
    { size: 31 },
    { room: 'no' },
  ]) {
    const doc = structuredClone(d);
    doc.bookings.push({ ...d.bookings[0], id: id(), from: '10:10', to: '10:45', ...invalid });
    assert.throws(() => validate(doc, d, power));
  }
  const ok = structuredClone(d);
  ok.bookings.push({ ...d.bookings[0], id: id(), from: '10:10', to: '10:30' });
  validate(ok, d, power);
});
test('Venues owner privacy and protection for other staff across ordinary booking request', () => {
  const d = create(),
    publicDoc = view(d, user);
  assert.doesNotMatch(JSON.stringify(publicDoc), /Staff only|@gsps/);
  const next = structuredClone(publicDoc);
  next.bookings.push({
    ...d.bookings[0],
    id: id(),
    from: '11:10',
    to: '12:45',
    owner: user.email,
    status: 'Pending',
  });
  validate(next, d, user);
  assert.deepEqual(next.bookings[0], d.bookings[0]);
  for (const status of ['Confirmed', 'Cancelled']) {
    const edit = structuredClone(view(next, user));
    edit.bookings[0].status = status;
    if (status === 'Confirmed') edit.bookings[1].status = 'Confirmed';
    assert.throws(() => validate(edit, next, user));
  }
  const approved = structuredClone(next);
  approved.bookings[1].status = 'Confirmed';
  validate(approved, next, power);
  const cancel = structuredClone(view(approved, user));
  cancel.bookings[1].status = 'Cancelled';
  validate(cancel, approved, user);
});
test('Venues protects room setup, timetable blocks and history', () => {
  const d = create();
  const next = structuredClone(d);
  next.rooms[0].name = 'Changed';
  assert.throws(() => validate(next, d, power), /Administrator/);
  assert.throws(() => validate({ ...d, bookings: [] }, d, admin), /Cancel/);
  const block = structuredClone(d);
  block.bookings.push({ ...block.bookings[0], id: id(), date: '2027-04-10', kind: 'Timetable' });
  assert.throws(() => validate(block, d, power), /administrator/);
  validate(block, d, admin);
  const attempt = structuredClone(block);
  attempt.bookings.push({ ...block.bookings[0], id: id(), date: '2027-04-10' });
  assert.throws(() => validate(attempt, block, admin), /unavailable/);
});

test('Staff see timetable and closure labels without private booking data', () => {
  for (const kind of ['Closure', 'Timetable']) {
    const stored = create();
    Object.assign(stored.bookings[0], {kind, owner:admin.email});
    validate(stored, {}, admin);
    const visible = view(stored, user);
    const [row] = visible.bookings;
    assert.equal(row.kind, kind);
    assert.deepEqual(Object.keys(row).sort(), ['date','from','id','kind','room','status','to']);
    assert.doesNotMatch(JSON.stringify(row), /Staff only|@gsps/);
    const changed = structuredClone(visible);
    changed.bookings[0].kind = 'Booking';
    assert.throws(() => validate(changed, stored, user), /cannot be modified/);
    const current = structuredClone(visible);
    validate(current, stored, user);
    assert.deepEqual(current, stored);
    // An open tab from the previous release still posts occupancy without a type.
    delete row.kind;
    validate(visible, stored, user);
    assert.deepEqual(visible, stored);
  }
  assert.equal(Object.hasOwn(view(create(), user).bookings[0], 'kind'), false);
});

test('Turnaround applies across midnight in either direction for a room and shared space', () => {
  for (const [from, to] of [
    ['2027-12-31', '2028-01-01'],
    ['2028-02-29', '2028-03-01'],
  ]) {
    for (const room of [hall.id, linked.id]) {
      const late = {
        ...create().bookings[0],
        date: from,
        from: '23:10',
        to: '23:55',
      };
      const early = {
        ...late,
        id: id(),
        room,
        date: to,
        from: '00:01',
        to: '00:45',
      };
      const document = { rooms: [hall, linked], bookings: [late, early] };
      assert.throws(() => validate(structuredClone(document), {}, admin), /unavailable/);
      assert.throws(() => validate({ ...document, bookings: [early, late] }, {}, admin), /unavailable/);
      validate({ ...document, bookings: [late, { ...early, from: '00:05' }] }, {}, admin);
      validate(
        {
          ...document,
          bookings: [late, { ...early, from: '00:05', room: hall.id }],
        },
        {},
        admin,
      );
      // Earlier releases allowed both. Keep unrelated saves and cancellation possible.
      const later = { ...early, id: id(), from: '10:00', to: '11:00' };
      validate({ ...document, bookings: [late, early, later] }, document, admin);
      validate({ ...document, bookings: [late, { ...early, status: 'Cancelled' }] }, document, admin);
    }
  }
});
