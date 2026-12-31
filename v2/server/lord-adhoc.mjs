import { publicLabel } from './lord-operations.mjs';
import { requestReceipt } from './lord-request.mjs';
import { Problem, uuid } from './classes.mjs';
import { apply } from './suite-equipment.mjs';
import { photoJobs } from './lord-outbox.mjs';

// This table is intentionally outside all shared equipment views and exports.
export const custodySchema = [
  "CREATE TABLE IF NOT EXISTS lord_adhoc(event TEXT PRIMARY KEY,booking TEXT NOT NULL,action TEXT NOT NULL,name TEXT NOT NULL,mobile TEXT NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS lord_adhoc_collection ON lord_adhoc(booking) WHERE action='collect'",
];

export function custodyWrite(db, event, command, contact, operation) {
  return db.prepare(`INSERT INTO lord_adhoc(event,booking,action,name,mobile)
    SELECT ?,?,?,?,? WHERE (SELECT operation FROM equipment_version WHERE id=1)=?`)
    .bind(event.id, command.id, command.action, contact.name, contact.mobile, operation);
}

const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const unavailable = () => new Problem('This handoff is unavailable. Check the link and mobile number.', 403);

export function handoffInput(body) {
  if (body?.action !== 'list' && (!['lookup', 'collect', 'return'].includes(body?.action) ||
      !(uuid(body.ref) || (typeof body.ref === 'string' && /^sel:[a-f0-9]{32}$/.test(body.ref)))))
    throw unavailable();
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const mobile = typeof body.mobile === 'string' ? body.mobile.replace(/[ ()-]/g, '').replace(/^\+?65(?=\d{8}$)/, '') : '';
  if (!/\p{L}/u.test(name) || name.length > 100 || /[\x00-\x1f@]/.test(name) || !/^[689]\d{7}$/.test(mobile))
    throw new Problem('Enter your name and Singapore mobile number.');
  return { name, mobile };
}

// Short identifiers on signage are display only. A selection is an opaque
// locator for the current day and phase. Recheck eligibility on every request.
async function selection(b, day) {
  const bytes = new TextEncoder().encode([day, b.status, b.id].join(':'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'sel:' + Array.from(hash.slice(0, 16), n => n.toString(16).padStart(2, '0')).join('');
}

function summary(b, ref) {
  const { name, date, from, to, status, requested } = b;
  return { ref, reference: 'Loan ' + b.id.slice(0, 8).toUpperCase(), name: publicLabel(name) || 'School equipment', date, from, to, status, requested };
}

function present(b, revision, ref) {
  const items = b.items.map(({ id, name, capacity, out, returned },index) => ({
    id, name:publicLabel(name) || 'Group '+(index+1), capacity, out, returned,
  }));
  const accessories = {};
  for (const key of ['headphones','styluses']) {
    const counts = b.accessories?.[key];
    if (counts) accessories[key] = {out:counts.out,returned:counts.returned};
  }
  return { revision, proofEnabled: true, booking: { ...summary(b, ref), items,
    styluses: !!b.styluses, headphones: !!b.headphones, ...(b.accessories && {accessories}) } };
}

export async function handoff(db, body, contact, commit, dutyReminders = false) {
  const receipt = ['collect', 'return'].includes(body.action)
    ? await requestReceipt(db, body, 'adhoc:' + contact.mobile) : null;
  if (receipt?.replay) return receipt.response;
  const day = today();
  const direct = body.action !== 'list' && uuid(body.ref);
  const selects = [
    db.prepare('SELECT revision FROM equipment_version WHERE id=1'),
    db.prepare(`SELECT b.record FROM equipment_bookings b
      WHERE ((b.status='Booked' AND b.day=?) OR
        (b.status='Collected' AND b.day<=? AND EXISTS
          (SELECT 1 FROM lord_adhoc a WHERE a.booking=b.id AND a.action='collect' AND a.mobile=?)))
        AND (? IS NULL OR b.id=? COLLATE NOCASE)
      ORDER BY b.day, json_extract(b.record,'$.from'), json_extract(b.record,'$.name'), b.id`)
      .bind(day, day, contact.mobile, direct ? body.ref : null, direct ? body.ref : null),
  ];
  if (body.action === 'collect')
    selects.push(db.prepare("SELECT record FROM equipment_bookings WHERE status='Collected' OR json_extract(record,'$.unverifiedClosure')=1 OR json_extract(record,'$.unverifiedReturn')=1"));
  const [version, matches, outstanding] = await db.batch(selects);
  const { revision } = version.results[0];
  const options = await Promise.all(matches.results.map(async row => {
    const b = JSON.parse(row.record);
    return { b, key: direct ? b.id.toLowerCase() : await selection(b, day) };
  }));
  if (body.action === 'list') {
    const bookings = options.map(({ b, key }) => ({
      ...summary(b, key), className: publicLabel(b.className), subject: publicLabel(b.subject),
    }));
    return { revision, proofEnabled: true, bookings };
  }
  const selected = options.filter(({ key }) => key === body.ref.toLowerCase());
  if (selected.length !== 1) throw unavailable();
  const { b } = selected[0];
  if (b.status === 'Booked' ? b.date !== day : b.status !== 'Collected' || b.date > day) throw unavailable();
  if (body.action === 'lookup') return present(b, revision, body.ref);
  if (body.revision !== revision) throw new Problem('Equipment changed. Look up this handoff again.', 409);
  if (b.status !== (body.action === 'collect' ? 'Booked' : 'Collected')) throw unavailable();

  const qty = body.quantities;
  if (!qty || typeof qty !== 'object' || Array.isArray(qty) ||
      Object.keys(qty).some(key => !b.items.some(i => i.id === key)))
    throw new Problem('Check the device quantities.');
  const command = {
    id: b.id, action: body.action, proofs: body.proofs, requestId: body.requestId,
    accessories: body.accessories, issue: body.issue, issueNotes: body.issueNotes, comments: body.comments,
    correctTrolleyDeclaration: body.correctTrolleyDeclaration, sameOrientationDeclaration: body.sameOrientationDeclaration,
  };
  for (const item of b.items) {
    const n = Object.hasOwn(qty, item.id) ? qty[item.id] : 0;
    if (!Number.isInteger(n) || n < 0 || Object.hasOwn(command, item.id))
      throw new Problem('Check the device quantities.');
    command[item.id] = n;
  }
  if (body.action === 'collect' && b.items.reduce((total, i) => total + command[i.id], 0) > b.requested)
    throw new Problem('Do not exceed the quantity booked.');
  const data = { bookings: [b, ...(outstanding?.results || []).map(row => JSON.parse(row.record))], events: [] };
  // Only the two custody commands above can reach apply. Never attribute this
  // event to the borrower or use an unverified name as a staff identity.
  try { apply(command, data, { role: 'handoff', email: 'Ad hoc' }, 'lord'); }
  catch (error) { throw new Problem(error.message); }
  // Anchor the duty to this successful collection, even on an imported reservation.
  // Do not turn on receipts or any other historic booking messages.
  if (command.action === 'collect' && dutyReminders && !b.notifyV2?.uat)
    b.notifyV2 = { ...b.notifyV2, reliefDay: day };
  const jobs = await photoJobs(command, b, data.events[0]);
  if (today() !== day) throw unavailable();
  const response = present(b, revision + 1, body.ref);
  receipt?.attach(command, response);
  await commit(db, 'lord', revision, command, data, jobs, contact);
  return response;
}
