// V1 six-field notice plan. Approval of a matching Meta template and
// checking the latest booking are the dispatcher's responsibility.
import { noticeDirectory } from './wa-roster.mjs';
const email = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const changed = (b, old) =>
  ['room', 'date', 'from', 'to', 'purpose', 'size', 'series', 'owner'].some((k) => b[k] !== old[k]);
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

export function venueNotices({
  previous = {},
  data,
  contacts,
  now = Date.now(),
  revision,
  onBlocked,
  members = [],
  onApproval,
}) {
  if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isFinite(now))
    throw Error('Use a valid venue revision and time.');
  const prior = new Map((previous.bookings || []).map((b) => [b.id, b]));
  const units = new Map((data.rooms || []).map((r) => [r.id, r]));
  const resolve = noticeDirectory(contacts),
    jobs = [];
  for (const b of data.bookings || []) {
    if (b.kind !== 'Booking') continue;
    const old = prior.get(b.id),
      event = eventFor(b, old);
    if (!event) continue;
    const until = Date.parse(b.date + 'T' + b.to + ':00+08:00');
    const room = units.get(b.room);
    const missing = (reason, id) =>
      onBlocked?.({ templateKey: 'venue_booking', date: b.date, id, bookingId: b.id, reason });
    if (!room || !Number.isFinite(until) || until <= now) {
      missing('Expired booking or unavailable venue.', b.owner);
      continue;
    }
    const recipients = new Set([email(b.owner)]);
    const reviewers = new Set(approvalOwners(b, room, members));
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
      const fields = {
        recipient_name: recipient.name,
        event: reviewers.has(address) ? 'submitted for your approval' : event,
        venue: room.unit || room.name,
        date: b.date,
        status: b.status,
        manage_url: 'https://gsis.gsps.edu.sg/v2/venues/?booking=' + encodeURIComponent(b.id),
      };
      jobs.push({
        key: ['venues', b.id, revision, event, recipient.id].map((x) => encodeURIComponent(x)).join(':'),
        templateKey: 'venue_booking',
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
