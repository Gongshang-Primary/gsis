// Approval of a matching Meta template and
// checking the latest booking are the dispatcher's responsibility.
import { roomPolicy } from '../public/venue-time.js';
import { period, periodCount } from '../public/lord-schedule.js';
import { lseTeacher, noticeDirectory } from './wa-roster.mjs';
const email = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const changed = (b, old) =>
  ['room', 'date', 'from', 'to', 'purpose', 'size', 'series', 'owner'].some((k) => b[k] !== old[k]);
// Only these server supplied values may become message text.
export function cancellationReason(b) {
  if (b.kind !== 'Booking' || b.status !== 'Cancelled') return '';
  if (b.timetableConflict === 'baseline') return 'the baseline timetable requires the room';
  if (b.timetableConflict === 'suspended') return 'the suspended timetable requires the room';
  if (b.timetableConflict === 'inventory') return 'the room is no longer available. Please book another room';
  return '';
}
// Only a cancelled reservation may use the immutable
// historical label. Approvals always require a current room and assignment.
export function noticeRoom(data, booking) {
  if (!booking) return;
  const room = data.rooms.find(r => r.id === booking.room);
  if (!booking.roomLabel) return room;
  if (booking.kind==='Booking' && booking.status==='Cancelled') return {unit:booking.roomLabel};
}
function eventFor(current, old) {
  if (!old) return 'booked';
  if (current.status !== old.status && current.status !== 'Pending') return current.status.toLowerCase();
  if (current.status !== old.status || changed(current, old)) return 'amended';
  return '';
}
export function venueMembers(sql) {
  return [...sql.exec("SELECT email,role FROM module_members WHERE module='venues' AND role='power'")];
}

// The room assignment alone grants no access after a role change.
function currentOwners(room, members) {
  return members.filter(m => m.role === 'power' && room?.owners?.includes(m.email)).map(m => m.email);
}
export function approvalOwners(booking, room, members) {
  return booking.kind === 'Booking' && booking.status === 'Pending' ? currentOwners(room, members) : [];
}
export function notifiedOwners(booking, room, members) {
  if (booking.kind !== 'Booking' || booking.status !== 'Confirmed' || roomPolicy(room) !== 'notify') return [];
  return currentOwners(room, members).filter(address => address !== booking.owner);
}

export function approvalFields(booking, room, requesterName) {
  const date = new Date(booking.date + 'T00:00:00Z');
  const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[date.getUTCMonth()];
  const weekday = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[date.getUTCDay()];
  const boundary = (value, adjustment) => {
    const p = period(value) + adjustment;
    return Number.isInteger(p) && p >= 0 && p < periodCount ? 'P' + p + ' ' + value : value;
  };
  return {
    requester: requesterName || 'A staff member',
    venue: [room.unit, room.name].filter(Boolean).join(' · '),
    day: date.getUTCDate() + ' ' + month + ' ' + date.getUTCFullYear() + ' (' + weekday + ')',
    start: boundary(booking.from,0), end: boundary(booking.to,-1),
    booking_suffix: encodeURIComponent(booking.id),
  };
}

export function cancellationFields(booking, room) {
  const {venue, day, booking_suffix} = approvalFields(booking, room);
  return {venue, day, time:booking.from + ' to ' + booking.to, reason:cancellationReason(booking), booking_suffix};
}

export function venueNotices({
  previous = {},
  data,
  contacts,
  now = Date.now(),
  revision,
  onBlocked,
  members = [],
  onApproval,
  onCancellation,
  onReceipt,
}) {
  if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isFinite(now))
    throw Error('Use a valid venue revision and time.');
  const prior = new Map((previous.bookings || []).map((b) => [b.id, b]));
  const priorRooms = new Map((previous.rooms || []).map(r => [r.id, r]));
  const units = new Map((data.rooms || []).map((r) => [r.id, r]));
  const resolve = noticeDirectory(contacts),
    jobs = [];
  for (const b of data.bookings || []) {
    if (b.kind !== 'Booking') continue;
    const old = prior.get(b.id),
      event = eventFor(b, old);
    const room = b.roomLabel ? noticeRoom(data,b) : units.get(b.room);
    const reviewers = new Set(approvalOwners(b, room, members));
    if (!event) {
      // An owner change leaves the booking itself untouched. Only alert
      // newly responsible reviewers, never repeat the requester's notice.
      const priorRoom = priorRooms.get(b.room);
      if (!priorRoom) continue;
      for (const owner of priorRoom.owners || []) reviewers.delete(owner);
      if (!reviewers.size) continue;
    }
    const until = Date.parse(b.date + 'T' + b.to + ':00+08:00');
    const missing = (reason, id) =>
      onBlocked?.({ templateKey: 'venue_booking', date: b.date, id, bookingId: b.id, reason });
    if (!room || !Number.isFinite(until) || until <= now) {
      missing('Expired booking or unavailable venue.', b.owner);
      continue;
    }
    const cancelled = (old?.status === 'Confirmed' || (old?.status === 'Pending' && b.roomLabel && cancellationReason(b))) && old.kind === 'Booking' &&
      old.owner === b.owner && b.status === 'Cancelled';
    const withdrawn = old?.status==='Pending' && old.kind==='Booking' &&
      old.owner===b.owner && b.status==='Cancelled' && !b.timetableConflict;
    const reason = cancelled ? cancellationReason(b) : '';
    if (reason && !onReceipt) onCancellation?.(b, email(b.owner), until);
    const recipients = new Set(event ? [email(b.owner)] : []);
    for (const address of reviewers) {
      recipients.add(address);
      onApproval?.(b, address, until);
    }
    // An approval decision is not an immediate booking. Reassigning a
    // room must not replay every confirmed reservation to its new owner.
    const moved = old && old.room !== b.room;
    const notified = new Set(event === 'booked' || event === 'amended' || moved ? notifiedOwners(b, room, members) : []);
    for (const address of notified) recipients.add(address);
    for (const address of recipients) {
      // Resolve mail independently. A missing phone or unavailable Meta
      // template must not suppress the matching booking receipt.
      if (cancelled || withdrawn || b.status === 'Confirmed')
        onReceipt?.(b,address,until,withdrawn ? 'withdrawal' : notified.has(address) ? 'owner' : 'holder');
      const recipient = resolve(address, true);
      if (!recipient) {
        missing('Missing, inactive or ambiguous contact or mobile.', address);
        continue;
      }
      const templateKey = reviewers.has(address) ? 'venue_approval'
        : notified.has(address) ? 'venue_owner' : reason ? 'venue_cancellation' : 'venue_booking';
      const fields = templateKey === 'venue_cancellation' ? cancellationFields(b,room)
        : templateKey !== 'venue_booking' ? approvalFields(b, room, lseTeacher(contacts,b.owner)?.name) : {
        recipient_name: recipient.name,
        event,
        venue: room.unit || room.name,
        date: b.date + ' · ' + b.from + ' to ' + b.to,
        status: b.status,
        manage_url: 'https://gsis.gsps.edu.sg/v2/venues/?booking=' + encodeURIComponent(b.id),
      };
      jobs.push({
        key: ['venues', b.id, revision, event || 'assigned', recipient.id].map((x) => encodeURIComponent(x)).join(':'),
        templateKey,
        ...(templateKey !== 'venue_booking' && {ruleKey:'venue_booking'}),
        date: b.date,
        recipient,
        fields,
        bookingId: b.id,
        dueAt: now,
        expiresAt: until,
        urgent: false,
      });
    }
  }
  return jobs;
}
