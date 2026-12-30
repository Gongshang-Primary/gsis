import { custodyPhotos } from './suite-lord-proof.js';
import { button, el } from './ui.js';

const lookup = document.getElementById('lookup');
const ref = document.getElementById('ref');
const details = document.getElementById('details');
const message = document.getElementById('message');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function readLink() {
  const id = location.hash.slice(1);
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  if (uuid.test(id)) {
    document.getElementById('shortcut').open = true;
    ref.value = id;
  }
}

function reset() {
  details.replaceChildren();
  details.hidden = true;
  lookup.hidden = false;
  message.textContent = '';
}
function warn(text) {
  message.textContent = text;
  message.focus();
}

let filter = 'Booked';
let term = '';
function signOut() {
  filter = 'Booked';
  term = '';
  lookup.reset();
  document.getElementById('shortcut').open = false;
  reset();
  document.getElementById('teacher').focus();
}

function showList(bookings, contact) {
  if (!Array.isArray(bookings)) throw Error();
  heading('Select a booking');
  const fields = el('fieldset');
  details.append(fields);
  const bar = el('div', null, 'relief-bar');
  bar.append(el('strong', contact.name), button('Sign out', signOut));
  const tabs = el('div', null, 'relief-tabs');
  const search = el('input');
  search.type = 'search';
  search.value = term;
  search.placeholder = 'Class, subject, device or loan number';
  search.setAttribute('aria-label', 'Search bookings');
  const list = el('div');
  const count = el('p');
  count.setAttribute('role', 'status');
  const controls = el('div', null, 'relief-bar');
  controls.append(button('Change details', () => { reset(); document.getElementById('teacher').focus(); }),
    button('Refresh', () => submit(details, contact)));
  const modes = [['Booked', 'Collect Devices'], ['Collected', 'Pending Return']];
  const choices = modes.map(([status, label]) => {
    const total = bookings.filter(b => b.status === status).length;
    return button(label + ' (' + total + ')', () => {
      filter = status;
      term = search.value = '';
      draw();
    });
  });
  tabs.append(...choices);
  fields.append(bar, tabs, search, count, controls, list);
  search.oninput = () => { term = search.value; draw(); };
  function draw() {
    choices.forEach((choice, i) => choice.setAttribute('aria-pressed', String(modes[i][0] === filter)));
    const collecting = filter === 'Booked';
    const q = term.trim().toLowerCase();
    const rows = bookings.filter(b => b.status === filter &&
      [b.name, b.className, b.subject, b.date, b.from, b.to, b.reference].join(' ').toLowerCase().includes(q));
    rows.sort((a,b) => (a.date + a.from).localeCompare(b.date + b.from));
    list.replaceChildren();
    count.textContent = rows.length ? (collecting ? 'Today’s collections' : 'Your open loans') + ' · Singapore time'
      : q ? 'No matches. Try another search.'
      : collecting ? 'Nothing to collect today. Ask a staff member to make a booking.' : 'No open loans match this mobile number. Use the number you gave at collection.';
    for (const booking of rows) {
      const card = el('article');
      const title = [booking.className, booking.subject].filter(Boolean).join(' · ');
      const time = booking.date + ' · ' + booking.from + ' to ' + booking.to;
      const choose = button(collecting ? 'Select booking' : 'Return Devices', () => {
        submit(details, { ...contact, action: 'lookup', ref: booking.ref });
      }, 'primary ' + (collecting ? 'collect' : 'return'));
      card.append(el('strong', title || booking.name), el('span', time),
        el('span', [title && booking.name, 'Requested ' + booking.requested, booking.reference].filter(Boolean).join(' · ')), choose);
      list.append(card);
    }
  }
  draw();
}

async function submit(form, payload) {
  const fields = form.querySelector('fieldset');
  if (fields.disabled) return;
  fields.disabled = true;
  const read = ['list', 'lookup'].includes(payload.action);
  message.textContent = read ? 'Loading bookings…' : 'Saving declaration…';
  try {
    const response = await fetch('/v2/lord/api/adhoc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      cache: 'no-store', referrerPolicy: 'same-origin', redirect: 'error', body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      if ([403, 409, 429].includes(response.status)) reset();
      warn(typeof data.error === 'string' ? data.error : 'Unable to confirm the booking. Check with the device manager.');
      return;
    }
    message.textContent = '';
    if (payload.action === 'list') return showList(data.bookings, payload);
    if (!data.booking || (data.booking.ref !== payload.ref &&
        !(uuid.test(payload.ref) && data.booking.ref.toLowerCase() === payload.ref.toLowerCase()))) throw Error();
    if (payload.action === 'lookup') showBooking(data, payload);
    else done(data.booking, payload);
  } catch {
    reset();
    warn(read ? 'Could not load the booking. Try again.'
      : 'Save status unknown. Check the booking with the device manager before trying again.');
  } finally {
    fields.disabled = false;
  }
}

function heading(text) {
  lookup.hidden = true;
  details.hidden = false;
  const title = el('h2', text);
  title.tabIndex = -1;
  details.replaceChildren(title);
  title.focus();
}

function done(booking, { action, name, mobile }) {
  ref.value = '';
  document.getElementById('shortcut').open = false;
  const left = booking.items.reduce((total, item) => total + item.out - item.returned, 0);
  heading(action === 'collect' ? 'Collection recorded' : left ? 'Partial return recorded' : 'Return recorded');
  details.append(el('p', [booking.name, booking.reference].filter(Boolean).join(' · ')));
  if (left) details.append(el('p', left + ' still out. Select Pending Return when you bring them back.'));
  const fields = el('fieldset');
  fields.append(button('Sign out', signOut), button(left ? 'Pending Return' : 'Find another booking', () => {
    term = '';
    filter = left ? 'Collected' : 'Booked';
    submit(details, { action: 'list', name, mobile });
  }, 'primary'));
  details.append(fields);
}

function showBooking({ booking, revision, proofEnabled }, contact) {
  const collect = booking.status === 'Booked';
  if ((!collect && booking.status !== 'Collected') || !booking.items.length || !Number.isInteger(revision))
    throw Error();
  const action = collect ? 'collect' : 'return';
  const form = el('form'), fields = el('fieldset');
  const inputs = Object.create(null);
  heading((collect ? 'Collect' : 'Return') + ' · ' + booking.name);
  details.append(el('strong', [booking.className, booking.subject, booking.reference].filter(Boolean).join(' · ')),
    el('p', booking.date + ' · ' + booking.from + ' to ' + booking.to + ' · Singapore time'),
    el('p', (collect ? 'Requested quantity: ' + booking.requested + '. ' : '') + 'Enter the number of devices you are ' + (collect ? 'collecting' : 'returning') + ' now.'), form);
  form.append(fields);
  let remaining = booking.requested;
  for (const item of booking.items) {
    const max = collect ? item.capacity : item.out - item.returned;
    const input = el('input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '0';
    input.max = String(max);
    input.required = true;
    input.value = String(collect ? Math.min(max, remaining) : max);
    remaining -= input.valueAsNumber;
    inputs[item.id] = input;
    const label = el('label', item.name + ' · up to ' + max);
    label.append(input);
    fields.append(label);
  }
  const photos = proofEnabled ? custodyPhotos(booking.items, inputs) : null;
  fields.append(el('button', collect ? 'Confirm collection' : 'Confirm return', 'primary ' + action),
    button('Back to bookings', () => {
      filter = booking.status;
      submit(form, { action: 'list', name: contact.name, mobile: contact.mobile });
    }), button('Sign out', signOut));
  form.onsubmit = (event) => {
    event.preventDefault();
    const quantities = Object.fromEntries(Object.entries(inputs).map(([id, input]) => [id, input.valueAsNumber]));
    const total = Object.values(quantities).reduce((sum, n) => sum + n, 0);
    if (collect && total > booking.requested) return warn('This booking is for up to ' + booking.requested + ' devices.');
    if (!total) return warn('Enter at least one device.');
    try {
      submit(form, { ...contact, action, revision, quantities, proofs: photos?.(quantities) });
    } catch (error) {
      warn(error.message);
    }
  };
}

lookup.onsubmit = (event) => {
  event.preventDefault();
  const name = document.getElementById('teacher').value.trim();
  const mobile = document.getElementById('mobile').value.replace(/[ ()-]/g, '').replace(/^\+?65/, '');
  const id = document.getElementById('shortcut').open ? ref.value.trim() : '';
  if (id && !uuid.test(id)) return warn('Paste the full booking ID from your receipt or reopen the private link.');
  if (!/\p{L}/u.test(name) || name.includes('@')) return warn('Enter your name.');
  if (!/^[689]\d{7}$/.test(mobile)) return warn('Enter an eight digit Singapore number starting with 6, 8 or 9.');
  filter = 'Booked';
  term = '';
  submit(lookup, id ? { action: 'lookup', ref: id, name, mobile } : { action: 'list', name, mobile });
};
readLink();
lookup.querySelector('button').disabled = false;
window.addEventListener('pagehide', () => { lookup.reset(); reset(); });
