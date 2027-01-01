// V1 six-field notice plan. Approval of a matching Meta template and
// checking the latest booking are the dispatcher's responsibility.
import { period, periodCount } from '../public/lord-schedule.js';
import { lseTeacher, noticeDirectory } from './wa-roster.mjs';
const email = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const changed = (b, old) =>
  ['room', 'date', 'from', 'to', 'purpose', 'size', 'series', 'owner'].some((k) => b[k] !== old[k]);
// Only these two server supplied values may become message text.
export function cancellationReason(b) {
  if (b.kind !== 'Booking' || b.status !== 'Cancelled') return '';
  if (b.timetableConflict === 'baseline') return 'the baseline timetable requires the room';
  if (b.timetableConflict === 'suspended') return 'the suspended timetable requires the room';
  return '';
}
// Only a server-recorded timetable cancellation may use the immutable
// historical label. Approvals always require a current room and assignment.
export function noticeRoom(data, booking) {
  if (!booking) return;
  const room = data.rooms.find(r => r.id === booking.room);
  if (!booking.roomLabel) return room;
  if (!room && cancellationReason(booking)) return {unit:booking.roomLabel};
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
export function approvalOwners(booking, room, members) {
  if (booking.kind !== 'Booking' || booking.status !== 'Pending' || !room?.special) return [];
  return members.filter(m => m.role === 'power' && room.owners?.includes(m.email)).map(m => m.email);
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
    const room = units.get(b.room);
    const reviewers = new Set(approvalOwners(b, room, members));
    if (!event) {
      // An owner change leaves the booking itself untouched. Only alert
      // newly responsible reviewers, never repeat the requester's notice.
      const priorRoom = priorRooms.get(b.room);
      if (!priorRoom) continue;
      if (priorRoom.special) for (const owner of priorRoom.owners || []) reviewers.delete(owner);
      if (!reviewers.size) continue;
    }
    const until = Date.parse(b.date + 'T' + b.to + ':00+08:00');
    const missing = (reason, id) =>
      onBlocked?.({ templateKey: 'venue_booking', date: b.date, id, bookingId: b.id, reason });
    if (!room || !Number.isFinite(until) || until <= now) {
      missing('Expired booking or unavailable venue.', b.owner);
      continue;
    }
    const reason = old?.status === 'Confirmed' && old.kind === 'Booking' && old.owner === b.owner
      ? cancellationReason(b) : '';
    if (reason) onCancellation?.(b, email(b.owner), until);
    const recipients = new Set(event ? [email(b.owner)] : []);
    for (const address of reviewers) {
      recipients.add(address);
      onApproval?.(b, address, until);
    }
    for (const address of recipients) {
      const recipient = resolve(address, true);
      if (!recipient) {
        missing('Missing, inactive or ambiguous contact or mobile.', address);
        continue;
      }
      const approval = reviewers.has(address);
      const fields = approval ? approvalFields(b, room, lseTeacher(contacts,b.owner)?.name) : {
        recipient_name: recipient.name,
        event: reason ? 'cancelled because ' + reason : event,
        venue: room.unit || room.name,
        date: b.date,
        status: b.status,
        manage_url: 'https://gsis.gsps.edu.sg/v2/venues/?booking=' + encodeURIComponent(b.id),
      };
      jobs.push({
        key: ['venues', b.id, revision, event || 'assigned', recipient.id].map((x) => encodeURIComponent(x)).join(':'),
        templateKey: approval ? 'venue_approval' : 'venue_booking',
        ...(approval && {ruleKey:'venue_booking'}),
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
