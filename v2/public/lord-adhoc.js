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
  if (uuid.test(id)) ref.value = id;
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

async function submit(form, payload) {
  const fields = form.querySelector('fieldset');
  if (fields.disabled) return;
  fields.disabled = true;
  message.textContent = payload.action === 'lookup' ? 'Finding booking…' : 'Saving declaration…';
  try {
    const response = await fetch('/v2/lord/api/adhoc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      cache: 'no-store', redirect: 'error', body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      if ([403, 409, 429].includes(response.status)) reset();
      warn(typeof data.error === 'string' ? data.error : 'Unable to confirm the booking. Check with the device manager.');
      return;
    }
    if (!data.booking || data.booking.ref.toLowerCase() !== payload.ref.toLowerCase()) throw Error();
    message.textContent = '';
    if (payload.action === 'lookup') showBooking(data, payload);
    else done(data.booking, payload.action);
  } catch {
    reset();
    warn(payload.action === 'lookup' ? 'Could not load the booking. Try again.'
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

function done(booking, action) {
  lookup.reset();
  const left = booking.items.reduce((total, item) => total + item.out - item.returned, 0);
  heading(action === 'collect' ? 'Collection recorded' : left ? 'Partial return recorded' : 'Return recorded');
  details.append(el('p', booking.name + ' · Loan ' + booking.ref.slice(0, 8).toUpperCase()));
  if (left) details.append(el('p', left + ' still out. Reopen your private link and use the same mobile number to return them.'));
  details.append(button('Find another booking', () => { reset(); ref.focus(); }));
}

function showBooking({ booking, revision, proofEnabled }, contact) {
  const collect = booking.status === 'Booked';
  if ((!collect && booking.status !== 'Collected') || !booking.items.length || !Number.isInteger(revision))
    throw Error();
  const action = collect ? 'collect' : 'return';
  const form = el('form'), fields = el('fieldset');
  const inputs = Object.create(null);
  heading((collect ? 'Collect' : 'Return') + ' · ' + booking.name);
  details.append(el('p', booking.date + ' · ' + booking.from + ' to ' + booking.to + ' · Singapore time'),
    el('p', 'Enter the number of devices you are ' + (collect ? 'collecting' : 'returning') + ' now.'), form);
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
    button('Change details', () => { reset(); ref.focus(); }));
  form.onsubmit = (event) => {
    event.preventDefault();
    const quantities = Object.fromEntries(Object.entries(inputs).map(([id, input]) => [id, input.valueAsNumber]));
    if (!Object.values(quantities).some(n => n > 0)) return warn('Enter at least one device.');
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
  const id = ref.value.trim();
  if (!uuid.test(id)) return warn('Paste the full booking ID from your receipt or reopen the private link.');
  if (!/\p{L}/u.test(name) || name.includes('@')) return warn('Enter your name.');
  if (!/^[89]\d{7}$/.test(mobile)) return warn('Enter an eight digit Singapore mobile number.');
  submit(lookup, { action: 'lookup', ref: id, name, mobile });
};
readLink();
lookup.querySelector('button').disabled = false;
window.addEventListener('pagehide', () => { lookup.reset(); reset(); });
