import { check, date, time, text } from './suite-calendar.mjs';
const count = (input, max = 200, min = 1) => {
  const n = Number(input);
  check(Number.isInteger(n) && n >= min && n <= max, 'Enter a whole number from ' + min + ' to ' + max + '.');
  return n;
};
const active = (b) => ['Booked', 'Collected'].includes(b.status);
const uid = () => crypto.randomUUID();
export function view(data, user, app) {
  const manager = user.role !== 'user' && app !== 'starlord';
  const bookings = (data.bookings || [])
    .filter((b) => manager || active(b) || (app === 'lord' && b.owner === user.email))
    .map((b) =>
      manager || (app === 'lord' && b.owner === user.email)
        ? b
        : { id: b.id, name: b.name, date: b.date, from: b.from, to: b.to, status: b.status },
    );
  return {
    bookings,
    items: app === 'starlord' ? [] : (data.items || []).filter((i) => manager || i.enabled),
    events: manager ? data.events || [] : [],
  };
}
export function apply(cmd, data, user, app) {
  const manager = user.role !== 'user';
  check(app === 'lord' || (manager && app === 'overlord'), 'Booking changes are unavailable.');
  const items = (data.items ??= []),
    bookings = (data.bookings ??= []),
    events = (data.events ??= []);
  const { action, id } = cmd;
  let detail;
  if (action === 'item') {
    check(manager && app === 'overlord', 'Inventory requires OVERLORD.');
    const original = items.find((i) => i.id === id);
    check(!id || original, 'Choose an existing item.');
    const value = {
      id: id || uid(),
      name: text(cmd.name, 70).trim(),
      cart: text(cmd.cart ?? '', 70, true).trim(),
      capacity: count(cmd.capacity),
      location: text(cmd.location ?? '', 100, true),
      enabled: cmd.enabled === true,
      buffer: count(cmd.buffer, 120, 0),
    };
    const lower = (s) => s.trim().toLowerCase();
    check(!items.some((i) => i.id !== id && lower(i.name) === lower(value.name)), 'Use a unique asset name.');
    check(
      !bookings.some(
        (b) => active(b) && (b.items.some((i) => i.id === id) || (value.cart && value.cart === b.name)),
      ),
      'Resolve open reservations before changing this cart.',
    );
    if (original) Object.assign(original, value);
    else items.push(value);
    detail = value.name;
  } else if (action === 'book') {
    check(app === 'lord', 'Make bookings in LORD.');
    const first = items.find((i) => i.enabled && i.id === cmd.item);
    check(first, 'Choose available equipment.');
    const group = first.cart ? items.filter((i) => i.enabled && i.cart === first.cart) : [first];
    check(group.length <= 20, 'Maximum 20 physical assets per cart.');
    const from = time(cmd.from),
      to = time(cmd.to),
      day = date(cmd.date);
    check(from < to, 'End must follow start.');
    const total = group.reduce((a, i) => a + i.capacity, 0);
    const requested = count(cmd.requested, Math.min(total, 200));
    for (const b of bookings.filter((b) => active(b) && b.date === day)) {
      check(
        !group.some(
          (i) =>
            b.items.some((t) => t.id === i.id) &&
            from < time(b.to) + i.buffer &&
            to + i.buffer > time(b.from),
        ),
        'Equipment is reserved during that time or buffer.',
      );
    }
    const owner = manager && cmd.owner ? text(cmd.owner, 100).trim().toLowerCase() : user.email;
    check(/^[a-z0-9_.+-]+@gsps\.edu\.sg$/.test(owner), 'Use a school email.');
    const b = {
      id: uid(),
      owner,
      date: day,
      from: cmd.from,
      to: cmd.to,
      requested,
      name: first.cart || first.name,
      className: text(cmd.className ?? '', 100, true).trim(),
      subject: text(cmd.subject ?? '', 100, true).trim(),
      notes: text(cmd.notes || '', 300, true),
      createdAt: new Date().toISOString(),
      status: 'Booked',
      items: group.map(({ name, id, capacity }) => ({ name, id, capacity, out: 0, returned: 0 })),
    };
    bookings.push(b);
    detail = b.name + ' · ' + b.date + ' ' + b.from + ' · ' + b.id;
  } else {
    const b = bookings.find((r) => r.id === id);
    check(b && active(b) && (manager || b.owner === user.email), 'Choose an open booking.');
    detail = b.name + ' · ' + b.id;
    if (action === 'cancel') {
      check(b.status === 'Booked', 'Return collected assets first.');
      b.status = 'Cancelled';
      b.cancelledAt = new Date().toISOString();
    } else if (action === 'collect') {
      check(b.status === 'Booked', 'Already collected.');
      let total = 0;
      for (const i of b.items) {
        check(
          !bookings.some(
            (r) => r.status === 'Collected' && r.items.some((j) => j.id === i.id && j.returned < j.out),
          ),
          'Outstanding return for ' + i.name,
        );
        i.out = count(cmd[i.id], i.capacity, 0);
        total += i.out;
        detail += ' · ' + i.name + ' × ' + i.out;
      }
      check(total, 'Record a quantity collected.');
      b.status = 'Collected';
      b.collectedAt = new Date().toISOString();
      b.collectedBy = user.email;
    } else if (action === 'return') {
      check(b.status === 'Collected', 'Collect equipment first.');
      let total = 0;
      for (const i of b.items) {
        const qty = count(cmd[i.id], i.out - i.returned, 0);
        i.returned += qty;
        total += qty;
        detail += ' · ' + i.name + ' × ' + qty;
      }
      check(total, 'Record a return quantity.');
      if (b.items.every((i) => i.out === i.returned)) {
        b.status = 'Returned';
        b.returnedAt = new Date().toISOString();
      }
    } else throw Error('Unknown operation.');
  }
  events.push({ id: uid(), action, at: new Date().toISOString(), actor: user.email, detail });
  return data;
}
