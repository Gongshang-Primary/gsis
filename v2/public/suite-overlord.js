import { bookingEmail, proofLabel } from './suite-lord-proof.js';
import { button, el } from './ui.js';
import { today, dateControl } from './suite-calendar-ui.js';
import { loanReference } from './suite-lord.js';
import { reign } from './suite-reign.js';

const utc = (day, time = '00:00') => Date.parse(day + 'T' + time + ':00+08:00');
const dayOf = (at) => (at ? new Date(new Date(at).getTime() + 28800000).toISOString().slice(0, 10) : '');
const stamp = (at) =>
  new Date(at).toLocaleString('en-SG', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Singapore',
  });
const due = (b) => utc(b.date, b.to);
const overdue = (b, now) => b.status === 'Collected' && now > due(b) + 1800000;
const balance = (b) => b.items.reduce((n, item) => n + item.out - item.returned, 0);

// Older bookings only have timestamps in the transaction log.
function withTimes({ bookings = [], events = [] }) {
  const times = new Map();
  for (const event of events) {
    if (!['collect', 'return'].includes(event.action)) continue;
    const id = event.detail.split(' · ').find((part) => /^[a-f0-9-]{36}$/i.test(part));
    if (!id) continue;
    if (!times.has(id)) times.set(id, {});
    times.get(id)[event.action] = event.at;
  }
  return bookings.map((b) => ({
    ...b,
    collectedAt: b.collectedAt || times.get(b.id)?.collect,
    returnedAt: b.status === 'Returned' ? b.returnedAt || times.get(b.id)?.return : null,
  }));
}

function panel(title, help, cls) {
  const node = el('section', null, 'op-panel ' + cls),
    head = el('div', null, 'panel-heading'),
    caption = el('div');
  caption.append(el('h2', title), el('p', help));
  head.append(caption);
  const body = el('div', null, 'panel-body');
  node.append(head, body);
  return { node, head, body };
}

function metrics(rows, now) {
  const out = rows.filter((b) => b.status === 'Collected'),
    current = today();
  const values = [
    ['Open loans', out.length],
    ['Overdue >30 mins', out.filter((b) => overdue(b, now)).length],
    [
      'Trolleys out',
      new Set(out.flatMap((b) => b.items.filter((i) => i.out > i.returned).map((i) => i.id))).size,
    ],
    ['Devices out', out.reduce((n, b) => n + balance(b), 0)],
    ['Returned today', rows.filter((b) => dayOf(b.returnedAt) === current).length],
    ['Bookings today', rows.filter((b) => b.date === current && b.status !== 'Cancelled').length],
  ];
  const grid = el('section', null, 'metric-grid');
  for (const [label, n] of values) {
    const box = el('article', null, 'metric-card' + (label.startsWith('Overdue') ? ' warning' : ''));
    box.append(el('span', label), el('strong', n));
    grid.append(box);
  }
  return grid;
}

function selected(body, b, controls) {
  const list = el('dl');
  const values = [
    ['Reference', loanReference(b)],
    ['Cart', b.name],
    ['Class / TG', b.className],
    ['Subject', b.subject],
    ['Borrower', b.owner],
    ['Booking', b.date + ' · ' + b.from + ' to ' + b.to],
    ['Status', b.status],
    ['Photos', proofLabel(b.proofStatus)],
    ['Booking email', b.notice && bookingEmail(b.notice)],
    ['Requested', b.requested],
    ['Collected', b.collectedAt && stamp(b.collectedAt)],
    ['Returned', b.returnedAt && stamp(b.returnedAt)],
    ['Outstanding', b.status === 'Collected' && balance(b)],
    ['Notes', b.notes],
  ];
  for (const [label, v] of values) if (v) list.append(el('dt', label), el('dd', v));
  body.replaceChildren(list, controls(b));
}
function timeline(view, day, items, rows, now, select, inventory) {
  const start = utc(day),
    finish = start + 86400000;
  const resources = new Map();
  function resource(name, location = '') {
    if (!resources.has(name)) resources.set(name, { name, location, book: [], actual: [] });
    return resources.get(name);
  }
  for (const i of items) if (i.enabled) resource(i.cart || i.name, i.location);
  let left = 7,
    right = 18;
  function span(b, type, begin, end, color) {
    if (!Number.isFinite(begin) || !Number.isFinite(end) || begin >= finish || end < start || end < begin)
      return;
    const a = Math.max(0, (begin - start) / 3600000),
      z = Math.min(24, (end - start) / 3600000);
    left = Math.min(left, Math.floor(a));
    right = Math.max(right, Math.ceil(z));
    resource(b.name)[type].push({ b, color, a, z });
  }
  for (const b of rows) {
    if (b.status === 'Cancelled') continue;
    if (b.date === day) span(b, 'book', utc(day, b.from), due(b), 'booking');
    if (b.collectedAt)
      span(
        b,
        'actual',
        Date.parse(b.collectedAt),
        b.returnedAt ? Date.parse(b.returnedAt) : now,
        b.status === 'Returned'
          ? 'returned'
          : overdue(b, now)
            ? 'overdue'
            : now > due(b)
              ? 'grace'
              : 'active',
      );
  }
  if (!resources.size) {
    view.append(el('p', 'No equipment is available.', 'empty'), button('Open inventory', inventory));
    return;
  }
  const table = el('div', null, 'timeline');
  const n = right - left;
  table.style.setProperty('--hours', n);
  const header = el('div', null, 'timeline-header');
  header.append(el('strong', 'Cart', 'corner'), el('span', 'Type', 'row-name'));
  for (let h = left; h < right; h++)
    header.append(el('strong', String(h).padStart(2, '0') + ':00', 'period-head'));
  table.append(header);
  for (const { name, location, book, actual } of resources.values()) {
    const block = el('div', null, 'resource-block');
    const label = el('div', null, 'resource-label');
    label.append(el('strong', name), el('span', location));
    block.append(label);
    for (const [type, entries] of [
      ['Booked', book],
      ['Actual', actual],
    ]) {
      const lane = el('div', null, 'op-lane');
      lane.style.gridColumn = '3 / -1';
      for (const { b, a, z, color } of entries) {
        const bar = button(b.owner, () => select(b), 'movement ' + color);
        bar.style.left = ((a - left) * 100) / n + '%';
        bar.style.width = ((z - a) * 100) / n + '%';
        const desc =
          type === 'Booked'
            ? b.from + ' to ' + b.to
            : stamp(b.collectedAt) + ' to ' + (b.returnedAt ? stamp(b.returnedAt) : 'now');
        bar.title = [loanReference(b), b.name, b.owner, type, desc].join(' · ');
        bar.setAttribute('aria-label', bar.title);
        lane.append(bar);
      }
      block.append(el('span', type, 'row-name'), lane);
    }
    table.append(block);
  }
  view.append(table);
}

export function dashboard(area, ctx, { day, controls, change, inventory }) {
  const rows = withTimes(ctx.data);
  function draw() {
    const now = Date.now();
    const workspace = el('section', null, 'workspace-grid');
    const schedule = panel(
      'Intended and actual cart movement',
      'Blue is booked. Orange is active. Amber is within the 30 minute grace period. Red is overdue. Green is returned.',
      'timeline-panel',
    );
    const field = el('label', 'Date ');
    field.append(dateControl('Date', day, change));
    schedule.head.append(field);
    const side = el('aside', null, 'side-column');
    const details = panel('Selected', 'Click a booking or movement bar.', 'detail-panel');
    details.body.append(el('p', 'Nothing selected.', 'empty-state'));
    const alerts = panel('Action required', 'Outstanding returns and overdue movements.', 'alert-panel');
    const select = (b) => {
      selected(details.body, b, controls);
      if (matchMedia('(max-width: 850px)').matches) details.node.scrollIntoView({ block: 'nearest' });
    };
    timeline(schedule.body, day, ctx.data.items || [], rows, now, select, inventory);
    const out = rows.filter((b) => b.status === 'Collected').sort((a, b) => due(a) - due(b));
    if (!out.length) alerts.body.append(el('p', 'No outstanding returns.', 'empty-state'));
    for (const b of out) {
      const late = overdue(b, now);
      const alert = button('', () => select(b), 'exception' + (late ? ' late' : ''));
      alert.append(
        el('strong', b.name + ' · ' + balance(b) + ' out'),
        el('span', b.owner),
        el('span', (late ? 'Overdue' : 'Due') + ' · ' + b.date + ' ' + b.to),
      );
      alerts.body.append(alert);
    }
    side.append(details.node, alerts.node);
    workspace.append(schedule.node, side);
    area.replaceChildren(metrics(rows, now), workspace);
  }
  draw();
}

export function records(area, ctx) {
  if (ctx.module === 'overlord' && ctx.user.role === 'admin') return reign(area, ctx, withTimes(ctx.data));
}
