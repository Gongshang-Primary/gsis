// Read only. Pipe one trusted, frozen JSON snapshot to node v2/scripts/lord-reconcile.mjs.
// Outputs only check names. Exit 0 means this specific baseline matched, 1 blocks cutover.
// legacy.bookings: Sheets Bookings columns A,B,Z (verified owner),E,F,O,G,H,J,K,L
// mapped to id,status,owner,className,subject,notes,date (DD/MM/YYYY),resource,
// requested,startPeriod,endPeriod. Keep blank notes as ''. legacy.sessions and
// legacy.trolleys: all non-header rows. This baseline requires both empty.
// v2.bookings and v2.inventory: complete parsed D1 records, including native rows.
// v2.queuedBookingIds: distinct booking IDs with outstanding LORD outbox jobs.
// Both sides: admins = all active admin email strings (effective OVERLORD grants
// for V2), events = [{id,digest}] from legacy Event Log and its independent
// archive respectively. digest = SHA256 hex of UTF8 JSON.stringify(A:F) using
// formatted cell strings, preserving blanks. Do not use V2 operational audit rows.
// Supply complete independent extracts. This offline check cannot establish freshness.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function requireMatch(ok) {
  if (!ok) throw Error('Mismatch');
}
function text(value) {
  requireMatch(typeof value === 'string' && value.trim() && !value.includes('\0'));
  return value.trim();
}
function email(value) {
  const address = text(value).toLowerCase();
  requireMatch(/^[a-z0-9_.+-]+@gsps\.edu\.sg$/.test(address));
  return address;
}
function index(rows, key = row => text(row.id)) {
  requireMatch(Array.isArray(rows));
  const entries = new Map(rows.map(row => [key(row), row]));
  requireMatch(entries.size === rows.length);
  return entries;
}
function day(value) {
  requireMatch(/^\d{2}\/\d{2}\/20\d\d$/.test(text(value)));
  const iso = value.split('/').reverse().join('-');
  requireMatch(new Date(iso).toISOString().slice(0, 10) === iso);
  return iso;
}
function period(n) {
  requireMatch(/^(?:[0-9]|1[0-6])$/.test(String(n)) && ['number','string'].includes(typeof n));
  return Number(n);
}
const time = n => new Date((420 + n * 30) * 60000).toISOString().slice(11, 16);

function matchBookings(legacy, v2) {
  const source = index(legacy.bookings);
  const all = index(v2.bookings);
  const imported = index(v2.bookings.filter(b => Object.hasOwn(b, 'sourceBookingId')), b => text(b.sourceBookingId));
  requireMatch(source.size === 50 && imported.size === source.size);
  const inventory = index(v2.inventory);
  const enabled = [...inventory.values()].filter(i => i.enabled === true);
  requireMatch(enabled.length === 30 && new Set(enabled.map(i => text(i.cart))).size === 10);
  for (const [id, a] of source) {
    const b = imported.get(id);
    requireMatch(a.status === 'BOOKED' && b?.status === 'Booked' && email(a.owner) === email(b.owner));
    for (const key of ['className', 'subject']) requireMatch(text(a[key]) === text(b[key]));
    requireMatch(typeof a.notes === 'string' && a.notes === b.notes && day(a.date) === b.date);
    const first = period(a.startPeriod), last = period(a.endPeriod);
    requireMatch(first <= last && time(first) === b.from && time(last + 1) === b.to);
    requireMatch(text(a.resource) === b.name && [42, '42'].includes(a.requested) && b.requested === 42);
    const items = index(b.items);
    requireMatch(items.size === 3 && enabled.filter(i => i.cart === b.name).length === 3);
    for (const [key, item] of items) {
      const asset = inventory.get(key);
      requireMatch(asset?.enabled === true && asset.cart === b.name && text(asset.name) === item.name &&
        asset.capacity === 14 && item.capacity === 14 && item.out === 0 && item.returned === 0);
    }
    requireMatch(!Object.hasOwn(b, 'notifyV2') && b.notice?.whatsapp !== 'Queued');
  }
  for (const b of all.values()) {
    if (!Object.hasOwn(b, 'sourceBookingId')) requireMatch(['Cancelled', 'Returned'].includes(b.status));
    requireMatch(Array.isArray(b.items) && b.items.length && b.items.every(i =>
      Number.isInteger(i.out) && i.out >= 0 && i.out === i.returned));
  }
  requireMatch(Array.isArray(v2.queuedBookingIds) && !v2.queuedBookingIds.length);
}

export function reconcile(input) {
  const failures = [];
  function check(name, fn) {
    try { fn(input.legacy, input.v2); } catch { failures.push(name); }
  }
  check('bookings, inventory, custody and replay', matchBookings);
  check('legacy custody', a => {
    for (const rows of [a.sessions, a.trolleys]) requireMatch(Array.isArray(rows) && rows.length === 0);
  });
  check('administrator access', (a, b) => {
    const left = index(a.admins, email), right = index(b.admins, email);
    requireMatch(left.size === 6 && right.size === left.size);
    for (const address of left.keys()) requireMatch(right.has(address));
  });
  check('legacy event archive', (a, b) => {
    const left = index(a.events), right = index(b.events);
    requireMatch(left.size === 168 && right.size === left.size);
    for (const [id, row] of left) requireMatch(typeof row.digest === 'string' &&
      /^[a-f0-9]{64}$/.test(row.digest) && row.digest === right.get(id)?.digest);
  });
  return { ok: !failures.length, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  try { result = reconcile(JSON.parse(readFileSync(0, 'utf8'))); }
  catch { result = { ok: false, failures: ['invalid input'] }; }
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
