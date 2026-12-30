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
  if (!uuid(body?.ref) || !['lookup', 'collect', 'return'].includes(body.action)) throw unavailable();
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const mobile = typeof body.mobile === 'string' ? body.mobile.replace(/[ ()-]/g, '').replace(/^\+?65/, '') : '';
  if (!/\p{L}/u.test(name) || name.length > 100 || /[\x00-\x1f@]/.test(name) || !/^[89]\d{7}$/.test(mobile))
    throw new Problem('Enter your name and Singapore mobile number.');
  return { name, mobile };
}

function present(b, revision) {
  const { name, date, from, to, status, requested } = b;
  const items = b.items.map(({ id, name, capacity, out, returned }) => ({ id, name, capacity, out, returned }));
  return { revision, proofEnabled: true, booking: { ref: b.id, name, date, from, to, status, requested, items } };
}

export async function handoff(db, body, contact, commit) {
  const day = today();
  const selects = [
    db.prepare('SELECT revision FROM equipment_version WHERE id=1'),
    db.prepare(`SELECT b.record, EXISTS
        (SELECT 1 FROM lord_adhoc a WHERE a.booking=b.id AND a.action='collect' AND a.mobile=?) AS sameMobile
      FROM equipment_bookings b WHERE b.id=? COLLATE NOCASE AND b.day=? LIMIT 2`)
      .bind(contact.mobile, body.ref, day),
  ];
  if (body.action === 'collect')
    selects.push(db.prepare("SELECT record FROM equipment_bookings WHERE status='Collected'"));
  const [version, matches, outstanding] = await db.batch(selects);
  if (matches.results.length !== 1) throw unavailable();
  const b = JSON.parse(matches.results[0].record);
  if (b.date !== day || b.id.toLowerCase() !== body.ref.toLowerCase()) throw unavailable();
  if (b.status !== 'Booked' && !(b.status === 'Collected' && matches.results[0].sameMobile === 1))
    throw unavailable();
  const { revision } = version.results[0];
  if (body.action === 'lookup') return present(b, revision);
  if (body.revision !== revision) throw new Problem('Equipment changed. Look up this handoff again.', 409);
  if (b.status !== (body.action === 'collect' ? 'Booked' : 'Collected')) throw unavailable();

  const qty = body.quantities;
  if (!qty || typeof qty !== 'object' || Array.isArray(qty) ||
      Object.keys(qty).some(key => !b.items.some(i => i.id === key)))
    throw new Problem('Check the device quantities.');
  const command = { id: b.id, action: body.action, proofs: body.proofs };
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
  const jobs = await photoJobs(command, b, data.events[0]);
  if (today() !== day) throw unavailable();
  await commit(db, 'lord', revision, command, data, jobs, contact);
  return present(b, revision + 1);
}
