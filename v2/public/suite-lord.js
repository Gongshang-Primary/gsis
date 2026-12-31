import { bufferPeriods, clock, firstMinute, period, periodCount, periodMinutes, periodRange, updateNowLine, watchClock } from './lord-schedule.js';
import { installTableScroll } from './table.js';
import { reliefEntry } from './lord-relief-entry.js';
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

// A declared or automatic close preserves balances until a physical check.
export const awaitingCheck = b => !!(b.unverifiedClosure || b.unverifiedReturn);
export const loanStatus = b => awaitingCheck(b) ? 'Awaiting physical check' : b.status;

// A return stays open when only accessories are missing. Use the same
// breakdown in the borrower list, the bookings sheet and the desk view.
export function outstandingItems(booking) {
  const result = [];
  function include(name, item) {
    if (item && item.out > item.returned) result.push(name + ' × ' + (item.out - item.returned));
  }
  for (const item of booking.items || []) include(item.name, item);
  include('Styluses', booking.accessories?.styluses);
  include('Headphones', booking.accessories?.headphones);
  return result;
}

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
      options.append(action);
    });
    group.append(band, options);
    if (i) card.append(el('div', null, 'menu-divider'));
    card.append(group);
  });
  identity.insertAdjacentHTML('afterend', reliefEntry);
  area.append(card);
}

function reliefLink(booking, user) {
  if ((booking.status === 'Collected' && booking.collectedBy !== 'Ad hoc') || !booking.owner || (booking.owner !== user.email && !['admin', 'power'].includes(user.role)) ||
      !['Booked', 'Collected'].includes(booking.status) || booking.date !== today() ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(booking.id)) return null;
  const link = new URL('/v2/lord/adhoc', location.origin);
  link.hash = booking.id;
  const copy = button('Copy ad hoc link', async () => {
    if (booking.date !== today()) {
      copy.textContent = 'Link expired';
      return;
    }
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

export function responseKind(b, user, now = Date.now()) {
  const at = clock => Date.parse(b.date + 'T' + clock + ':00+08:00');
  const delay = 30 * 60000;
  if (b.status === 'Booked' && b.owner === user.email && now >= at(b.from) + delay)
    return 'collection';
  if (b.status === 'Collected' && b.owner === user.email && now >= at(b.to) + delay)
    return 'return';
  return '';
}

function declaration(b, kind, save) {
  const collect = kind === 'collection';
  const dialog = modal('Report ' + kind + ' · ' + b.name);
  dialog.add(el('p', 'Use the normal photo form when possible. An administrator must review this report. It does not verify a physical return.'));
  const choices = collect
    ? [['notCollected', 'I did not collect the devices. Cancel the booking.'],
       ...(Date.now() < Date.parse(b.date + 'T' + b.to + ':00+08:00') ? [['later', 'I will collect the devices later.']] : []),
       ['collectedNoPhoto', 'I collected the devices without a photo.']]
    : [['returnedNoPhoto', 'I returned all devices without a photo. Close as unverified.'],
       ['stillUsing', 'I am still using the devices. Keep this loan open.']];
  const available = choices.filter(([key]) => !b.declarations?.some(d => d.outcome === key));
  const label = el('label', 'What happened?');
  const outcome = pick('What happened?', [['', 'Choose an outcome'], ...available], '');
  outcome.required = true;
  label.append(outcome);
  dialog.add(label);
  const quantities = new Map(), accessories = new Map();
  if (collect) {
    const fields = el('fieldset');
    fields.append(el('legend', 'Quantities collected'));
    const add = (map, id, title, max) => {
      const field = input(fields, title, 'number', '');
      field.min = 0;
      field.max = max;
      map.set(id, field);
    };
    for (const item of b.items) add(quantities, item.id, item.name, item.capacity);
    for (const key of ['styluses', 'headphones']) if (b[key]) add(accessories, key, key, b.requested);
    outcome.onchange = () => { fields.hidden = fields.disabled = outcome.value !== 'collectedNoPhoto'; };
    outcome.onchange();
    dialog.add(fields);
  }
  const reason = dialog.field('Reason (10 to 500 characters)', '');
  Object.assign(reason, { required: true, minLength: 10, maxLength: 500 });
  const confirm = dialog.field('I confirm that these details are accurate.', '', 'checkbox');
  confirm.required = true;
  const values = map => Object.fromEntries([...map].map(([key, field]) => [key, field.valueAsNumber]));
  const requestId = crypto.randomUUID();
  dialog.submit('Submit report', () => {
    if (reason.value.trim().length < 10) throw Error('Explain what happened in at least 10 characters.');
    return save('declare', {
      requestId, id: b.id, outcome: outcome.value, reason: reason.value.trim(), confirmed: confirm.checked,
      ...(outcome.value === 'collectedNoPhoto' && { quantities: values(quantities), accessories: values(accessories) }),
    });
  });
  dialog.show();
}

export function loanList(area, ctx, { tab, controls, go, save }) {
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
  const timed = [];
  function updateActions() {
    const day = today(), now = Date.now();
    for (const update of timed) update(day, now);
  }
  function draw() {
    timed.length = 0;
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
      let instruction;
      if (target && target.flow !== 'view') {
        const collect = ['collect', 'collection-response'].includes(target.flow);
        const action = collect ? 'Collect' : 'Return';
        const current = b.status === (collect ? 'Booked' : 'Collected');
        instruction = el('p', current
          ? target.flow.endsWith('-response')
            ? 'Only the borrower can report this status after the reminder window opens.'
            : 'Check the booking, then choose ' + action + ' to complete your declaration.'
          : action + ' is unavailable for the current booking status.', 'muted');
        row.append(instruction);
      }
      row.append(
        el('strong', b.name + ' · ' + loanStatus(b)),
        el('span', b.date + ' · ' + periodRange(b)),
        el('span', [loanReference(b), b.className, b.subject].filter(Boolean).join(' · ')),
      );
      if (b.owner !== ctx.user.email) row.append(el('span', b.owner));
      if (b.status === 'Collected' || awaitingCheck(b))
        row.append(el('span', 'Outstanding · ' + outstandingItems(b).join(', ')));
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
          dialog.add(el('strong', 'Current status · ' + loanStatus(b)), message);
          dialog.show();
        }));
      }
      if (b.backTimed) row.append(el('span', 'Back timed'));
      if (b.bufferOverrideUsed) row.append(el('span', 'Turnaround buffer overridden'));
      row.append(controls(b));
      for (const d of b.declarations || [])
        row.append(el('span', 'Report submitted · ' + ({ notCollected:'Not collected', later:'Collecting later',
          collectedNoPhoto:'Collected without photo', returnedNoPhoto:'Return unverified', stillUsing:'Still in use' })[d.outcome]));
      if (b.status === 'Booked' || b.status === 'Collected') {
        // Keep the row and any active controls intact as the reminder window opens.
        let linkDay, share, report;
        timed.push((day, now) => {
          if (day !== linkDay) {
            linkDay = day;
            if (share && document.activeElement === share) search.focus();
            share?.remove();
            share = reliefLink(b, ctx.user);
            if (share) row.append(share);
          }
          if (report || !save) return;
          const kind = responseKind(b, ctx.user, now);
          if (!kind) return;
          if (target && target.flow.endsWith('-response')) {
            if (target.flow !== kind + '-response') return;
            instruction.textContent = 'Review this booking and report its status below.';
          }
          report = button('Report ' + kind + ' status', () => declaration(b, kind, save));
          row.insertBefore(report, share);
        });
      }
      list.append(row);
    }
    updateActions();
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
  return {destroy: watchClock(updateActions)};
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
    cart.buffer = Math.max(cart.buffer, bufferPeriods(item));
    if (item.deviceType) cart.deviceType = item.deviceType;
    cart.ids.add(item.id);
  }
  return [...map.values()];
}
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

function suggestGroups(field, choices, form, staff=false) {
  field.placeholder = staff ? 'Search staff name or email' : 'Search class or TG, or type your own';
  field.autocomplete = 'off';
  if (!choices?.length) return;
  const list = el('datalist');
  list.id = staff ? 'lord-borrowers' : 'lord-published-groups';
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

export function bookingForm(area, ctx, { day, manager, go, save, edit }) {
  const { items = [], bookings = [] } = ctx.data;
  const carts = availableCarts(items);
  const card = el('form', null, 'card booking-card');
  area.append(card);
  const heading = el('div', null, 'loan-heading');
  heading.append(el('h2', edit ? 'Edit booking · ' + loanReference(edit) : 'Book Devices'),
    button('Back', () => go('Home')));
  card.append(heading);
  const initial = edit ? carts.find(c => edit.items.some(i => c.ids.has(i.id))) : carts[0];
  if (!initial) {
    card.append(el('p', 'No matching equipment is available. Check inventory in OVERLORD.'));
    return;
  }
  const group = el('div', null, 'booking-context-grid');
  card.append(group);
  const date = input(group, 'Date', 'date', edit?.date || day);
  const openedOn = today();
  const queue = [];
  const dateNotice = el('div', null, 'error');
  dateNotice.setAttribute('role', 'status');
  card.append(dateNotice);
  function checkDate() {
    const current = today();
    const earlier = (date.value && date.value < current) || queue.some(entry => entry.date < current);
    const warning = current !== openedOn && earlier
      ? 'Today is now ' + current + ' in Singapore. Check the earlier booking date before saving.' : '';
    if (dateNotice.textContent !== warning) dateNotice.textContent = warning;
  }
  const borrower = manager ? input(group, 'Borrower', 'email', edit?.owner || ctx.user.email) : null;
  if (!borrower) group.append(el('strong', ctx.user.email));
  else suggestGroups(borrower,ctx.data.borrowerChoices,card,true);
  const viewport = el('div', null, 'resource-timetable-wrap');
  const schedule = el('div', null, 'resource-timetable');
  const header = el('div', null, 'resource-head');
  schedule.append(header);
  viewport.append(schedule);
  const scrolling = installTableScroll(viewport, schedule, header);
  card.append(el('p', 'Select the first and last period on one row. Grey cells are unavailable. Use arrow keys to move and Enter to select. The green line shows the current time in Singapore.', 'muted'), viewport);
  const details = el('div', null, 'booking-context-grid');
  card.append(details);
  const choice = pick('Equipment', carts.map(c => [c.id, c.name + ' · ' + c.capacity]), initial.id);
  const label = el('label', 'Equipment');
  label.append(choice);
  details.append(label);
  const requested = input(details, 'Quantity requested', 'number', edit?.requested || '1');
  requested.min = 1;
  const periodInput = (title, value, offset) => {
    const options = Array.from({length: periodCount}, (_, i) => [
      clock(i + offset), 'P' + i + ' · ' + clock(i) + ' to ' + clock(i + 1),
    ]);
    const field = pick(title, options, value);
    field.required = true;
    const label = el('label', title + ' period');
    label.append(field);
    details.append(label);
    return field;
  };
  const from = periodInput('Start', edit?.from || '08:00', 0);
  const to = periodInput('End', edit?.to || '09:00', 1);
  const className = input(details, 'Class / TG or activity (public)', 'text', edit?.className || '');
  suggestGroups(className, ctx.data.groupChoices, card);
  const subject = input(details, 'Subject (public)', 'text', edit?.subject || '');
  className.maxLength = subject.maxLength = 100;
  const accessory = (key, title) => {
    const box = input(details, title, 'checkbox', 'yes');
    box.required = false;
    box.checked = !!edit?.[key];
    return box;
  };
  const headphones = accessory('headphones', 'Headphones');
  const styluses = accessory('styluses', 'Styluses');
  card.append(el('p', 'Class and subject appear on STARLORD. Choose a published class or TG, or type an activity. Leave out personal details.', 'muted'));
  const notes = el('textarea'), wrapper = el('label', 'Notes');
  Object.assign(notes, { rows: 2, maxLength: 300, value: edit?.notes || '' });
  wrapper.append(notes);
  card.append(wrapper);
  const override = input(card, 'Administrator reason for shortening the turnaround buffer', 'text', '');
  override.maxLength = 300;
  const info = el('p'), error = el('p', null, 'error'), staged = el('section', null, 'loan-list');
  error.setAttribute('role', 'alert');
  const submit = el('button', edit ? 'Save booking changes' : 'Confirm booking', 'primary');
  let start = null, requestId = crypto.randomUUID();
  const queueButton = button('Add to batch', () => {
    draw();
    if (queueButton.disabled || !card.reportValidity()) return;
    queue.push(values());
    start = null;
    requestId = crypto.randomUUID();
    draw();
  });
  const toolbar = actions(button('Cancel', () => go('Home')), ...(!edit ? [queueButton] : []), submit);
  card.append(info, error, toolbar, staged);
  const cart = () => carts.find(c => c.id === choice.value);
  function values() {
    return {
      item: choice.value, requested: requested.valueAsNumber, date: date.value,
      startPeriod: period(from.value), endPeriod: period(to.value) - 1,
      owner: borrower?.value.trim().toLowerCase() || ctx.user.email,
      className: className.value.trim(), subject: subject.value.trim(), notes: notes.value.trim(),
      headphones: headphones.checked, styluses: styluses.checked,
      overrideReason: override.disabled ? '' : override.value.trim(),
    };
  }
  async function send(payload) {
    card.inert = true;
    try { await save(edit ? 'editBooking' : 'book', { ...payload, requestId }); }
    catch (e) { error.textContent = e.message; }
    finally { card.inert = false; }
  }
  function renderQueue() {
    staged.replaceChildren();
    if (!queue.length) return;
    staged.append(el('h3', 'Pending bookings · ' + queue.length + ' of 12'),
      el('p', 'Only the bookings listed below will be saved together.'));
    queue.forEach((entry, i) => {
      const row = el('article', null, 'loan-record');
      const name = carts.find(c => c.id === entry.item).name;
      row.append(el('strong', name + ' · ' + entry.date + ' · ' + periodRange({from:clock(entry.startPeriod), to:clock(entry.endPeriod + 1)})),
        el('span', [entry.owner, entry.className, entry.subject, entry.requested + ' devices',
          entry.headphones && 'Headphones', entry.styluses && 'Styluses', entry.overrideReason].filter(Boolean).join(' · ')),
        button('Remove', () => { queue.splice(i, 1); requestId = crypto.randomUUID(); draw(); }));
      staged.append(row);
    });
    staged.append(button('Confirm batch (' + queue.length + ')', () =>
      send({ date: queue[0].date, owner: queue[0].owner, bookings: queue.slice() }), 'primary'));
  }
  let updateLine;
  function draw(focusSlot) {
    checkDate();
    const current = cart(), x = period(from.value), y = period(to.value);
    requested.max = Math.min(200, current.capacity);
    const active = bookings.filter(b => b.id !== edit?.id && b.date === date.value && ['Booked','Collected'].includes(b.status));
    for (const row of queue) if (row.date === date.value)
      active.push({ ...row, name: carts.find(c => c.id === row.item).name });
    const clashes = (c, a, z, buffer = 0) => active.some(b =>
      (b.items ? b.items.some(i => c.ids.has(i.id)) : c.name === b.name) &&
        a < (b.endPeriod !== undefined ? b.endPeriod + 1 : period(b.to)) + buffer &&
        z + buffer > (b.startPeriod ?? period(b.from)));
    const invalid = !date.value || !from.value || !to.value || x >= y;
    const overlap = !invalid && clashes(current, x, y);
    const buffered = !invalid && !overlap && clashes(current, x, y, current.buffer);
    const admin = ctx.user.role === 'admin';
    override.closest('label').hidden = override.disabled = !(buffered && admin);
    override.required = !override.disabled;
    const late = Date.parse(date.value + 'T' + from.value + ':00+08:00') < Date.now();
    info.textContent = [current.location, current.capacity + ' devices', current.buffer + ' period buffer',
      'The whole cart is reserved.', late && 'This booking will be marked as back timed.'].filter(Boolean).join(' · ');
    error.textContent = invalid ? 'Choose a date and a valid period range.'
      : overlap ? 'This cart is already reserved.' : buffered && !admin ? 'Allow the full turnaround buffer.' : '';
    submit.hidden = !!queue.length;
    submit.disabled = invalid || overlap || (buffered && !admin);
    queueButton.disabled = submit.disabled || queue.length >= 12;
    const old = viewport.scrollLeft;
    schedule.replaceChildren(header);
    header.replaceChildren(el('strong', 'Cart', 'resource-name'));
    for (let t = 0; t < periodCount; t++) {
      const stamp = el('span', 'P' + t + '\n' + clock(t), 'slot-time');
      stamp.style.whiteSpace = 'pre-line';
      header.append(stamp);
    }
    const rows = [];
    let tabStop;
    for (const c of carts) {
      const row = [];
      const index = rows.length;
      rows.push(row);
      const name = el('strong', c.name, 'resource-name');
      name.append(el('small', c.deviceType || 'Type unspecified'));
      schedule.append(name);
      for (let t = 0; t < periodCount; t++) {
        const selected = c === current && t < y && t + 1 > x;
        const cell = button('', () => {
          if (start !== null && c === current) {
            from.value = clock(Math.min(t, start));
            to.value = clock(Math.max(t, start) + 1);
            start = null;
          } else {
            choice.value = c.id;
            from.value = clock(t);
            to.value = clock(t + 1);
            start = t;
          }
          draw(cell.dataset.slot);
        }, 'timetable-cell' + (selected ? ' selected' : '') + (selected && start === t ? ' start-selected' : ''));
        cell.dataset.slot = c.id + ':' + t;
        cell.setAttribute('aria-label', c.name + ' · ' + clock(t));
        cell.setAttribute('aria-description', 'P' + t + ' · ' + (c.deviceType || 'Type unspecified'));
        cell.setAttribute('aria-pressed', String(selected));
        cell.disabled = clashes(c, t, t + 1, admin ? 0 : c.buffer);
        row.push(cell);
        if (!cell.disabled && (!tabStop || cell.dataset.slot === focusSlot)) tabStop = cell;
        cell.tabIndex = -1;
        cell.onfocus = () => {
          if (tabStop) tabStop.tabIndex = -1;
          tabStop = cell;
          cell.tabIndex = 0;
          cell.scrollIntoView({block:'nearest', inline:'nearest'});
          scrolling.refresh();
        };
        cell.onkeydown = event => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          const key = event.key;
          if (!['Home','End','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)) return;
          event.preventDefault();
          const vertical = key === 'ArrowUp' || key === 'ArrowDown';
          const step = ['End','ArrowLeft','ArrowUp'].includes(key) ? -1 : 1;
          let next = key === 'Home' ? 0 : key === 'End' ? row.length - 1 : (vertical ? index : t) + step;
          while (next >= 0 && next < (vertical ? rows.length : row.length)) {
            const target = vertical ? rows[next][t] : row[next];
            if (!target.disabled) return target.focus();
            next += step;
          }
        };
        schedule.append(cell);
      }
    }
    updateLine = updateNowLine(schedule, date.value, firstMinute, firstMinute + periodCount * periodMinutes);
    viewport.scrollLeft = old;
    if (tabStop) {
      tabStop.tabIndex = 0;
      if (focusSlot) tabStop.focus({preventScroll:true});
    }
    renderQueue();
  }
  for (const field of [date, choice, from, to]) field.onchange = () => { start = null; draw(); };
  card.onsubmit = async event => {
    event.preventDefault();
    draw();
    if (submit.disabled || queue.length || !card.reportValidity()) return;
    await send({ ...values(), ...(edit && { id: edit.id }) });
  };
  draw();
  return {destroy: watchClock(() => { checkDate(); updateLine(); })};
}
