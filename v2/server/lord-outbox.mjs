import { Problem, uuid } from './classes.mjs';

const lease = 10 * 60000;
export const outboxSchema = [
  `CREATE TABLE IF NOT EXISTS lord_outbox(
    id TEXT PRIMARY KEY, booking TEXT NOT NULL, type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', claimed INTEGER, payload TEXT,
    filename TEXT, sha256 TEXT, fileId TEXT)`,
  'CREATE INDEX IF NOT EXISTS lord_pending ON lord_outbox(status,claimed)',
  'CREATE INDEX IF NOT EXISTS lord_summary ON lord_outbox(booking,type,status,claimed)',
];

export function outboxWrites(db, jobs, operation) {
  return jobs.map(({ booking, type, payload }) =>
    db
      .prepare(
        `INSERT INTO lord_outbox(id,booking,type,payload,filename,sha256)
      SELECT ?,?,?,?,?,? WHERE (SELECT operation FROM equipment_version WHERE id=1)=?`,
      )
      .bind(
        crypto.randomUUID(),
        booking,
        type,
        JSON.stringify(payload),
        payload.filename ?? null,
        payload.sha256 ?? null,
        operation,
      ),
  );
}

// Only aggregate status crosses the private payload boundary. A single ambiguous
// operation takes precedence over outstanding work for the same booking.
export function summaries(db,owner) {
  const scope = owner ? "booking IN (SELECT id FROM equipment_bookings WHERE json_extract(record,'$.owner')=?) AND " : '';
  return db
    .prepare(
      `SELECT booking,type,MAX(CASE
    WHEN status='review' OR (status='claimed' AND claimed<=?) THEN 3 WHEN status='cancelled' THEN 2
    WHEN status='done' THEN 0 ELSE 1 END) AS pending
    FROM lord_outbox o WHERE ${scope}(status!='cancelled' OR NOT EXISTS (SELECT 1 FROM lord_outbox newer WHERE newer.booking=o.booking AND newer.type=o.type AND newer.rowid>o.rowid)) GROUP BY booking,type`,
    )
    .bind(Date.now() - lease,...(owner ? [owner] : []));
}
export function decorate(data, rows) {
  const map = new Map(data.bookings.map((b) => [b.id, b]));
  for (const { booking, type, pending } of rows) {
    const b = map.get(booking);
    if (!b) continue;
    if (type === 'photo') b.proofStatus = ['Stored', 'Pending', 'Cancelled', 'Review'][pending];
    else if (b.notice && b.notice.email === 'Queued')
      b.notice.email = ['Sent', 'Queued', 'Cancelled', 'Review'][pending];
  }
  return data;
}

export function validatedJpeg(jpeg) {
  const invalid = () => new Problem('Choose a JPEG photo of up to 300 KiB.');
  if (typeof jpeg !== 'string' || !jpeg.length || jpeg.length > 409600 || jpeg.length % 4) throw invalid();
  let raw;
  try {
    raw = atob(jpeg);
  } catch {
    throw invalid();
  }
  if (btoa(raw) !== jpeg || !raw.startsWith('\xff\xd8\xff') || !raw.endsWith('\xff\xd9')) throw invalid();
  // Check the JPEG segment boundaries, frame size and scan before queueing.
  let frame = false,
    scan = false;
  for (let i = 2; i < raw.length - 2;) {
    if (raw.charCodeAt(i++) !== 255) throw invalid();
    while (raw.charCodeAt(i) === 255) i++;
    const marker = raw.charCodeAt(i++);
    const size = raw.charCodeAt(i) * 256 + raw.charCodeAt(i + 1);
    if (!Number.isInteger(size) || size < 2 || i + size > raw.length - 2) throw invalid();
    if ([192, 193, 194].includes(marker)) {
      if (
        size < 11 ||
        !(raw.charCodeAt(i + 3) || raw.charCodeAt(i + 4)) ||
        !(raw.charCodeAt(i + 5) || raw.charCodeAt(i + 6))
      )
        throw invalid();
      frame = true;
    }
    if (marker === 218) {
      scan = frame && size >= 8 && i + size < raw.length - 2;
      break;
    }
    i += size;
  }
  if (!scan) throw invalid();
  return raw;
}

async function digest(jpeg) {
  const bytes = Uint8Array.from(validatedJpeg(jpeg), (c) => c.charCodeAt(0));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function photoJobs(command, booking, event) {
  const returning = command.action==='return';
  const required = booking.items.filter(item => Number(command[item.id]) > 0 ||
    (returning && item.out > item.returned));
  for (const key of ['styluses','headphones']) {
    if (command.accessories?.[key]>0) required.push({id:key,name:key});
  }
  const proofs = command.proofs;
  const problem = () => new Problem('Attach one photo per device group with a positive quantity, up to 22.');
  if (!Array.isArray(proofs) || !required.length || required.length > 22 || proofs.length !== required.length)
    throw problem();
  const session = 'LORD-' + booking.id.replaceAll('-', '').slice(0, 12).toUpperCase();
  const phase = command.action === 'collect' ? 'loan' : 'return';
  const stamp = new Date(Date.parse(event.at) + 8 * 3600000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace('T', '-');
  const jobs = [];
  for (const item of required) {
    const proof = proofs.find((p) => p?.slot === item.id);
    if (!proof) throw problem();
    const jpeg = proof.jpeg,
      sha256 = await digest(jpeg);
    const name = item.name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
    const filename =
      [session, phase, booking.items.includes(item) ? booking.items.indexOf(item)+1 : item.id, name, stamp, event.id.slice(0, 8).toUpperCase()].join(
        '_',
      ) + '.jpg';
    jobs.push({ booking: booking.id, type: 'photo', payload: { session, filename, jpeg, sha256 } });
  }
  return jobs;
}

export async function relay(db, body) {
  if (!db) throw new Problem('Equipment database unavailable.', 503);
  const { op, id, status, fileId } = body || {};
  if (op !== 'claim' && !(op === 'ack' && uuid(id) && ['done', 'review'].includes(status)))
    throw new Problem('Invalid relay operation.');
  const now = Date.now();
  const setup = outboxSchema.map((s) => db.prepare(s));
  // A lost acknowledgement can mean a successful provider call. Never retry
  // that side effect automatically, even after the lease has expired.
  setup.push(
    db
      .prepare("UPDATE lord_outbox SET status='review' WHERE status='claimed' AND claimed<=?")
      .bind(now - lease),
  );
  if (op === 'claim') {
    const result = await db.batch([
      ...setup,
      db
        .prepare(
          `UPDATE lord_outbox SET status='claimed',claimed=?
      WHERE id=(SELECT id FROM lord_outbox WHERE status='queued' ORDER BY rowid LIMIT 1)
      AND status='queued' RETURNING id,type,payload`,
        )
        .bind(now),
    ]);
    const row = result.at(-1).results[0];
    return { job: row ? { id: row.id, type: row.type, ...JSON.parse(row.payload) } : null };
  }
  const file =
    status === 'done' && typeof fileId === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(fileId) ? fileId : null;
  const results = await db.batch([
    ...setup,
    db
      .prepare(
        `UPDATE lord_outbox SET status=?,
    fileId=CASE WHEN type='photo' THEN ? ELSE NULL END,
    payload=CASE WHEN ?='done' THEN NULL ELSE payload END
    WHERE id=? AND status='claimed' AND (type='mail' OR ?='review' OR ? IS NOT NULL)`,
      )
      .bind(status, file, status, id, status, file),
    db.prepare('SELECT type,status,fileId FROM lord_outbox WHERE id=?').bind(id),
  ]);
  const row = results.at(-1).results[0];
  if (row?.status !== status || (row.type === 'photo' && status === 'done' && (!file || row.fileId !== file)))
    throw new Problem('Unknown, incomplete or conflicting acknowledgement.', 409);
  return { ok: true };
}
