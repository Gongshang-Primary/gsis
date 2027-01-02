import { unitKey } from './venue-fields.js';

// Staff see the policy without receiving other owners' account details.
// Older special rooms stay approval only until explicitly reconfigured.
export function roomPolicy(room) {
  if (room?.special) return 'approval';
  if (!room?.owners?.length && !room?.hasOwners) return 'free';
  return room.restricted === false ? 'notify' : 'approval';
}
export function requiresApproval(room, later = false, prior) {
  // A policy edit cannot decide a request already held in this room.
  if (prior?.status === 'Pending' && prior.room === room?.id) return true;
  const policy = roomPolicy(room);
  return policy === 'approval' || (policy === 'notify' && !!later);
}

// Status is the result of an amendment. It cannot by itself justify
// asking the owner to approve the same occurrence again.
export function sameBookingDetails(prior, next) {
  return ['room','date','from','to'].every(key=>prior[key]===next[key]) &&
    prior.purpose.trim()===next.purpose.trim() && prior.size===Number(next.size || 0) &&
    prior.owner.toLowerCase()===(next.owner || prior.owner).trim().toLowerCase();
}

// Singapore calendar dates have fixed 24 hour days. Compare at minute
// resolution so a room's turnaround can extend into the adjacent date.
export const dayMinutes = 1440;
export const bookingEnded = booking =>
  !(Date.parse(booking.date + 'T' + booking.to + ':00+08:00') > Date.now());
export function interval(room, date, from, to) {
  const day = Date.parse(date) / 60000;
  return { room, day, start: day + from, end: day + to };
}
export function linkedRooms(a, b) {
  return a.id === b.id || a.link === b.id || b.link === a.id;
}
// A closed record can still hold a booking at a reused unit. Include it
// when checking availability, without transferring ownership or widening
// automatic timetable cancellations to a different room identity.
export function spaceMatcher(rooms) {
  const units = new Map(rooms.map(r => [r.id, unitKey(r.unit || '') || r.id]));
  const links = new Map();
  // Include one direct link at either unit. Two independent rooms sharing
  // a larger space do not automatically conflict with each other.
  for (const r of rooms) {
    if (!units.has(r.link)) continue;
    const unit = units.get(r.id);
    if (!links.has(unit)) links.set(unit, new Set());
    links.get(unit).add(units.get(r.link));
  }
  return (a, b) => {
    const left = units.get(a.id), right = units.get(b.id);
    return left === right || !!links.get(left)?.has(right) || !!links.get(right)?.has(left);
  };
}
export function venueConflict(a, b, matches=linkedRooms) {
  if (!matches(a.room, b.room)) return false;
  const buffer = Math.max(a.room.buffer || 0, b.room.buffer || 0);
  return a.start < b.end + buffer && a.end + buffer > b.start;
}

export function occurrenceOrder(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.from !== b.from) return a.from < b.from ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

// Include cancelled and declined dates. Releasing a hold does not give the
// next occurrence immediate confirmation. Ties must not depend on row order.
export function firstOccurrences(bookings) {
  const first = new Map();
  for (const b of bookings) {
    if (b.kind !== 'Booking' || !b.series) continue;
    const prior = first.get(b.series);
    if (!prior || occurrenceOrder(b, prior) < 0) first.set(b.series, b);
  }
  return first;
}

// One bit per period and one room index per day. Expand only the dates
// currently in use, including adjacent days for the turnaround buffer.
export function timetableRows(index, from, through = from) {
  if (!index) return [];
  if (Array.isArray(index)) return index;
  const rows = [];
  for (const [date, rooms] of Object.entries(index.days)) {
    if (Date.parse(date) < Date.parse(from)-86400000 || Date.parse(date) > Date.parse(through)+86400000) continue;
    for (const [key, mask] of Object.entries(rooms)) {
      const room = index.rooms[key];
      let prior;
      for (let p=0; p<index.times.length; p++) {
        if (!(mask & (1 << p))) continue;
        const [start,end] = index.times[p];
        if (prior && prior.lastPeriod + 1 === p && prior.to === start) {
          prior.lastPeriod = p;
          prior.to = end;
        } else {
          prior = {id:'roster:'+date+':'+room+':'+p, room, date, from:start, to:end,
            firstPeriod:p, lastPeriod:p,
            kind:'Timetable', status:'Confirmed', source:'Roster', timetableSource:index.sources?.[date]};
          rows.push(prior);
        }
      }
    }
  }
  return rows;
}
