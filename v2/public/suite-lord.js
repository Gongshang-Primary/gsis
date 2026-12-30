import { bookingEmail, proofLabel } from './suite-lord-proof.js';
import { alias, button, el, modal } from './ui.js';
import { actions, pick, today } from './suite-calendar-ui.js';

// The three actions and their labels follow the original LORD self-service menu.
const groups = [
  [
    'Book',
    'Reserve devices',
    'Reserve devices in advance.',
    [
      ['Book Devices', 'Reserve a cart for a class or student group'],
      ['Manage Bookings', 'View or cancel your own bookings'],
    ],
  ],
  [
    'Collect',
    'First sight of devices',
    'When you first have sight of the devices.',
    [['Collect Devices', 'Declare collection against an existing booking']],
  ],
  [
    'Return',
    'Send devices back',
    'When the devices are sent back.',
    [
      ['Return Devices', 'Complete a device return declaration'],
      ['Pending Return', 'See devices that have not yet been returned'],
    ],
  ],
];

export const loanReference = (b) => 'Loan ' + b.id.slice(0, 8).toUpperCase();

export function bookingWhatsApp(notice) {
  const value = notice?.whatsapp;
  if (!value) return 'No record';
  return ['Queued', 'Accepted', 'Rejected', 'Review', 'Skipped'].includes(value) || value.startsWith('Blocked · ')
    ? value
    : 'Skipped · ' + value;
}

export function linkedLoanAccess(booking, user, link) {
  if (!link || booking.id.toLowerCase() !== link.id || !user.email) return false;
  if (booking.owner === user.email) return true;
  // A manager can collect on behalf of the owner. Only show that manager's
  // existing, active custody for a return link, never for a receipt link.
  return ['return', 'return-response'].includes(link.flow) &&
    ['admin', 'power'].includes(user.role) && booking.status === 'Collected' &&
    booking.collectedBy === user.email;
}

function linkedBooking() {
  const params = new URLSearchParams(location.search);
  const id = params.get('bookingId'), flow = params.get('flow');
  if (params.getAll('bookingId').length !== 1 || params.getAll('flow').length !== 1) return null;
  if (!['view', 'collect', 'return', 'collection-response', 'return-response'].includes(flow)) return null;
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? { id: id.toLowerCase(), flow } : null;
}

export function landing(area, ctx, go) {
  if (linkedBooking()) return go('Manage Bookings');
  const card = el('section', null, 'card menu-card'),
    identity = el('div', null, 'signed-in-strip');
  const user = el('div');
  user.append(
    el('span', 'Signed in as'),
    el('strong', ctx.user.ttbName || ctx.user.name || alias(ctx.user.email)),
    el('small', ctx.user.email),
  );
  identity.append(
    user,
    button('Sign out', () => document.getElementById('account')?.click(), 'text-button'),
  );
  const steps = el('div', null, 'bcr-strip');
  steps.setAttribute('aria-label', 'Book, Collect, Return process overview');
  card.append(identity, steps);
  groups.forEach(([name, summary, description, choices], i) => {
    const key = name.toLowerCase(),
      step = el('div', null, 'bcr-step step-' + key),
      caption = el('div');
    caption.append(el('strong', name), el('small', summary));
    step.append(el('span', i + 1, 'bcr-step-number'), caption);
    if (i) steps.append(el('div', '→', 'bcr-arrow'));
    steps.append(step);
    const group = el('div', null, 'function-group'),
      band = el('div', null, 'function-band band-' + key);
    band.append(el('strong', name), el('span', description));
    const options = el('div', null, 'menu-section');
    choices.forEach(([label, help], j) => {
      const action = button('', () => go(label), 'menu-action' + (j ? '' : ' primary-' + key));
      action.append(el('strong', label), el('span', help));
      action.setAttribute('aria-label', label);
      options.append(action);
    });
    group.append(band, options);
    if (i) card.append(el('div', null, 'menu-divider'));
    card.append(group);
  });
  const relief = el('a', 'Ad hoc relief teacher · Collect or return devices', 'text-button');
  relief.href = '/v2/lord/adhoc';
  card.append(el('div', null, 'menu-divider'), relief);
  area.append(card);
}

function reliefLink(booking, user) {
  if ((booking.status === 'Collected' && booking.collectedBy !== 'Ad hoc') || !booking.owner || (booking.owner !== user.email && !['admin', 'power'].includes(user.role)) ||
      !['Booked', 'Collected'].includes(booking.status) || booking.date !== today() ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(booking.id)) return null;
  const link = new URL('/v2/lord/adhoc', location.origin);
  link.hash = booking.id;
  const copy = button('Copy ad hoc link', async () => {
    try {
      await navigator.clipboard.writeText(link.href);
      copy.textContent = 'Link copied · Share only with the relief teacher';
    } catch {
      const dialog = modal('Private ad hoc link');
      const input = dialog.field('Share only with the relief teacher', link.href);
      input.readOnly = true;
      dialog.submit('Done', () => {});
      dialog.show();
      input.select();
    }
  });
  return copy;
}

export function loanList(area, ctx, { tab, controls, go }) {
  const manage = tab === 'Manage Bookings',
    collect = tab === 'Collect Devices';
  let target = manage && linkedBooking();
  const rows = (ctx.data.bookings || []).filter((b) =>
    manage ? b.owner === ctx.user.email || linkedLoanAccess(b, ctx.user, target)
      : b.owner && b.status === (collect ? 'Booked' : 'Collected'),
  );
  rows.sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
  const card = el('section', null, 'card');
  const search = el('input'),
    list = el('div', null, 'loan-list');
  // Resolve only within the signed-in account's existing access.
  if (target) {
    const url = new URL(location.href);
    url.searchParams.delete('bookingId');
    url.searchParams.delete('flow');
    history.replaceState(history.state, '', url);
    search.value = loanReference(target);
  }
  search.type = 'search';
  search.placeholder = 'Find equipment, date or borrower';
  search.setAttribute('aria-label', search.placeholder);
  const heading = el('div', null, 'loan-heading');
  heading.append(
    el('h2', tab),
    button('Back', () => go('Home')),
  );
  card.append(heading, search, list);
  if (collect || manage) card.append(button('Book Devices', () => go('Book Devices'), 'primary'));
  area.append(card);
  function draw() {
    list.replaceChildren();
    const q = search.value.trim().toLowerCase();
    for (const b of rows) {
      if (target && !linkedLoanAccess(b, ctx.user, target)) continue;
      if (!target && manage && b.owner !== ctx.user.email) continue;
      if (
        ![loanReference(b), b.name, b.owner, b.className, b.subject, b.date, b.notes]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
        continue;
      const row = el('article', null, 'loan-record');
      if (target && target.flow !== 'view') {
        const collect = ['collect', 'collection-response'].includes(target.flow);
        const action = collect ? 'Collect' : 'Return';
        const current = b.status === (collect ? 'Booked' : 'Collected');
        row.append(el('p', current
          ? 'Check the booking, then choose ' + action + ' to complete your declaration.'
          : action + ' is unavailable for the current booking status.', 'muted'));
      }
      row.append(
        el('strong', b.name + ' · ' + b.status),
        el('span', b.date + ' · ' + b.from + ' to ' + b.to),
        el('span', [loanReference(b), b.className, b.subject].filter(Boolean).join(' · ')),
      );
      if (b.owner !== ctx.user.email) row.append(el('span', b.owner));
      if (b.status === 'Collected')
        row.append(
          el(
            'span',
            'Outstanding · ' +
              b.items
                .filter((i) => i.out > i.returned)
                .map((i) => i.name + ' × ' + (i.out - i.returned))
                .join(', '),
          ),
        );
      else row.append(el('span', 'Requested · ' + b.requested));
      if (b.notes) row.append(el('span', b.notes, 'muted'));
      if (proofLabel(b.proofStatus)) row.append(el('span', 'Photos · ' + proofLabel(b.proofStatus)));
      if (manage && b.owner === ctx.user.email && b.notice) {
        const email = bookingEmail(b.notice);
        const whatsapp = bookingWhatsApp(b.notice);
        row.append(el('span', email.startsWith('Skipped') ? 'Email not sent · ' + b.notice.email : 'Email · ' + email),
          el('span', whatsapp.startsWith('Skipped') ? 'WhatsApp skipped' + whatsapp.slice(7) : 'WhatsApp · ' + whatsapp));
        if (b.notice.preview) row.append(button('View original receipt', () => {
          const dialog = modal('Original booking receipt');
          const message = el('p', b.notice.preview);
          message.style.whiteSpace = 'pre-wrap';
          message.style.overflowWrap = 'anywhere';
          dialog.add(el('strong', 'Current status · ' + b.status), message);
          dialog.show();
        }));
      }
      row.append(controls(b));
      const share = reliefLink(b, ctx.user);
      if (share) row.append(share);
      list.append(row);
    }
    if (!list.childElementCount)
      list.append(
        el(
          'p',
          q
            ? 'No matching records.'
            : manage
              ? 'No bookings yet.'
              : collect
                ? 'No bookings awaiting collection.'
                : 'No devices awaiting return.',
          'muted',
        ),
      );
  }
  search.oninput = () => {
    target = null;
    draw();
  };
  draw();
}

function availableCarts(items) {
  const map = new Map();
  for (const item of items.filter((i) => i.enabled)) {
    const key = item.cart ? 'cart:' + item.cart : item.id;
    if (!map.has(key))
      map.set(key, {
        name: item.cart || item.name,
        id: item.id,
        capacity: 0,
        buffer: 0,
        location: item.location,
        ids: new Set(),
      });
    const cart = map.get(key);
    cart.capacity += item.capacity;
    cart.buffer = Math.max(cart.buffer, item.buffer);
    cart.ids.add(item.id);
  }
  return [...map.values()];
}
const minute = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const time = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function input(form, label, type, value) {
  const field = el('input'),
    wrapper = el('label', label);
  field.type = type;
  field.value = value;
  field.required = true;
  wrapper.append(field);
  form.append(wrapper);
  return field;
}

export function matchingGroups(choices, query) {
  const normal = value => value.toLowerCase().replace(/\s+/g, '');
  const term = normal(query);
  return choices.filter(({ value, label }) =>
    normal(value).includes(term) || normal(label).includes(term));
}

function suggestGroups(field, choices, form) {
  field.placeholder = 'Search class or TG, or type your own';
  field.autocomplete = 'off';
  if (!choices?.length) return;
  const list = el('datalist');
  list.id = 'lord-published-groups';
  form.append(list);
  field.setAttribute('list', list.id);
  const draw = () => list.replaceChildren(...matchingGroups(choices, field.value).map(({value, label}) => {
    const option = el('option');
    option.value = value;
    option.label = label;
    return option;
  }));
  field.addEventListener('input', draw);
  draw();
}

export function bookingForm(area, ctx, { day, manager, go, save }) {
  const { items = [], bookings = [] } = ctx.data;
  const carts = availableCarts(items);
  const card = el('form', null, 'card booking-card');
  area.append(card);
  const heading = el('div', null, 'loan-heading');
  heading.append(
    el('h2', 'Book Devices'),
    button('Back', () => go('Home')),
  );
  card.append(heading);
  if (!carts.length) {
    card.append(el('p', 'No equipment is available. Add inventory in OVERLORD.'));
    return;
  }
  const group = el('div', null, 'booking-context-grid');
  card.append(group);
  const date = input(group, 'Date', 'date', day);
  const borrower = manager ? input(group, 'Borrower', 'email', ctx.user.email) : null;
  if (!borrower) group.append(el('strong', ctx.user.email));
  const viewport = el('div', null, 'resource-timetable-wrap');
  const schedule = el('div', null, 'resource-timetable');
  viewport.append(schedule);
  const hints = el(
    'p',
    'Select the first and last half hour on one row, or enter exact times below. Grey cells include the turnaround buffer.',
    'muted',
  );
  card.append(hints, viewport);
  const details = el('div', null, 'booking-context-grid');
  card.append(details);
  const choice = pick(
    'Equipment',
    carts.map((c) => [c.id, c.name + ' · ' + c.capacity]),
    carts[0].id,
  );
  const label = el('label', 'Equipment');
  label.append(choice);
  details.append(label);
  const requested = input(details, 'Quantity requested', 'number', '1');
  requested.min = 1;
  const from = input(details, 'Start', 'time', '08:00'),
    to = input(details, 'End', 'time', '09:00');
  const className = input(details, 'Class / TG or activity (public)', 'text', '');
  suggestGroups(className, ctx.data.groupChoices, card);
  const subject = input(details, 'Subject (public)', 'text', '');
  className.required = subject.required = false;
  className.maxLength = subject.maxLength = 100;
  const publicInfo = el(
    'p',
    'Choose a published Deploy class or TG, or type your own activity. Class and subject are optional. Both appear on the public STARLORD display. Leave out names and private details.',
    'muted',
  );
  const notes = el('textarea'),
    wrapper = el('label', 'Notes');
  notes.rows = 2;
  notes.maxLength = 300;
  wrapper.append(notes);
  const info = el('p'),
    error = el('p', null, 'error');
  error.setAttribute('role', 'alert');
  const submit = el('button', 'Confirm booking', 'primary');
  const toolbar = actions(
    button('Cancel', () => go('Home')),
    submit,
  );
  card.append(publicInfo, wrapper, info, error, toolbar);
  let start = null;
  function draw() {
    const current = carts.find((c) => c.id === choice.value);
    const x = minute(from.value),
      y = minute(to.value);
    requested.max = Math.min(200, current.capacity);
    const today = bookings.filter((b) => b.date === date.value && ['Booked', 'Collected'].includes(b.status));
    const clashes = (cart, a, z) =>
      today.some(
        (b) =>
          (b.items ? b.items.some((item) => cart.ids.has(item.id)) : cart.name === b.name) &&
          a < minute(b.to) + cart.buffer &&
          z + cart.buffer > minute(b.from),
      );
    info.textContent = [
      current.location,
      current.capacity + ' devices',
      current.buffer + ' min buffer',
      'The whole cart is reserved.',
    ]
      .filter(Boolean)
      .join(' · ');
    const invalid = !date.value || !from.value || !to.value || x >= y;
    const busy = !invalid && clashes(current, x, y);
    error.textContent = invalid
      ? 'Choose a date and a valid time range.'
      : busy
        ? 'This time overlaps a reservation or turnaround buffer.'
        : '';
    submit.disabled = invalid || busy;
    const old = viewport.scrollLeft;
    schedule.replaceChildren(el('strong', 'Cart', 'resource-name'));
    for (let t = 420; t < 1080; t += 30) schedule.append(el('span', time(t), 'slot-time'));
    for (const cart of carts) {
      schedule.append(el('strong', cart.name, 'resource-name'));
      for (let t = 420; t < 1080; t += 30) {
        const occupied = clashes(cart, t, t + 30),
          selected = cart === current && t < y && t + 30 > x;
        const cell = button(
          '',
          () => {
            if (start !== null && cart === current) {
              from.value = time(Math.min(t, start));
              to.value = time(Math.max(t, start) + 30);
              start = null;
            } else {
              choice.value = cart.id;
              from.value = time(t);
              to.value = time(t + 30);
              start = t;
            }
            draw();
            schedule.querySelector('[data-slot="' + cart.id + ':' + t + '"]')?.focus({ preventScroll: true });
          },
          'timetable-cell' +
            (selected ? ' selected' : '') +
            (selected && start === t ? ' start-selected' : ''),
        );
        cell.dataset.slot = cart.id + ':' + t;
        cell.setAttribute('aria-label', cart.name + ' · ' + time(t));
        cell.setAttribute('aria-pressed', String(selected));
        cell.disabled = occupied;
        schedule.append(cell);
      }
    }
    viewport.scrollLeft = old;
  }
  for (const field of [date, choice, from, to])
    field.onchange = () => {
      start = null;
      draw();
    };
  card.onsubmit = async (event) => {
    event.preventDefault();
    draw();
    if (submit.disabled) return;
    card.inert = true;
    try {
      await save('book', {
        item: choice.value,
        requested: requested.value,
        date: date.value,
        from: from.value,
        to: to.value,
        owner: borrower?.value.trim().toLowerCase() || ctx.user.email,
        className: className.value.trim(),
        subject: subject.value.trim(),
        notes: notes.value.trim(),
      });
    } catch (e) {
      error.textContent = e.message;
    } finally {
      card.inert = false;
    }
  };
  draw();
}
