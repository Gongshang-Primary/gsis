import { check, text, list, date, time } from './suite-calendar.mjs';
import { dayMinutes, interval, venueConflict } from '../public/venue-time.js';
import { uuid } from './classes.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const active = (b) => b.status === 'Pending' || b.status === 'Confirmed';
// The booking grid distinguishes a closed room and a timetable block from an ordinary booking.
const occupancy = (b, includeBlock = true) => ({
  id: b.id, room: b.room, date: b.date, from: b.from, to: b.to, status: b.status,
  ...(includeBlock && ['Closure', 'Timetable'].includes(b.kind) ? { kind: b.kind } : {}),
});
const keys = (entry, allowed) =>
  check(
    Object.keys(entry).every((k) => allowed.includes(k)),
    'Unexpected venues field.',
  );
export function view(data, user) {
  if (['admin', 'power'].includes(user.role)) return data;
  return {
    rooms: data?.rooms || [],
    bookings: (data?.bookings || [])
      .filter((b) => active(b) || b.owner === user.email)
      .map((b) => (b.owner === user.email ? b : occupancy(b))),
  };
}

function validateRooms(rooms) {
  const byId = list(rooms, 500),
    names = new Set();
  for (const r of rooms) {
    keys(r, ['id', 'unit', 'name', 'enabled', 'capacity', 'buffer', 'link', 'notes']);
    text(r.unit, 40);
    text(r.name);
    text(r.notes, 500, true);
    check(typeof r.enabled === 'boolean', 'Set availability.');
    check(
      Number.isInteger(r.buffer) && r.buffer >= 0 && r.buffer <= 180,
      'Buffers must be 0 to 180 minutes.',
    );
    check(
      Number.isInteger(r.capacity) && r.capacity >= 0 && r.capacity <= 10000,
      'Enter a whole capacity or 0 for unspecified.',
    );
    check(!r.link || (r.id !== r.link && byId.has(r.link)), 'Choose a valid linked venue.');
    const key = r.unit.toUpperCase().replace(/\s/g, '');
    check(!names.has(key), 'Duplicate venue unit ' + r.unit);
    names.add(key);
  }
  return byId;
}

export function validate(next, previous, user) {
  keys(next, ['rooms', 'bookings']);
  const admin = user.role === 'admin',
    manager = admin || user.role === 'power';
  const rooms = validateRooms(next.rooms);
  const before = previous?.bookings || [],
    old = list(before, 5000);
  check(admin || same(next.rooms, previous?.rooms || []), 'Administrator access required for room changes.');
  // Hidden occupancy rows are projections. Restore private fields from authoritative records.
  if (!manager) {
    for (const b of before) {
      if (b.owner === user.email) continue;
      const index = next.bookings.findIndex((x) => x.id === b.id);
      // Tabs opened before block labels were added submit the older projection.
      const row = next.bookings[index];
      check(
        active(b) ? row && same(row, occupancy(b, Object.hasOwn(row, 'kind'))) : index < 0,
        'Another staff booking cannot be modified.',
      );
      if (index >= 0) next.bookings[index] = b;
      else next.bookings.push(b);
    }
  }
  const incoming = list(next.bookings, 5000);
  for (const b of before) check(incoming.has(b.id), 'Use Cancel to release an existing booking.');
  const intervals = new Map();
  const priorRooms = new Map((previous?.rooms || []).map((r) => [r.id, r]));
  for (const b of next.bookings) {
    const prior = old.get(b.id),
      room = rooms.get(b.room);
    keys(b, ['id', 'kind', 'room', 'date', 'from', 'to', 'purpose', 'size', 'owner', 'status', 'series']);
    check(room, 'A referenced venue cannot be removed.');
    date(b.date);
    const start = time(b.from),
      end = time(b.to);
    check(start < end, 'End time must follow start time.');
    check(['Booking', 'Closure', 'Timetable'].includes(b.kind), 'Invalid reservation type.');
    check(
      ['Pending', 'Confirmed', 'Cancelled', 'Declined'].includes(b.status),
      'Invalid reservation status.',
    );
    check(typeof b.owner === 'string' && /^[^@\s]+@gsps\.edu\.sg$/.test(b.owner), 'Choose a school email.');
    check(Number.isInteger(b.size) && b.size >= 0 && b.size <= 10000, 'Enter a valid group size.');
    check(!b.series || uuid(b.series), 'Invalid series ID.');
    text(b.purpose, 300);
    const changed = !same(prior, b);
    if (changed) {
      check(!prior || active(prior), 'Cancelled or declined reservations cannot be changed.');
      check(!prior || prior.kind === b.kind, 'Reservation type cannot change.');
      check(b.kind === 'Booking' || admin, 'Only administrators can manage closures or timetable blocks.');
      check(!prior || manager || prior.owner === user.email, 'Booking owner required.');
      check(manager || b.owner === user.email, 'You can only book for yourself.');
      if (b.status === 'Cancelled' || b.status === 'Declined') {
        check(
          prior &&
            (b.status === 'Cancelled' || (manager && prior.status === 'Pending')) &&
            same({ ...b, status: prior.status }, prior),
          'Invalid cancellation or decision.',
        );
      } else {
        check(room.enabled || b.kind !== 'Booking', 'This venue is closed to bookings.');
        check(manager || b.status === 'Pending', 'Bookings require approval.');
        check(b.kind === 'Booking' || b.status === 'Confirmed', 'Closures must be confirmed.');
        check(!room.capacity || b.size <= room.capacity, 'Venue capacity exceeded.');
      }
    }
    if (!active(b)) continue;
    const slot = interval(room, b.date, start, end);
    const oldRoom = priorRooms.get(room.id);
    slot.changed = changed || oldRoom?.link !== room.link || oldRoom?.buffer !== room.buffer;
    for (const day of [slot.day, slot.day - dayMinutes, slot.day + dayMinutes]) {
      for (const existing of intervals.get(day) || []) {
        // Keep unrelated edits possible if an older release allowed a
        // midnight clash. Recheck either side on any change to the pair.
        if (day !== slot.day && !slot.changed && !existing.changed) continue;
        if (venueConflict(slot, existing))
          throw Error(
            room.unit +
              ' is unavailable on ' +
              b.date +
              ' at ' +
              b.from +
              '. Check linked rooms and buffers.',
          );
      }
    }
    if (!intervals.has(slot.day)) intervals.set(slot.day, []);
    intervals.get(slot.day).push(slot);
  }
}
