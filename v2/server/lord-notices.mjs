// Plan only. The caller owns durable per-channel receipts and provider checks.
import { noticeDirectory } from './wa-roster.mjs';

const address = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const line = (value) =>
  String(value ?? '')
    .replace(/[\s\u0000-\u001f]+/gu, ' ')
    .trim();
const gsps = /^[a-z0-9][a-z0-9._+-]*@gsps\.edu\.sg$/;
const ces = /^[a-z0-9][a-z0-9._+-]*@schools\.gov\.sg$/;
const suffix = (id) => '?bookingId=' + encodeURIComponent(id) + '&flow=view';

function recipient(email, contacts, actor) {
  // Never infer a borrower from a name or send private details to an unlinked
  // address typed by a booking administrator. A signed-in user can receive
  // their own receipt before their Contacts record is linked.
  const matches = contacts.filter((c) => address(c.email) === email);
  const person = matches.length === 1 ? matches[0] : null;
  const mail = new Map();
  if (gsps.test(email) && (person || email === actor)) mail.set('gsps', email);
  const secondary = address(person?.ces);
  if (ces.test(secondary) && contacts.filter((c) => address(c.ces) === secondary).length === 1)
    mail.set('ces', secondary);
  return { person, mail };
}

function receipt(b, borrower, creator) {
  const ref = 'Loan ' + b.id.slice(0, 8).toUpperCase();
  const cart = line(b.name);
  const day = line(b.date);
  const backTimed = Date.parse(b.updatedAt || b.createdAt) > Date.parse(day + 'T' + b.from + ':00+08:00');
  const types = [...new Set((b.items ?? []).map((item) => line(item.name)).filter(Boolean))];
  return {
    subject: 'LORD booking confirmed: ' + cart + ' on ' + day,
    text: [
      borrower ? 'Dear ' + borrower + ',' : 'Hello,',
      '',
      creator
        ? 'Your device booking was recorded on your behalf by ' + creator + '.'
        : 'Your device booking has been recorded.',
      ...(backTimed ? ['This was recorded as a back-timed booking.'] : []),
      '',
      ref,
      'Booking ID: ' + b.id,
      'Resource: ' + cart,
      'Device type: ' + (types.join(', ') || 'Not recorded'),
      'Requested quantity: ' + b.requested,
      ...(b.headphones || b.styluses ? ['Accessories: ' + [b.headphones && 'Headphones', b.styluses && 'Styluses'].filter(Boolean).join(', ')] : []),
      'Date: ' + day,
      'Time: ' + b.from + ' to ' + b.to + ' (Singapore)',
      'Class or activity: ' + (line(b.className) || 'Not recorded'),
      'Subject: ' + (line(b.subject) || 'Not recorded'),
      'Other remarks: ' + (line(b.notes) || 'Nil'),
      '',
      'Sign in to LORD and open Manage Bookings to view your booking.',
      'https://gsis.gsps.edu.sg/v2/lord/' + suffix(b.id),
      'To change a booking before collection, cancel it and make a new booking.',
      '',
      'LORD',
      'Loan Out & Return of Devices',
      'Gongshang Primary School',
    ].join('\n'),
  };
}

export function lordNotices({
  booking: b,
  actor,
  contacts = [],
  whatsappEnabled = false,
  schoolAgreement = false,
  now = Date.now(),
}) {
  if (!['Booked', 'Collected'].includes(b.status)) return [];
  const owner = address(b.owner),
    creator = address(actor);
  const active = contacts.filter((c) => c.status !== 'Inactive' && ![false, 'N'].includes(c.active));
  const borrower = recipient(owner, active, creator);
  const proxy = creator && creator !== owner ? recipient(creator, active, creator) : null;
  const jobs = [],
    seen = new Set();
  const prefix = 'lord:' + b.id + ':';
  function addMail(role, recipient, content) {
    const key = prefix + role + ':email';
    if (!recipient.mail.size) jobs.push({ key, channel: 'email', skipped: 'No verified email address' });
    for (const [domain, to] of recipient.mail) {
      if (seen.has(to)) continue;
      seen.add(to);
      jobs.push({ key: key + ':' + domain, channel: 'email', to, ...content });
    }
  }
  addMail(
    'borrower',
    borrower,
    receipt(b, line(borrower.person?.name), proxy && (line(proxy.person?.name) || 'a booking administrator')),
  );
  if (proxy)
    addMail('creator', proxy, {
      subject: 'LORD booking recorded',
      text:
        'You recorded a booking on behalf of another staff member.\nLoan ' +
        b.id.slice(0, 8).toUpperCase() +
        '\nSign in to LORD to check Bookings.\nhttps://gsis.gsps.edu.sg/v2/lord/',
    });

  const wa = { key: prefix + 'borrower:whatsapp', channel: 'whatsapp' };
  const person = borrower.person;
  const mobile = noticeDirectory(active)(owner, true);
  const expiresAt = Math.min(
    Date.parse(b.updatedAt || b.createdAt) + 86400000,
    Date.parse(b.date + 'T' + b.to + ':00+08:00'),
  );
  let skipped;
  if (!person) skipped = 'No unique active contact';
  else if (!line(person.mobile)) skipped = 'No mobile number';
  else if (!mobile) skipped = 'Invalid or shared mobile number';
  else if (whatsappEnabled !== true) skipped = 'WhatsApp disabled';
  else if (schoolAgreement !== true) skipped = 'No confirmed school agreement';
  else if (!(now < expiresAt)) skipped = 'Booking confirmation expired';
  if (skipped) jobs.push({ ...wa, skipped });
  else
    jobs.push({
      ...wa,
      to: mobile.mobile,
      templateKey: 'lord_bookingSuccess',
      templateName: 'lord_booking_success_v18',
      expiresAt,
      fields: {
        booked_by: mobile.name,
        cart: line(b.name),
        devices_count: b.requested,
        date: b.date,
        start_time: b.from,
        end_time: b.to,
        class_group: line(b.className) || 'Not recorded',
        booking_suffix: suffix(b.id),
      },
    });
  return jobs;
}
