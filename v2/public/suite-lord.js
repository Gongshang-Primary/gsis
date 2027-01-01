import { equipmentBufferPeriods, clock, firstMinute, period, periodCount, periodMinutes, periodRange, updateNowLine, watchClock } from './lord-schedule.js';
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
export const editableBooking = b => b.status === 'Booked' && !b.issue && !b.isolatedTest && !b.notifyV2?.uat;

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
  if (!/@gsps\.edu\.sg$/i.test(ctx.user.email)) identity.insertAdjacentHTML('afterend', reliefEntry);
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

function declaration(b, kind, save, name) {
  const collect = kind === 'collection';
  const dialog = modal('Report ' + kind + ' · ' + name);
  dialog.add(el('p', [loanReference(b), b.date, periodRange(b)].join(' · ')));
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
  const stock = cartDirectory(ctx.data.items);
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
      const name = stock.forBooking(b).name;
      if (
        ![loanReference(b), name, b.owner, b.className, b.subject, b.date, b.notes]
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
        el('strong', name + ' · ' + loanStatus(b)),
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
          report = button('Report ' + kind + ' status', () => declaration(b, kind, save, name));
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

export function cartDirectory(items = []) {
  const map = new Map(), byItem = new Map(), names = new Set(), duplicates = new Set();
  for (const item of items.filter((i) => i.enabled)) {
    const key = item.cart ? 'cart:' + item.cart : 'asset:' + item.id;
    if (!map.has(key)) {
      const name = item.cart || item.name;
      if (names.has(name)) duplicates.add(name);
      names.add(name);
      map.set(key, {
        name, originalName: name, grouped: !!item.cart,
        id: item.id,
        capacity: 0,
        buffer: 0,
        location: item.location,
        ids: new Set(),
      });
    }
    const cart = map.get(key);
    cart.capacity += item.capacity;
    cart.buffer = Math.max(cart.buffer, equipmentBufferPeriods(item));
    if (item.deviceType) cart.deviceType = item.deviceType;
    cart.ids.add(item.id);
    byItem.set(item.id, cart);
  }
  const carts = [...map.values()];
  for (const cart of carts) {
    if (duplicates.has(cart.name)) cart.name += cart.grouped ? ' · Cart' : ' · Standalone';
  }
  function forBooking(b) {
    const id = b.stockId ?? b.items?.find(i => byItem.has(i.id))?.id;
    const cart = byItem.get(id);
    // An old booking keeps its own label if the asset was moved, renamed or removed.
    if (cart && cart.originalName === b.name) return cart;
    return { id: 'history:' + (b.items?.[0]?.id || '') + ':' + b.name, name: b.name };
  }
  return { carts, forBooking };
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

export function bookingForm(area, ctx, { day, manager, go, save, edit, measureHeader }) {
  const { items = [], bookings = [] } = ctx.data;
  const { carts } = cartDirectory(items);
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
  else if (edit?.declarations?.length) {
    borrower.readOnly = true;
    const help = el('p', 'This booking has a declaration. To change the borrower, cancel it and make a new booking.', 'helper');
    help.id = 'lord-declared-borrower';
    borrower.setAttribute('aria-describedby', help.id);
    card.append(help);
  } else suggestGroups(borrower,ctx.data.borrowerChoices,card,true);
  const viewport = el('div', null, 'resource-timetable-wrap');
  const schedule = el('div', null, 'resource-timetable');
  const header = el('div', null, 'resource-head');
  schedule.append(header);
  viewport.append(schedule);
  const scrolling = installTableScroll(viewport, schedule, header);
  const guide = el('p', edit ? 'Choose the first and last periods on one row.' :
    'Choose Start and End on one row. Repeat for more equipment. For one period, select the same cell twice.', 'muted');
  const progress = el('strong', null, 'booking-progress');
  progress.setAttribute('aria-live','polite');
  const clearStart = button('Clear start', askClearStart);
  const progressRow = el('div', null, 'booking-progress-row');
  progressRow.append(progress, clearStart);
  card.append(guide, progressRow, viewport);
  card.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || start === null) return;
    event.preventDefault();
    askClearStart();
  });
  const details = el('div', null, 'booking-context-grid');
  card.append(details);
  const choice = pick('Equipment', carts.map(c => [c.id, c.name + ' · ' + c.capacity]), initial.id);
  const label = el('label', 'Equipment');
  label.append(choice);
  details.append(label);
  const defaultCount = c => Math.min(42, c.capacity);
  const maximumCount = c => Math.min(200, c.capacity);
  const requested = input(details, 'Number of devices', 'number', edit?.requested ?? defaultCount(initial));
  requested.inputMode = 'numeric';
  requested.min = 1;
  const periodInput = (title, value, offset) => {
    const options = Array.from({length: periodCount}, (_, i) => [
      clock(i + offset), 'P' + i + ' · ' + clock(i + offset),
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
  const accessories = el('div', null, 'booking-accessories');
  card.append(accessories);
  const accessory = (key, title) => {
    const box = input(accessories, title, 'checkbox', 'yes');
    box.required = false;
    box.checked = !!edit?.[key];
    return box;
  };
  const headphones = accessory('headphones', 'Headphones');
  const styluses = accessory('styluses', 'Styluses');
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
  const toolbar = actions(button('Cancel', () => go('Home')), submit);
  card.append(info, staged, error, toolbar);
  // A range joins the batch only after the second endpoint. The initial
  // dropdown values remain usable without silently adding a first booking.
  let activeRange = null, beforeStart = null, untouched = true;
  const hover = button('Clear selection', () => askClear(hover.range), 'range-clear');
  hover.hidden = true;
  hover.tabIndex = -1;
  viewport.append(hover);
  viewport.onpointerleave = viewport.onscroll = () => { hover.hidden = true; };
  card.addEventListener('input', () => { requestId = crypto.randomUUID(); });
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
  function description(entry) {
    const name = carts.find(c => c.id === entry.item).name;
    const count = Number.isFinite(entry.requested)
      ? entry.requested + (entry.requested === 1 ? ' device' : ' devices') : 'Enter a quantity';
    return name + ' · ' + entry.date + ' · ' +
      periodRange({from:clock(entry.startPeriod), to:clock(entry.endPeriod + 1)}) + ' · ' + count;
  }
  function loadRange(entry) {
    activeRange = entry;
    start = null;
    if (!entry) {
      requested.value = defaultCount(cart());
      notes.value = '';
      return;
    }
    choice.value = entry.item;
    date.value = entry.date;
    from.value = clock(entry.startPeriod);
    to.value = clock(entry.endPeriod + 1);
    requested.value = Number.isFinite(entry.requested) ? entry.requested : '';
    notes.value = entry.notes;
  }
  function confirmClear(question, label, summary, onClear) {
    hover.hidden = true;
    const dialog = el('dialog');
    dialog.setAttribute('aria-label', question);
    const keep = button('Keep', () => dialog.close());
    const clear = button(label, () => {
      dialog.close();
      requestId = crypto.randomUUID();
      onClear();
    }, 'danger');
    dialog.append(el('h2',question), el('p', summary), actions(keep, clear));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
  function askClear(entry) {
    confirmClear('Clear this selection?', 'Clear selection', description(entry), () => {
      queue.splice(queue.indexOf(entry), 1);
      if (entry === activeRange) loadRange(queue.at(-1));
      draw(entry.item + ':' + entry.startPeriod);
    });
  }
  function askClearStart() {
    const slot = choice.value + ':' + start;
    const summary = cart().name + ' · ' + date.value + ' · P' + start + ' · ' + clock(start);
    confirmClear('Clear this start?', 'Clear start', summary, () => {
      start = null;
      // An edit temporarily removes its original range. Keep completed carts
      // intact and stay on the current date when resuming a batch.
      if (edit && beforeStart) queue.push(beforeStart);
      const resume = queue.includes(beforeStart) ? beforeStart : queue.findLast(e => e.date === date.value);
      if (resume) loadRange(resume);
      draw(slot);
    });
  }
  function offerClear(entry, cell) {
    const box = cell.getBoundingClientRect(), wrap = viewport.getBoundingClientRect();
    hover.range = entry;
    hover.hidden = false;
    hover.style.left = viewport.scrollLeft + Math.max(0, Math.min(box.left - wrap.left,
      viewport.clientWidth - hover.offsetWidth)) + 'px';
    hover.style.top = viewport.scrollTop + box.top - wrap.top - hover.offsetHeight + 2 + 'px';
  }
  function renderQueue() {
    staged.replaceChildren();
    if (edit || !queue.length) return;
    for (const entry of queue) {
      const row = el('div', null, 'selection-row');
      const select = button(description(entry), () => {
        loadRange(entry);
        draw();
        requested.focus();
      });
      select.setAttribute('aria-pressed', String(entry === activeRange));
      const clear = button('Clear selection', () => askClear(entry));
      clear.setAttribute('aria-label', 'Clear selection · ' + description(entry));
      row.append(select, clear);
      staged.append(row);
    }
  }
  function finish() {
    if (!activeRange) {
      if (queue.length >= 12) {
        loadRange(queue.at(-1));
        return;
      }
      activeRange = {};
      queue.push(activeRange);
    }
    start = null;
    untouched = false;
    Object.assign(activeRange, values());
  }
  function selectSlot(c, t, cell, entry) {
    if (entry && !edit) return askClear(entry);
    requestId = crypto.randomUUID();
    if (start !== null && c === cart()) {
      from.value = clock(Math.min(t, start));
      to.value = clock(Math.max(t, start) + 1);
      finish();
    } else {
      if (!edit && queue.length >= 12) {
        error.textContent = 'Clear a selection before adding another. A batch holds up to 12 bookings.';
        return;
      }
      if (start === null) beforeStart = activeRange;
      if (activeRange && !edit) {
        if (!requested.reportValidity()) return;
        activeRange = null;
        notes.value = '';
        requested.value = defaultCount(c);
      } else if (requested.valueAsNumber === defaultCount(cart()) || requested.valueAsNumber > c.capacity) {
        requested.value = defaultCount(c);
      }
      if (edit) { queue.length = 0; activeRange = null; }
      untouched = false;
      choice.value = c.id;
      from.value = clock(t);
      to.value = clock(t + 1);
      start = t;
    }
    draw(cell.dataset.slot);
  }
  let updateLine;
  function updateInfo(current, entries) {
    const late = entries.some(e => Date.parse(e.date + 'T' + clock(e.startPeriod) + ':00+08:00') < Date.now());
    const message = [current.location, current.capacity + ' devices', current.buffer + ' period buffer',
      current.grouped ? 'The whole cart is reserved.' : 'Only this standalone asset is reserved.',
      late && 'This booking will be marked as back timed.'].filter(Boolean).join(' · ');
    if (info.textContent !== message) info.textContent = message;
  }
  let rangeError = '';
  function checkQuantities() {
    // The form only contains the active cart. Check the other dates too.
    let quantityError = '';
    for (const entry of untouched ? [values()] : queue) {
      const equipment = carts.find(c => c.id === entry.item);
      const max = maximumCount(equipment);
      if (!Number.isInteger(entry.requested) || entry.requested < 1 || entry.requested > max) {
        quantityError = equipment.name + ' · ' + entry.date + ' · Enter a whole number from 1 to ' + max + '.';
        break;
      }
    }
    error.textContent = rangeError || quantityError;
    submit.disabled = !!error.textContent || (!untouched && !activeRange);
  }
  function draw(focusSlot) {
    checkDate();
    const current = cart(), x = period(from.value), y = period(to.value);
    requested.max = maximumCount(current);
    hover.hidden = true;
    const reserved = bookings.filter(b => b.id !== edit?.id && ['Booked','Collected'].includes(b.status));
    function conflict(c, a, z, day, buffer, prior) {
      const overlaps = (b, first, last) => b.date === day && a < last + buffer && z + buffer > first;
      // Other borrowers get one visible stock reference instead of a loan snapshot.
      const matches = b => b.items ? b.items.some(i => c.ids.has(i.id)) : c.ids.has(b.stockId);
      return reserved.some(b => matches(b) && overlaps(b, period(b.from), period(b.to))) ||
        prior.some(b => b.item === c.id && overlaps(b, b.startPeriod, b.endPeriod + 1));
    }
    const admin = ctx.user.role === 'admin';
    const blocked = (c,t) => conflict(c,t,t+1,date.value,admin ? 0 : c.buffer,edit ? [] : queue);
    choice.onchange = () => {
      if (start !== null && blocked(cart(),start)) {
        choice.value = current.id;
        error.textContent = 'That equipment is unavailable at the selected start. Choose other equipment or clear the start.';
        return;
      }
      if (!edit) requested.value = defaultCount(cart());
      if (start === null) finish();
      draw();
    };
    const entries = untouched ? [values()] : queue;
    let invalid = !date.value, overlap = false, buffered = false;
    for (const [i, entry] of entries.entries()) {
      const c = carts.find(c => c.id === entry.item);
      const first = entry.startPeriod, last = entry.endPeriod + 1;
      invalid ||= !entry.date || !(first < last);
      const prior = entries.slice(0, i);
      overlap ||= conflict(c, first, last, entry.date, 0, prior);
      buffered ||= conflict(c, first, last, entry.date, c.buffer, prior);
    }
    override.closest('label').hidden = override.disabled = !(buffered && !overlap && admin);
    override.required = !override.disabled;
    updateInfo(current, entries);
    rangeError = invalid ? 'Choose a date and a valid period range.'
      : overlap ? 'This equipment is already reserved.' : buffered && !admin ? 'Allow the full turnaround buffer.' : '';
    // A date change detaches the form from the batch. Do not submit stale
    // rows while the visible quantity and notes belong to an unfinished range.
    const incomplete = !untouched && !activeRange;
    clearStart.hidden = start === null;
    progress.textContent = start !== null ? current.name + ' · Start P' + start + ' · Choose End' :
      incomplete ? 'Choose Start and End' + (queue.length ? ' or select an existing range below.' : '.') :
      queue.length ? queue.length + (queue.length === 1 ? ' selection' : ' selections') + ' of 12' : 'Choose Start';
    if (!edit) submit.textContent = queue.length > 1 ? 'Confirm batch (' + queue.length + ')' : 'Confirm booking';
    checkQuantities();
    const old = viewport.scrollLeft;
    schedule.replaceChildren(header);
    header.replaceChildren(el('strong', 'Equipment', 'resource-name'));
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
        const entry = queue.find(e => e.item === c.id && e.date === date.value &&
          t >= e.startPeriod && t <= e.endPeriod);
        const pending = start === t && c === current;
        const selected = pending || !!entry;
        const caption = pending ? 'Start' : !entry ? '' :
          t === entry.startPeriod ? (t === entry.endPeriod ? 'Start\nEnd' : 'Start') : t === entry.endPeriod ? 'End' : '';
        const cell = button(caption, () => selectSlot(c, t, cell, entry),
          'timetable-cell' + (selected ? ' selected' : '') + (pending ? ' start-selected' : ''));
        cell.dataset.slot = c.id + ':' + t;
        cell.setAttribute('aria-label', c.name + ' · ' + clock(t));
        cell.setAttribute('aria-description', 'P' + t + ' · ' + (c.deviceType || 'Type unspecified') +
          (caption ? ' · ' + caption : ''));
        cell.setAttribute('aria-pressed', String(selected));
        if (entry && !edit) cell.onpointerenter = event => {
          if (event.pointerType === 'mouse') offerClear(entry, cell);
        };
        cell.disabled = !selected && blocked(c,t);
        row.push(cell);
        if (!cell.disabled && (!tabStop || cell.dataset.slot === focusSlot)) tabStop = cell;
        cell.tabIndex = -1;
        cell.onfocus = () => {
          if (tabStop) tabStop.tabIndex = -1;
          tabStop = cell;
          cell.tabIndex = 0;
          // Focus can precede ResizeObserver after zoom or text resizing.
          // Measure both pinned rows before the browser reads scroll-margin.
          measureHeader?.();
          if (viewport.style.getPropertyValue('--sheet-header-height') !== header.offsetHeight + 'px')
            scrolling.refresh();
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
  notes.oninput = () => {
    if (activeRange) activeRange.notes = notes.value.trim();
  };
  requested.oninput = () => {
    if (activeRange) activeRange.requested = requested.valueAsNumber;
    checkQuantities();
    renderQueue();
  };
  date.onchange = () => {
    if (edit) {
      // A new date must not turn an unfinished Start into a one-period edit.
      if (start !== null && beforeStart) {
        beforeStart.date = date.value;
        queue.push(beforeStart);
        loadRange(beforeStart);
      }
      finish();
    } else {
      if (activeRange) loadRange(null);
      else start = null;
    }
    draw();
  };
  for (const field of [from, to]) field.onchange = () => {
    finish();
    draw();
  };
  card.onsubmit = async event => {
    event.preventDefault();
    draw();
    if (submit.disabled || !card.reportValidity()) return;
    const shared = values();
    const rows = untouched ? [shared] : queue.map(entry => ({
      ...entry, owner: shared.owner, className: shared.className, subject: shared.subject,
      headphones: shared.headphones, styluses: shared.styluses,
      overrideReason: shared.overrideReason,
    }));
    await send(rows.length > 1 ? {date:rows[0].date, owner:shared.owner, bookings:rows}
      : {...rows[0], ...(edit && {id:edit.id})});
  };
  if (edit) finish();
  draw();
  return {destroy: watchClock(() => {
    checkDate();
    updateInfo(cart(), untouched ? [values()] : queue);
    updateLine();
  })};
}
