import { periodRange, updateNowLine, watchClock, time, periodCount, firstMinute, periodMinutes } from './lord-schedule.js';
import { installTableScroll } from './table.js';
import { inspection, archiveCheck } from './suite-operations.js';
import { bookingEmail, proofLabel } from './suite-lord-proof.js';
import { button, el, modal } from './ui.js';
import { today, requiredDate } from './suite-calendar-ui.js';
import { cartDirectory, loanReference, outstandingItems, awaitingCheck, loanStatus, editableBooking } from './suite-lord.js';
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
const overdue = (b, now) => b.status === 'Collected' && now > due(b) + periodMinutes * 60000;
export function movementState(b, now) {
  if (awaitingCheck(b)) return 'check';
  if (b.status === 'Returned') return 'returned';
  if (overdue(b, now)) return 'overdue';
  return now > due(b) ? 'grace' : 'active';
}
const physicalReturn = b => awaitingCheck(b) ? null : b.verifiedAt || b.returnedAt;
const balance = (b) => (b.items || []).reduce((n, item) => n + item.out - item.returned, 0);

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
    outstanding = rows.filter(b=>b.status === 'Collected' || awaitingCheck(b)),
    current = today();
  const values = [
    ['Open loans', out.length],
    ['Overdue >30 mins', out.filter((b) => overdue(b, now)).length],
    [
      'Trolleys outstanding',
      new Set(outstanding.flatMap((b) => (b.items || []).filter((i) => i.out > i.returned).map((i) => i.id))).size,
    ],
    ['Devices outstanding', outstanding.reduce((n, b) => n + balance(b), 0)],
    ['Returned today', rows.filter((b) => dayOf(physicalReturn(b)) === current).length],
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
    ['Equipment', b.resource.name],
    ['Class / TG', b.className],
    ['Subject', b.subject],
    ['Borrower', b.owner],
    ['Booking', b.date + ' · ' + periodRange(b)],
    ['Late entry', b.backTimed && 'Yes'],
    ['Buffer override', b.overrideReason],
    ['Status', loanStatus(b)],
    ['Closed', (b.closure || awaitingCheck(b)) && b.returnedAt && stamp(b.returnedAt)],
    ['Verified', b.verifiedAt && stamp(b.verifiedAt)],
    ['Photos', proofLabel(b.proofStatus)],
    ['Booking email', b.notice && bookingEmail(b.notice)],
    ['Requested', b.requested],
    ['Collected', b.collectedAt && stamp(b.collectedAt)],
    ['Returned', !b.closure && !awaitingCheck(b) && b.returnedAt && stamp(b.returnedAt)],
    ['Outstanding', (b.status === 'Collected' || awaitingCheck(b)) && outstandingItems(b).join(', ')],
    ['Notes', b.notes],
  ];
  for (const [label, v] of values) if (v) list.append(el('dt', label), el('dd', v));
  body.replaceChildren(list, controls(b));
}
function photoViewer(ctx, b) {
  const photos = (ctx.data.jobs || []).filter(j => j.type === 'photo' && j.booking === b.id);
  const dialog = modal('Collection and return photos', true);
  dialog.add(el('p', [b.resource.name, b.date, loanReference(b)].join(' · ')));
  const ready = photos.filter(j => j.status === 'done' && /^[a-zA-Z0-9_-]{1,200}$/.test(j.fileId || ''));
  if (ready.length) {
    const frame = el('iframe', null, 'collection-photo');
    frame.title = 'Private Drive photo';
    frame.referrerPolicy = 'no-referrer';
    const link = el('a', 'Open full photo in Drive');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const label = el('p');
    label.setAttribute('aria-live', 'polite');
    let index = 0;
    function display(n) {
      index = (n + ready.length) % ready.length;
      const photo = ready[index];
      const base = 'https://drive.google.com/file/d/' + photo.fileId;
      frame.src = base + '/preview';
      link.href = base + '/view';
      label.textContent = (index + 1) + ' of ' + ready.length + ' · ' + photo.filename;
    }
    const controls = el('div', null, 'buttons');
    if (ready.length > 1) controls.append(
      button('Previous photo', () => display(index - 1)),
      button('Next photo', () => display(index + 1)),
    );
    controls.append(link);
    dialog.add(label, frame, controls, el('small', 'Use your authorised Drive account if the preview does not load.'));
    display(0);
  } else dialog.add(el('p', 'No stored photos available for this loan.'));
  for (const photo of photos) if (!ready.includes(photo))
    dialog.add(el('p', photo.filename + ' · ' + photo.status));
  dialog.show();
}

function timeline(view, day, items, rows, now, select, inventory, clearFilter) {
  const start = utc(day),
    finish = start + 86400000;
  const resources = new Map();
  function resource({id, name, location = ''}) {
    if (!resources.has(id)) resources.set(id, { name, location, book: [], actual: [] });
    return resources.get(id);
  }
  for (const item of items) resource(item);
  let left = 7,
    right = 18;
  function span(b, type, begin, end, color) {
    if (!Number.isFinite(begin) || !Number.isFinite(end) || begin >= finish || end < start || end < begin)
      return;
    if (end === start && physicalReturn(b)) return;
    const a = Math.max(0, (begin - start) / 3600000),
      z = Math.min(24, (end - start) / 3600000);
    left = Math.min(left, Math.floor(a));
    right = Math.max(right, Math.ceil(z));
    resource(b.resource)[type].push({ b, color, a, z });
  }
  for (const b of rows) {
    if (b.status === 'Cancelled') continue;
    if (b.date === day) span(b, 'book', utc(day, b.from), due(b), 'booking');
    if (b.collectedAt)
      span(
        b,
        'actual',
        Date.parse(b.collectedAt),
        physicalReturn(b) ? Date.parse(physicalReturn(b)) : now,
        movementState(b, now),
      );
  }
  if (!resources.size) {
    if (clearFilter)
      view.append(el('p', 'No matching loans or carts for this day.', 'empty'), button('Clear filter', clearFilter));
    else view.append(el('p', 'No equipment is available.', 'empty'), button('Open inventory', inventory));
    return;
  }
  const running = [];
  const table = el('div', null, 'timeline');
  const n = (right - left) * 2;
  table.style.setProperty('--hours', n);
  const header = el('div', null, 'timeline-header');
  header.append(el('strong', 'Equipment', 'corner'), el('span', 'Type', 'row-name'));
  for (let i = 0; i < n; i++) {
    const at = left * 60 + i * periodMinutes;
    const p = (at - firstMinute) / periodMinutes;
    header.append(el('strong', (p >= 0 && p < periodCount ? 'P' + p + '\n' : '') + time(at), 'period-head'));
  }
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
        const bar = button(b.owner || loanReference(b), () => select(b, type), 'movement ' + color);
        bar.style.left = ((a - left) * 100) / (right - left) + '%';
        bar.style.width = ((z - a) * 100) / (right - left) + '%';
        const desc =
          type === 'Booked'
            ? periodRange(b)
            : stamp(b.collectedAt) + ' to ' + (physicalReturn(b) ? stamp(physicalReturn(b)) :
              awaitingCheck(b) ? 'now · Awaiting physical check' : 'now');
        bar.title = [loanReference(b), name, b.owner, type, desc].join(' · ');
        bar.setAttribute('aria-label', bar.title);
        if (type === 'Actual' && !physicalReturn(b)) running.push({bar, b, a});
        lane.append(bar);
      }
      block.append(el('span', type, 'row-name'), lane);
    }
    table.append(block);
  }
  view.append(table);
  installTableScroll(view, table, header);
  const updateLine = updateNowLine(table, day, left * 60, right * 60);
  return now => {
    updateLine();
    const end = Math.min(24, (now - start) / 3600000);
    // Only rebuild the axis when a loan extends beyond its final column.
    if (running.length && end > right) return true;
    for (const {bar, b, a} of running) {
      bar.style.width = (Math.max(0, end - a) * 100) / (right - left) + '%';
      bar.className = 'movement ' + movementState(b, now);
    }
  };
}

export function dashboard(area, ctx, { day, followToday, controls, change, inventory, editBooking }) {
  const admin = ctx.module === 'overlord' && ctx.user.role === 'admin';
  let filter = '', zoom = 62, tick;
  function draw(selectedId) {
    const rows = withTimes(ctx.data);
    const stock = cartDirectory(ctx.data.items);
    for (const row of rows) row.resource = stock.forBooking(row);
    const reviews = new Set((ctx.data.jobs || []).filter(j => j.status === 'review').map(j => j.booking));
    const now = Date.now();
    let clockDay = today(), updateTimeline;
    const workspace = el('section', null, 'workspace-grid');
    const schedule = panel(
      'Intended and actual cart movement',
      'The green line marks Singapore time. Blue is booked. Orange is active. Amber is within the one period grace period. Red is overdue. Stripes need a physical check. Green is returned.',
      'timeline-panel',
    );
    const field = el('label', 'Date ');
    const date = requiredDate('Date', () => day, change);
    field.append(date);
    const advance = n => change(new Date(Date.parse(day) + n * 86400000).toISOString().slice(0,10));
    const tools = el('div',null,'toolbar');
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Cart, borrower or loan';
    search.setAttribute('aria-label','Filter timeline');
    search.value = filter;
    const zoomButton = button(zoom === 62 ? 'Expand' : 'Compact', () => {
      zoom = zoom === 62 ? 108 : 62;
      zoomButton.textContent = zoom === 62 ? 'Expand' : 'Compact';
      schedule.body.style.setProperty('--period',zoom + 'px');
    });
    const todayButton = button('Today',()=>change(today(),true));
    const previous = button('Previous day', () => advance(-1));
    const next = button('Next day', () => advance(1));
    previous.disabled = day <= date.min;
    next.disabled = day >= date.max;
    tools.append(previous,field,next,todayButton,search,zoomButton);
    if (admin) {
      const book = el('a','Book in LORD');
      book.href = '/v2/lord/';
      tools.append(book);
    }
    schedule.head.style.flexWrap = 'wrap';
    tools.style.flexWrap = 'wrap';
    schedule.head.append(tools);
    const side = el('aside', null, 'side-column');
    const details = panel('Selected', 'Click a booking or movement bar.', 'detail-panel');
    const clearSelection = () => details.body.replaceChildren(el('p', 'Nothing selected.', 'empty-state'));
    clearSelection();
    const alerts = panel('Action required', 'Open loans, unresolved issues and jobs under review.', 'alert-panel');
    let selectBooking;
    const select = (b, type) => {
      if (selectBooking) selectBooking.value = b.id;
      selected(details.body, b, controls);
      if (admin) details.body.append(inspection(ctx,{...b,name:b.resource.name},draw,stamp));
      if (admin && b.collectedAt)
        details.body.append(button('View photos', () => photoViewer(ctx, b)));
      details.body.scrollTop = 0;
      if (admin && type === 'Actual') return photoViewer(ctx, b);
      if (admin && type === 'Booked' && editableBooking(b))
        return editBooking(b);
      if (matchMedia('(max-width: 850px)').matches) details.node.scrollIntoView({ block: 'nearest' });
    };
    function clearFilter() {
      search.value = '';
      search.focus();
      refreshTimeline();
    }
    function refreshTimeline() {
      filter = search.value;
      const q = filter.trim().toLowerCase();
      const matches = rows.filter(b => [b.resource.name,b.owner,loanReference(b),b.className]
        .some(v => v?.toLowerCase().includes(q)));
      const assets = stock.carts.filter(c => c.name.toLowerCase().includes(q));
      const focused = schedule.body.contains(document.activeElement) && document.activeElement;
      const { scrollLeft, scrollTop } = schedule.body;
      schedule.body.replaceChildren();
      schedule.body.style.setProperty('--period',zoom + 'px');
      updateTimeline = timeline(schedule.body,day,assets,matches,Date.now(),select,inventory,q && clearFilter);
      schedule.body.scrollTo(scrollLeft, scrollTop);
      if (focused) {
        const target = focused.title
          ? [...schedule.body.querySelectorAll('.movement')].find(bar => bar.title === focused.title)
          : schedule.body.querySelector('.sheet-scroll-top:not([hidden])');
        (target || todayButton).focus();
      }
    }
    search.oninput = refreshTimeline;
    refreshTimeline();
    const out = rows.filter(b => b.status === 'Collected' || awaitingCheck(b) || b.issue || reviews.has(b.id))
      .sort((a,b)=>due(a)-due(b));
    if (!out.length) alerts.body.append(el('p', 'No outstanding actions.', 'empty-state'));
    const pending = [];
    for (const b of out) {
      const late = overdue(b, now);
      const alert = button('', () => select(b), 'exception' + (late ? ' late' : ''));
      alert.append(
        el('strong', [b.resource.name,b.status === 'Collected' && outstandingItems(b).join(', '),
          b.issue && 'Open issue', reviews.has(b.id) && 'Job review'].filter(Boolean).join(' · ')),
        el('span', b.owner || loanReference(b)),
        el('span', (late ? 'Overdue' : b.status === 'Collected' ? 'Due' : loanStatus(b)) + ' · ' + b.date + ' ' + b.to),
      );
      if (b.status === 'Collected' && !late) pending.push({alert, b});
      alerts.body.append(alert);
    }
    if (admin) {
      selectBooking = el('select');
      selectBooking.setAttribute('aria-label','Inspect any booking');
      selectBooking.style.maxWidth = '100%';
      selectBooking.append(new Option('Inspect any booking…',''));
      for (const row of rows.slice().reverse()) selectBooking.append(
        new Option([row.date,periodRange(row),row.resource.name,loanStatus(row),loanReference(row)].join(' · '),row.id));
      selectBooking.onchange = () => {
        const row = rows.find(b => b.id === selectBooking.value);
        if (row) select(row);
        else clearSelection();
      };
      details.head.style.flexWrap = 'wrap';
      details.head.append(selectBooking);
    }
    side.append(details.node, alerts.node);
    workspace.append(schedule.node, side);
    let totals = metrics(rows, now);
    area.replaceChildren(totals, workspace);
    tick = () => {
      const now = Date.now();
      let recount = false;
      const dialogOpen = document.querySelector('dialog[open]');
      if (today() !== clockDay && document.activeElement !== date && !dialogOpen) {
        clockDay = today();
        recount = true;
        if (followToday) day = date.value = clockDay;
        if (day === clockDay) refreshTimeline();
      }
      if (updateTimeline?.(now) && !dialogOpen) refreshTimeline();
      for (const {alert, b} of pending) {
        if (!alert.classList.contains('late') && overdue(b, now)) {
          alert.classList.add('late');
          alert.lastChild.textContent = 'Overdue · ' + b.date + ' ' + b.to;
          recount = true;
        }
      }
      if (recount) {
        const next = metrics(rows, now);
        totals.replaceWith(next);
        totals = next;
      }
    };
    const focus = rows.find(b=>b.id === selectedId);
    if (focus) select(focus);
  }
  draw();
  return {destroy: watchClock(() => tick())};
}

export function records(area, ctx) {
  if (ctx.module !== 'overlord' || ctx.user.role !== 'admin') return;
  const rows = withTimes(ctx.data);
  const page = reign(area, ctx, rows);
  archiveCheck(area,ctx,rows);
  return page;
}
