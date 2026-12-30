import { button, el } from './ui.js';
import { custodyPhotos } from './suite-lord-proof.js';

const names = { styluses: 'Styluses', headphones: 'Headphones' };

// Use the booking phase and outstanding quantities as well as the operator.
// Never restore a prior partial return against a different outstanding balance.
async function openDraft(booking, actor) {
  const scope = [actor, booking.ref || booking.id, booking.date, booking.status, booking.requested,
    booking.items.map(i => [i.id, i.capacity, i.out, i.returned]), booking.styluses, booking.headphones, booking.accessories];
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(scope)));
  const key = 'lord-custody:' + Array.from(new Uint8Array(hash)).join('.');
  const maxAge = 86400000;
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('lord-custody-v2', 1);
      const timeout = setTimeout(reject, 4000);
      req.onupgradeneeded = () => req.result.createObjectStore('forms');
      req.onerror = req.onblocked = reject;
      req.onsuccess = () => { clearTimeout(timeout); resolve(req.result); };
    });
  } catch { /* Storage may be disabled. Fall back to this tab. */ }
  function transact(write) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('forms', 'readwrite');
      const store = tx.objectStore('forms');
      const req = write(store);
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = reject;
    });
  }
  let saved;
  try {
    const fallback = JSON.parse(sessionStorage.getItem(key));
    if (fallback?.at > Date.now() - maxAge) saved = fallback;
    else sessionStorage.removeItem(key);
  } catch {}
  if (db) {
    try {
      const record = await transact(store => {
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          if (row.value.at <= Date.now() - maxAge) row.delete();
          row.continue();
        };
        return store.get(key);
      });
      if (record?.at > Date.now() - maxAge && (!saved || record.at >= saved.at)) saved = record;
    } catch { db = null; }
  }
  return {
    saved,
    async save(record) {
      if (db) {
        try {
          await transact(store => store.put(record, key));
          return 'Draft saved on this device for up to 24 hours.';
        } catch {}
      }
      try {
        sessionStorage.setItem(key, JSON.stringify({ ...record, photos: {}, requestId: null, omitted: true }));
        return 'Only form details were saved in this tab. Photos cannot be recovered.';
      } catch { return 'Draft storage unavailable. Keep this form open.'; }
    },
    async clear() {
      try { sessionStorage.removeItem(key); } catch {}
      if (db) await transact(store => store.delete(key)).catch(() => {});
    },
  };
}

export async function custodyFields(host, booking, actor, proofEnabled) {
  const draft = await openDraft(booking, actor);
  const saved = draft.saved || {};
  const collect = booking.status === 'Booked';
  const slots = booking.items.map(item => ({
    id: item.id, name: item.name, max: collect ? item.capacity : item.out - item.returned,
    requiredPhoto: !collect && item.out > item.returned,
  })).filter(item => item.max > 0);
  for (const [id, name] of Object.entries(names)) {
    const counts = booking.accessories?.[id];
    const max = collect ? (booking[id] ? booking.requested : 0) : counts ? counts.out - counts.returned : 0;
    if (max) slots.push({ id, name, max, accessory: true });
  }
  if (!slots.length) throw Error('No items are outstanding. Refresh the booking.');
  const info = el('p', saved.at
    ? saved.omitted ? 'Draft restored. Choose your photos again.' : 'Draft restored. Check all quantities and photos.'
    : 'Drafts stay on this device for up to 24 hours. Discard the draft when using a shared device.');
  info.setAttribute('role', 'status');
  host.append(info);
  const inputs = Object.create(null);
  let remaining = booking.requested;
  for (const slot of slots) {
    const label = el('label', slot.name + ' · up to ' + slot.max);
    const input = el('input');
    input.type = 'number';
    input.min = '0';
    input.inputMode = 'numeric';
    input.max = String(slot.max);
    input.required = true;
    const initial = collect ? slot.accessory ? '' : Math.min(remaining, slot.max) : slot.max;
    if (!slot.accessory) remaining -= initial;
    slot.initial = String(initial);
    input.value = saved.values?.[slot.id] ?? slot.initial;
    inputs[slot.id] = input;
    label.append(input);
    host.append(label);
  }
  function field(label, key, checkbox = false) {
    const wrap = el('label', label);
    const input = el(checkbox ? 'input' : 'textarea');
    if (checkbox) {
      input.type = 'checkbox';
      input.checked = !!saved[key];
    } else {
      input.maxLength = 1000;
      input.rows = 3;
      input.value = saved[key] || '';
    }
    wrap.append(input);
    host.append(wrap);
    return input;
  }
  const comments = field('Comments (optional)', 'comments');
  const reminder = collect && Array.isArray(actor) && field(
    'I agree to receive a WhatsApp return reminder at the mobile number I provided for this loan.', 'remindMe', true);
  const issue = field('Report an issue to ICT', 'issue', true);
  const reason = el('p');
  reason.setAttribute('role', 'status');
  host.append(reason);
  const notes = field('Describe the issue or missing items', 'issueNotes');
  const placement = !collect && field('I returned the devices to the correct trolley in the same orientation.', 'placement', true);
  if (placement) placement.required = true;
  const mismatch = () => collect ? [] : slots.filter(s => inputs[s.id].valueAsNumber !== s.max)
    .map(s => s.name + ' · ' + (inputs[s.id].value || 0) + ' of ' + s.max);
  function update() {
    const differences = mismatch();
    reason.textContent = differences.length ? 'Quantity mismatch. ' + differences.join(', ') : '';
    reason.hidden = !differences.length;
    notes.required = issue.checked || differences.length > 0;
    notes.closest('label').hidden = !notes.required;
  }
  let requestId = saved.requestId || crypto.randomUUID();
  let active = true;
  const photos = proofEnabled ? custodyPhotos(slots, inputs, saved.photos, change) : null;
  const values = () => Object.fromEntries(slots.map(s => [s.id, inputs[s.id].value]));
  function persist() {
    const record = { at: Date.now(), requestId, remindMe: !!reminder.checked, values: values(), issue: issue.checked, issueNotes: notes.value,
      comments: comments.value, placement: !!placement.checked, photos: photos?.snapshot() };
    draft.save(record).then(text => { if (active) info.textContent = text; });
  }
  function change() {
    if (!active) return;
    requestId = crypto.randomUUID();
    update();
    persist();
  }
  host.addEventListener('input', event => { if (event.target.type !== 'file') change(); });
  update();
  host.append(button('Discard draft', async () => {
    if (!confirm('Clear the draft and its photos?')) return;
    for (const s of slots) {
      inputs[s.id].value = s.initial;
      inputs[s.id].dispatchEvent(new Event('input'));
    }
    photos?.reset();
    issue.checked = false;
    if (reminder) reminder.checked = false;
    if (placement) placement.checked = false;
    comments.value = notes.value = '';
    requestId = crypto.randomUUID();
    update();
    await draft.clear();
    info.textContent = 'Draft cleared.';
  }));
  return {
    async clear() { active = false; await draft.clear(); },
    read() {
      const quantities = Object.fromEntries(booking.items.map(i => [i.id, inputs[i.id]?.valueAsNumber ?? 0]));
      const total = Object.values(quantities).reduce((a,b) => a+b, 0);
      if (collect && (!total || total > booking.requested)) throw Error('Check the number of devices against the booking.');
      const accessories = {};
      for (const s of slots.filter(s => s.accessory)) {
        accessories[s.id] = inputs[s.id].valueAsNumber;
        if (collect && accessories[s.id] > total) throw Error(s.name + ' cannot exceed the number of devices collected.');
      }
      const report = issue.checked || mismatch().length > 0;
      if (report && !notes.value.trim()) throw Error('Describe the issue or quantity mismatch.');
      if (placement && !placement.checked) throw Error('Confirm the trolley and orientation.');
      const proofs = photos?.(values());
      persist();
      return { requestId, quantities, accessories, proofs, ...(reminder.checked && { remindMe: true }), issue: report, issueNotes: report ? notes.value.trim() : '',
        comments: comments.value.trim(), correctTrolleyDeclaration: !!placement.checked, sameOrientationDeclaration: !!placement.checked };
    },
  };
}
