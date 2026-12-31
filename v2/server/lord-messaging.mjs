// Pure eligibility and template planning. The sender owns claims, retries and
// live provider checks. Never use elapsed time to turn an open loan into a return.
import { noticeDirectory } from './wa-roster.mjs';
import { snapshotTemplates } from './wa-catalog.mjs';

const minute = 60000;
const day = 1440 * minute;
const flow = new Map([
  ['bookingSuccess', 'view'],
  ['collectReminder', 'collect'],
  ['returnReminder', 'return'],
  ['collectionFollowup', 'collection-response'],
  ['returnFollowup', 'return-response'],
]);
const email = (value) => String(value ?? '').trim().toLowerCase();
const school = (value) => /^[a-z0-9][a-z0-9._+-]*@gsps\.edu\.sg$/.test(value);
const label = (value, length = 160) =>
  String(value ?? '').replace(/[\s\u0000-\u001f]+/gu, ' ').trim().slice(0, length) || 'Not recorded';
const local = (ms) => new Date(ms + 8 * 60 * minute).toISOString().slice(0, 16).replace('T', ' ');

export function lordButtonSuffix(id, kind) {
  if (!id || !flow.has(kind)) throw Error('Check the LORD booking action.');
  return '?v2=1&bookingId=' + encodeURIComponent(id) + '&flow=' + flow.get(kind);
}

// Compare a freshly compiled provider row against the reviewed LORD contract.
// The snapshot is a schema reference only. It cannot authorise a provider send.
export function lordTemplateReady(template, kind) {
  if (!template || template.status !== 'APPROVED' || template.unsupported ||
      (!flow.has(kind) && !['overdue','forceClose'].includes(kind))) return false;
  const expected = snapshotTemplates.find((t) => t.key === 'lord_' + kind);
  return !!expected && template.key === expected.key && template.name === expected.name &&
    template.language === expected.language && template.category === expected.category &&
    JSON.stringify(template.components) === JSON.stringify(expected.components) &&
    JSON.stringify(template.bindings) === JSON.stringify(expected.bindings);
}

export function lordMessages({
  booking: b, contacts = [], admins = [], now = Date.now(),
  relief, schoolAgreement = false, teacherEnabled = false, followupsApproved = false,
}) {
  if (!b?.id || !b.notifyV2 || !['Booked', 'Collected'].includes(b.status)) return [];
  const created = Date.parse(b.updatedAt || b.createdAt);
  const start = Date.parse(b.date + 'T' + b.from + ':00+08:00');
  const end = Date.parse(b.date + 'T' + b.to + ':00+08:00');
  if (!(Number.isFinite(now) && start < end) || created > now) return [];
  // A new same-day relief collection proves its own time, including on
  // imported bookings without a creation date. Never infer older notices.
  const dated = Number.isFinite(created);
  const collected = b.status === 'Collected';
  const collectedAt = Date.parse(b.collectedAt);
  const out = (b.items || []).reduce((sum, item) => sum + item.out - item.returned, 0);
  const extras=Object.values(b.accessories || {}).reduce((sum,item)=>sum+item.out-item.returned,0);
  if (collected && !(now >= collectedAt && (out > 0 || extras > 0))) return [];

  const whatsapp = dated && b.notifyV2.whatsapp === true && schoolAgreement === true;
  const overdue = collected && now > end + 30 * minute;
  const telegram = dated && overdue && b.notifyV2.telegram === true;
  const duty = collected && collectorDay() && schoolAgreement === true && teacherEnabled === true &&
    email(b.collectedBy) === 'ad hoc' && /^[89]\d{7}$/.test(relief?.mobile);
  function collectorDay() {
    return b.notifyV2.reliefDay === b.date && local(collectedAt).slice(0, 10) === b.date &&
      local(now).slice(0, 10) === b.date;
  }
  if (!whatsapp && !telegram && !duty) return [];
  const owner = email(b.owner);
  const collector = email(b.collectedBy);
  const resolve = noticeDirectory(contacts);
  const mobile = (address) => school(address) ? resolve(address, true) : null;
  const jobs = [];
  const prefix = 'lord:' + b.id + ':';
  const cart = label(b.name), class_group = label(b.className), subject = label(b.subject);
  function add(kind, person, fields, expiresAt) {
    jobs.push({
      key: prefix + 'whatsapp:' + kind + ':' + person.id,
      channel: 'whatsapp', kind, templateKey: 'lord_' + kind, fields,
      recipient: person.email, to: person.mobile, expiresAt,
    });
  }

  // Teacher buttons require a verified V2 redirect. Followups also require
  // approved wording and a working response flow.
  if ((whatsapp || duty) && teacherEnabled === true) {
    function teacher(kind, address, expiresAt) {
      const adhoc = kind === 'returnReminder' && duty;
      if (!adhoc && !whatsapp) return;
      const person = adhoc ? {id:'adhoc',email:'ad hoc',name:label(relief.name),mobile:'65'+relief.mobile} : mobile(address);
      if (!person || now >= expiresAt) return;
      const common = { cart, devices_count: b.requested, class_group };
      const fields = kind === 'bookingSuccess'
        ? { booked_by: person.name, ...common, date: b.date, start_time: b.from, end_time: b.to }
        : { recipient_name: person.name, ...common, subject,
            ...(kind === 'collectReminder' && { start_time: b.from }) };
      fields.booking_suffix = adhoc ? '?v2=1&bookingId='+encodeURIComponent(b.id)+'&flow=adhoc-return' : lordButtonSuffix(b.id, kind);
      add(kind, person, fields, expiresAt);
    }
    teacher('bookingSuccess', owner, Math.min(created + day, end));
    if (!collected) {
      if (now >= start - 5 * minute) teacher('collectReminder', owner, start);
      if (followupsApproved === true && now >= start + 30 * minute)
        teacher('collectionFollowup', owner, end);
    } else {
      if (now >= end - 5 * minute) teacher('returnReminder', collector, end);
      if (followupsApproved === true && now >= end + 30 * minute)
        teacher('returnFollowup', owner, end + day);
    }
  }
  if (!overdue) return jobs;

  // Administrators may need to identify a borrower even without a usable phone.
  // Never guess between multiple active identities.
  function name(address) {
    const matches = contacts.filter((c) => school(address) && email(c.email) === address &&
      c.status !== 'Inactive' && ![false, 'N'].includes(c.active));
    return matches.length === 1 ? label(matches[0].name) : 'Not recorded';
  }
  const booked_by = name(owner), collected_by = name(collector);
  const booking_time = b.from + ' to ' + b.to;
  const collected_at = local(collectedAt);
  if (whatsapp) {
    const addresses = new Set(admins.map((member) =>
      typeof member === 'string' ? email(member) :
        member?.role === 'admin' && member.active !== false && member.active !== 'N' &&
          member.status !== 'Inactive' ? email(member.email) : '',
    ));
    const contact = mobile(owner);
    const contact_url = contact ? 'https://wa.me/' + contact.mobile : 'Mobile unavailable. Check OVERLORD.';
    for (const address of addresses) {
      const person = mobile(address);
      if (!person) continue;
      add('overdue', person, {
        cart, booked_by, collected_by, class_group, subject, booking_time, collected_at,
        devices_out: out, contact_url,
      }, now + day);
    }
  }
  if (telegram) {
    const contact = mobile(collector);
    const text = [
      'OVERLORD: Cart overdue beyond booking',
      'Cart: ' + cart, 'Booked by: ' + booked_by, 'Collected by: ' + collected_by,
      'Class or student group: ' + class_group, 'Subject: ' + subject,
      'Booking: ' + b.date + ' ' + booking_time, 'Actual collection: ' + collected_at,
      'Devices out: ' + out, 'Accessories out: '+extras, 'Overdue: ' + Math.floor((now - end) / minute) + ' minutes',
      'Booking ID: ' + b.id,
      contact ? 'Contact collector: https://wa.me/' + contact.mobile : 'Collector WhatsApp contact not found.',
    ].join('\n');
    jobs.push({ key: prefix + 'telegram:overdue', channel: 'telegram', kind: 'overdue', text });
  }
  return jobs;
}
