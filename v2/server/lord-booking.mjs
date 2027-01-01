import { periodMinutes, firstMinute, periodCount, clock, equipmentBufferPeriods } from '../public/lord-schedule.js';
import { check, date, text, time } from './suite-calendar.mjs';
import { uuid } from './classes.mjs';

function prepare(cmd, candidates, items, user, original, strict, now) {
  check(cmd && typeof cmd === 'object' && !Array.isArray(cmd), 'Check each booking.');
  const first = items.find(i => i.enabled && i.id === cmd.item);
  check(first, 'Choose available equipment.');
  const group = first.cart ? items.filter(i => i.enabled && i.cart === first.cart) : [first];
  check(group.length <= 20, 'Maximum 20 physical assets per cart.');
  const day = date(cmd.date);
  // Accept aligned clock fields from older clients. Store derived clock values
  // for receipts, custody, imported bookings and notification deadlines.
  const explicit = cmd.startPeriod !== undefined || cmd.endPeriod !== undefined;
  const startPeriod = explicit ? cmd.startPeriod : (time(cmd.from) - firstMinute) / periodMinutes;
  const endPeriod = explicit ? cmd.endPeriod : (time(cmd.to) - firstMinute) / periodMinutes - 1;
  check(Number.isInteger(startPeriod) && Number.isInteger(endPeriod) &&
    startPeriod >= 0 && endPeriod < periodCount && endPeriod >= startPeriod &&
    (cmd.from === undefined || cmd.from === clock(startPeriod)) &&
    (cmd.to === undefined || cmd.to === clock(endPeriod + 1)), 'Check the selected periods.');
  const from = clock(startPeriod), to = clock(endPeriod + 1);
  const max = Math.min(200, group.reduce((sum, i) => sum + i.capacity, 0));
  const requested = Number(cmd.requested);
  check(['number', 'string'].includes(typeof cmd.requested) && Number.isInteger(requested) &&
    requested >= 1 && requested <= max, 'Enter a whole number from 1 to ' + max + '.');

  let bufferOverrideUsed = false;
  const ids = new Set(group.map(i => i.id));
  const buffer = Math.max(...group.map(equipmentBufferPeriods));
  for (const b of candidates) {
    if (b.id === original?.id || day !== b.date || !['Booked', 'Collected'].includes(b.status) ||
        !b.items.some(item => ids.has(item.id))) continue;
    const start = (time(b.from) - firstMinute) / periodMinutes;
    const end = (time(b.to) - firstMinute) / periodMinutes;
    check(startPeriod >= end || endPeriod + 1 <= start, 'Equipment is reserved during that time. Overlap cannot be overridden.');
    if (startPeriod < end + buffer && endPeriod + 1 + buffer > start) bufferOverrideUsed = true;
  }
  if (bufferOverrideUsed) {
    check(user.role === 'admin', 'Equipment is reserved during the turnaround buffer.');
    check(typeof cmd.overrideReason === 'string' && cmd.overrideReason.trim(), 'Enter a buffer override reason.');
  }
  const overrideReason = bufferOverrideUsed ? text(cmd.overrideReason, 300).trim() : '';
  const owner = ['admin', 'power'].includes(user.role) && cmd.owner
    ? text(cmd.owner, 100).trim().toLowerCase() : original?.owner || user.email;
  check(/^[a-z0-9_.+-]+@gsps\.edu\.sg$/.test(owner), 'Use a school email.');
  for (const flag of ['headphones', 'styluses'])
    check(cmd[flag] === undefined || typeof cmd[flag] === 'boolean', 'Check the accessory choices.');
  const className = text(cmd.className ?? '', 100, true).trim();
  const subject = text(cmd.subject ?? '', 100, true).trim();
  check(!strict || (className && subject), 'Enter a class or activity and subject.');
  const deviceType = group.find(i => i.deviceType)?.deviceType || 'Unspecified';
  const b = {
    id: original?.id || crypto.randomUUID(), owner, date: day, from, to,
    startPeriod, endPeriod, requested, name: first.cart || first.name, className, subject, deviceType,
    headphones: cmd.headphones === true, styluses: cmd.styluses === true,
    notes: text(cmd.notes ?? '', 300, true), status: 'Booked',
    backTimed: Date.parse(day + 'T' + from + ':00+08:00') < Date.parse(now),
    bufferOverrideUsed, overrideReason, createdAt: original?.createdAt || now,
    createdBy: original ? original.createdBy : user.email,
    items: group.map(({ name, id, capacity }) => ({ name, id, capacity, out: 0, returned: 0 })),
  };
  if (original) {
    b.editedAt = b.updatedAt = now;
    if (original.declarations?.length) {
      check(owner === original.owner,
        'This booking has a declaration. To change the borrower, cancel it and make a new booking.');
      b.declarations = original.declarations;
    }
    b.updatedBy = user.email;
    if (original.sourceBookingId) b.sourceBookingId = original.sourceBookingId;

    if (original.notice && owner === original.owner) b.notice = { ...original.notice };
  }
  return b;
}

export function applyBooking(cmd, data, user, app) {
  const editing = cmd.action === 'editBooking';
  check(app === 'lord' || (editing && app === 'overlord'), 'Make bookings in LORD.');
  const batch = Object.hasOwn(cmd, 'bookings');
  const rows = batch ? cmd.bookings : [cmd];
  check(Array.isArray(rows) && rows.length >= 1 && rows.length <= 12 &&
    !(batch && editing), 'Submit between 1 and 12 bookings together.');
  const strict = editing || batch || cmd.requestId !== undefined;
  if (strict) check(uuid(cmd.requestId), 'A booking request ID is required.');
  const original = editing && data.bookings.find(b => b.id === cmd.id);
  if (editing) {
    check(user.role === 'admin', 'Only administrators can edit bookings.');
    check(original?.status === 'Booked', 'Only an uncollected booking can be edited.');
    check(!original.issue, 'Resolve the open issue before editing.');
    check(!original.notifyV2?.uat, 'Isolated test bookings cannot be edited.');
  }
  const now = new Date().toISOString();
  const staged = [];
  for (const row of rows) {
    const b = prepare(row, data.bookings.concat(staged), data.items, user, original, strict, now);
    staged.push(b);
  }
  // Only change the shared draft once the entire set has passed validation.
  if (editing) data.bookings[data.bookings.indexOf(original)] = staged[0];
  else data.bookings.push(...staged);
  const detail = staged.map(b => [b.name, b.date + ' ' + b.from + ' to ' + b.to, b.id,
    b.backTimed && 'Back timed', b.bufferOverrideUsed && 'Buffer override: ' + b.overrideReason]
    .filter(Boolean).join(' · ')).join('\n');
  data.events.push({
    id: crypto.randomUUID(), action: cmd.action, at: now, actor: user.email, detail,
    bookingIds: staged.map(b => b.id), ...(strict && { requestId: cmd.requestId }),
    ...(editing && { before: auditFields(original), after: auditFields(staged[0]) }),
  });
  return data;
}

// Do not retain notification payloads or private proof data in the audit.
function auditFields(row) {
  const { owner, name, date, from, to, requested, className, subject, headphones, styluses,
    notes, overrideReason, deviceType } = row;
  return { owner, name, date, from, to, requested, className, subject, headphones, styluses,
    notes, overrideReason, deviceType, ...(row.notice && { receipt: { email: row.notice.email, whatsapp: row.notice.whatsapp } }) };
}
