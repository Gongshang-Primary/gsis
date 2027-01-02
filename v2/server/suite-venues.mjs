import { check, text, list, date, time } from './suite-calendar.mjs';
import { bookingEnded, dayMinutes, firstOccurrences, interval, requiresApproval, roomPolicy, sameBookingDetails, spaceMatcher, venueConflict } from '../public/venue-time.js';
import { period, periodCount } from '../public/lord-schedule.js';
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
// A stored assignment is never a substitute for current Venues membership.
const hasCurrentOwner = (room, powerUsers) => room.owners?.some(email => powerUsers.includes(email));
function assignments(rooms, user, powerUsers) {
  return new Set(user.role === 'power' && powerUsers.includes(user.email)
    ? rooms.filter(r => r.owners?.includes(user.email)).map(r => r.id)
    : []);
}
// A historical Power grant may no longer be current. Close the room in the
// response without changing saved data or exposing its owners to other users.
const temporarilyClosed = (r, powerUsers) =>
  r.enabled && roomPolicy(r) !== 'free' && !hasCurrentOwner(r, powerUsers);
function availableRooms(rooms, powerUsers) {
  return rooms.map(r => temporarilyClosed(r, powerUsers) ? { ...r, enabled:false } : r);
}
function visibleRooms(rooms, user, assigned) {
  return rooms.map(r => r.owners
    ? { ...r, owners: assigned.has(r.id) ? [user.email] : [],
        ...(r.owners.length && !assigned.has(r.id) ? { hasOwners:true } : {}) }
    : r);
}
const readable = (b, user, assigned) => b.owner === user.email ||
  (b.kind === 'Booking' && assigned.has(b.room) &&
    (b.status==='Pending' || (b.status==='Confirmed' && !bookingEnded(b))));
export function view(data, user, { powerUsers = [] } = {}) {
  const rooms = availableRooms(data?.rooms || [], powerUsers);
  if (user.role === 'admin') return { ...data, rooms };
  const assigned = assignments(rooms, user, powerUsers);
  // A reassigned holder may not see the first booking. Expose only the
  // holder's own references that will require review, never the other row.
  const bookings = data?.bookings || [];
  const first = firstOccurrences(bookings);
  const approvalOnAmend = bookings.filter(b => b.kind === 'Booking' && b.series &&
    b.owner === user.email && active(b) && first.get(b.series).owner !== user.email)
    .map(b => b.id);
  return {
    ...(approvalOnAmend.length && { approvalOnAmend }),
    rooms: visibleRooms(rooms, user, assigned),
    bookings: bookings
      .filter((b) => active(b) || b.owner === user.email)
      .map((b) => (readable(b, user, assigned) ? b : occupancy(b))),
  };
}

function validateRooms(rooms, priorRooms, powerUsers, deployedIds) {
  // The server has already projected all live and historical rooms.
  // An older directory must not become unsaveable after a new edition.
  if (deployedIds && Array.isArray(rooms))
    check(rooms.length <= priorRooms.size, 'Only Deploy can add rooms. Refresh the published register.');
  const byId = list(rooms, deployedIds ? priorRooms.size : 500),
    live = new Set(deployedIds),
    names = new Set();
  for (const r of rooms) {
    keys(r, ['id', 'unit', 'name', 'enabled', 'capacity', 'buffer', 'link', 'notes', 'restricted', 'special', 'owners']);
    check(r.special === undefined || typeof r.special === 'boolean', 'Choose a valid room policy.');
    check(r.restricted === undefined || typeof r.restricted === 'boolean', 'Choose whether approval is required.');
    if (r.owners !== undefined) {
      check(Array.isArray(r.owners) && new Set(r.owners).size === r.owners.length,
        'Assign each room owner only once.');
      const prior = priorRooms.get(r.id);
      if (!same(r.owners, prior?.owners))
        check(r.owners.every(email => powerUsers.includes(email)), 'Assign existing Venues Power Users only.');
    }
    if (r.enabled && roomPolicy(r) !== 'free' && !same(r, priorRooms.get(r.id)))
      check(hasCurrentOwner(r, powerUsers), 'Assign a current Venues Power User before opening this room.');
    text(r.unit, 200);
    text(r.name, 200);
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
    // A published room can take the unit of a retired local room. The closed
    // record remains available for its original links and history only.
    const prior = priorRooms.get(r.id);
    if (deployedIds && !live.has(r.id) && !r.enabled && prior?.unit === r.unit) continue;
    const key = r.unit.toUpperCase().replace(/\s/g, '');
    check(!names.has(key), 'Duplicate venue unit ' + r.unit);
    names.add(key);
  }
  return byId;
}

export function validate(next, previous, user, { powerUsers = [], deployedIds } = {}) {
  // Read-only projection. A tab can send it back, but it never grants a decision.
  delete next.approvalOnAmend;
  keys(next, ['rooms', 'bookings']);
  const admin = user.role === 'admin';
  const previousRooms = previous?.rooms || [];
  const priorRooms = new Map(previousRooms.map(r => [r.id, r]));
  const assigned = assignments(previousRooms, user, powerUsers);
  if (!admin) {
    const visible = visibleRooms(availableRooms(previousRooms, powerUsers), user, assigned);
    const denied = 'Administrator access required for room changes.';
    check(Array.isArray(next.rooms) && next.rooms.length === visible.length, denied);
    next.rooms = next.rooms.map((room, index) => {
      const prior = previousRooms[index];
      if (same(room, visible[index])) return prior;
      if (prior.enabled && !visible[index].enabled)
        throw Error('This room has no current approver. Contact the Venues administrator.');
      const policy = { restricted:room.restricted, ...(prior.special && { special:false }) };
      check(assigned.has(prior.id) && typeof room.restricted === 'boolean' &&
        same(room, { ...visible[index], ...policy }), denied);
      return { ...prior, ...policy };
    });
  }
  const rooms = validateRooms(next.rooms, priorRooms, powerUsers, deployedIds);
  // An admin also sends the entire room list. Preserve the saved setting
  // for an untouched projection. A real role removal closes the room in
  // updateOwnerAccess and advances the revision before this save can run.
  if (admin) for (const room of next.rooms) {
    const prior = priorRooms.get(room.id);
    if (prior && temporarilyClosed(prior,powerUsers) && same(room,{...prior,enabled:false}))
      room.enabled = true;
  }
  const before = previous?.bookings || [],
    old = list(before, 5000);
  for (const room of previousRooms) {
    if (rooms.has(room.id)) continue;
    check(!deployedIds?.includes(room.id), 'Deployed venues cannot be deleted.');
    check(!before.some(b => b.room === room.id && active(b)), 'Resolve open bookings or blocks before deletion.');
  }
  // Hidden occupancy rows are projections. Restore private fields from authoritative records.
  if (!admin) {
    // Index the submitted projection once. Missing private history is
    // appended below and must still count toward the full register.
    check(Array.isArray(next.bookings) && next.bookings.length<=5000,'Expected up to 5000 rows.');
    const positions=new Map(next.bookings.map((row,index)=>[row?.id,index]));
    for (const b of before) {
      if (readable(b, user, assigned)) continue;
      const index = positions.get(b.id) ?? -1;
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
  // Check both complete snapshots, including amended siblings and private rows.
  const first = firstOccurrences(next.bookings);
  for (const [series, prior] of firstOccurrences(before))
    check(first.get(series)?.id === prior.id,
      'This would change the first occurrence in the series. Choose another date or time.');
  const sameSpace = spaceMatcher(next.rooms);
  const intervals = new Map();
  for (const b of next.bookings) {
    const prior = old.get(b.id),
      room = rooms.get(b.room);
    // Only the timetable service may attach a cancellation reason. A later
    // room deletion may add the historical room label below, never change it.
    if (Object.hasOwn(b, 'timetableConflict') || (prior && Object.hasOwn(prior, 'timetableConflict'))) {
      check(prior?.kind === 'Booking' && prior.status === 'Cancelled' &&
        ['baseline', 'suspended', 'inventory'].includes(prior.timetableConflict) && same(b, prior),
        'Timetable cancellation history cannot be changed.');
      if (room && !prior.roomLabel) continue;
    }
    if (prior?.roomLabel || !room) {
      // Deploy can restore an ID before this save. Keep its retired history
      // immutable and reject an attempt to create that ID in Venues itself.
      check((!room || priorRooms.has(b.room)) && prior && !active(prior) && same(b, prior),
        'A referenced venue cannot be removed or reused.');
      if (!prior.roomLabel) {
        const source = priorRooms.get(prior.room);
        check(source, 'Missing historical venue.');
        b.roomLabel = source.unit + ' · ' + source.name;
      }
      continue;
    }
    keys(b, ['id', 'kind', 'room', 'date', 'from', 'to', 'purpose', 'size', 'owner', 'status', 'series']);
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
    text(b.purpose, 300, b.kind === 'Booking');
    const changed = !same(prior, b);
    if (changed) {
      check(!prior || active(prior), 'Cancelled or declined reservations cannot be changed.');
      check(!prior || prior.kind === b.kind, 'Reservation type cannot change.');
      check(!prior || prior.series === b.series, 'Reservation series cannot change.');
      check(b.kind === 'Booking' || admin, 'Only administrators can manage closures or timetable blocks.');
      const decision = prior?.status === 'Pending' && b.kind === 'Booking' &&
        ['Confirmed', 'Declined'].includes(b.status) && same({ ...b, status: prior.status }, prior);
      if (decision) {
        check(admin || assigned.has(b.room), 'Only an assigned room owner or administrator can decide this request.');
        check(b.status !== 'Confirmed' || !bookingEnded(b), 'This booking has ended. You can only decline it.');
      } else {
        check(!prior || admin || prior.owner === user.email, 'Booking owner required.');
        check(admin || b.owner === user.email, 'You can only book for yourself.');
      }
      if (b.status === 'Cancelled' || b.status === 'Declined') {
        check(decision || (prior && b.status === 'Cancelled' && same({ ...b, status: prior.status }, prior)),
          'Invalid cancellation or decision.');
      } else {
        if (roomPolicy(room) !== 'free' && b.kind === 'Booking')
          check(hasCurrentOwner(room, powerUsers),
            'This room has no current approver. Contact the Venues administrator.');
        check(room.enabled || b.kind !== 'Booking', 'This venue is closed to bookings.');
        if (b.kind!=='Booking' && deployedIds && !deployedIds.includes(room.id)) {
          // An existing entry may need a corrected reason. Never add or
          // extend a reservation against a retired physical identity.
          check(prior && ['room','date','from','to','size','owner','status'].every(key=>b[key]===prior[key]),
            'Only a published Deploy room can receive a new closure or timetable block.');
        }
        if (!decision && b.kind === 'Booking') {
          if (prior?.status==='Confirmed' && b.status==='Pending')
            check(!sameBookingDetails(prior,b),'Change the booking details before requesting approval again.');
          const from = period(b.from), to = period(b.to);
          check(Number.isInteger(from) && from >= 0 && Number.isInteger(to) && to <= periodCount,
            'Choose whole periods between 07:00 and 18:00.');
          // Older series can already be out of order. An amendment to a pending
          // occurrence must never substitute for a separate approval.
          const pending = requiresApproval(room, b.series && first.get(b.series)?.id !== b.id, prior);
          check(b.status === (pending ? 'Pending' : 'Confirmed'),
            pending ? 'This booking requires approval.' : 'This booking is confirmed immediately.');
        }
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
        // A newly submitted reservation must also respect holds on a
        // retired identity. Leave a pair of unchanged historical rows alone.
        if (venueConflict(slot,existing,slot.changed || existing.changed ? sameSpace : undefined))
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
