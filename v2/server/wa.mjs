import { Problem, uuid } from './classes.mjs';
import { publishedTeachers } from './contacts-projection.mjs';
import { readRoster, noticeRoster } from './suite-roster-storage.mjs';
import { mergeTemplates, snapshotTemplates, renderTemplate, templateFor } from './wa-catalog.mjs';
import { ready, phone, retrieve, submit } from './wa-provider.mjs';
import { rosterNotices, noticeDirectory } from './wa-roster.mjs';
import { venueNotices } from './wa-venues.mjs';

const minute = 60000,
  day = 1440 * minute;
const singapore = (at) => new Date(at + 480 * minute).toISOString().slice(0, 10);
const masked = (n) => '•••• ' + n.slice(-4);
const latest = (data, date) => data.archive?.findLast((x) => x.date === date)?.id;
const first = (sql, q, ...args) => [...sql.exec(q, ...args)][0];
const config = (sql) => first(sql, 'SELECT enabled,updatedAt FROM wa_settings WHERE id=1');
const catalogue = (sql) => {
  const rows = first(sql, 'SELECT catalog FROM wa_settings WHERE id=1').catalog;
  return rows ? mergeTemplates(JSON.parse(rows)) : snapshotTemplates;
};
export function setupDispatch(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_settings(id INTEGER PRIMARY KEY,enabled INTEGER,updatedAt INTEGER,catalog TEXT)',
  );
  sql.exec('INSERT OR IGNORE INTO wa_settings VALUES(1,0,0,NULL)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_ack(publication TEXT,staff TEXT,at INTEGER,PRIMARY KEY(publication,staff))',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_jobs(id TEXT PRIMARY KEY,at INTEGER,actor TEXT,name TEXT,recipient TEXT,status TEXT,detail TEXT,due INTEGER,payload TEXT,receipt TEXT)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS wa_due ON wa_jobs(status,due)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_history ON wa_jobs(at)');
}
function contacts(sql) {
  const names = new Map(publishedTeachers({ sql }).map((t) => [t.staffId, t.ttbName]));
  const rows = [];
  for (const { staff, data } of sql.exec('SELECT staff,data FROM contact_profiles')) {
    const { directoryName, email, mobile } = JSON.parse(data);
    const name = names.get(staff) || directoryName;
    if (name) rows.push({ id: staff, name, email, mobile });
  }
  return rows;
}
export function ownDuties(sql, data, email) {
  const result = {};
  if (!data.archive?.length) return result;
  const matches = contacts(sql).filter((c) => c.email === email);
  if (matches.length !== 1) return result;
  const id = matches[0].id;
  for (const [date, rows] of Object.entries(data.published || {})) {
    const publication = latest(data, date);
    if (!data.visibility?.[date] || !publication) continue;
    const periods = rows
      .filter((r) => r.coverStaffId === id)
      .map(({ period, className, subject, venue }) => ({
        period,
        className,
        subject,
        venue,
      }));
    if (periods.length)
      result[date] = {
        publication,
        periods,
        acknowledged: acked(sql, publication, id),
      };
  }
  return result;
}
const acked = (sql, publication, id) =>
  !!first(sql, 'SELECT 1 FROM wa_ack WHERE publication=? AND staff=?', publication, id);
function acknowledge(sql, email, body) {
  const data = readRoster(sql);
  const duty = ownDuties(sql, data, email)[body.date];
  if (!uuid(body.publication) || body.publication !== duty?.publication)
    throw new Problem('Refresh and review your current published duties.', 409);
  const staff = contacts(sql).find((c) => c.email === email).id;
  sql.exec('INSERT OR IGNORE INTO wa_ack VALUES(?,?,?)', body.publication, staff, Date.now());
  return { acknowledged: true };
}
function log(sql, id, actor, name, recipient, status, detail = '', due = null, payload = null) {
  sql.exec(
    'INSERT OR IGNORE INTO wa_jobs VALUES(?,?,?,?,?,?,?,?,?,NULL)',
    id,
    Date.now(),
    actor,
    name,
    recipient,
    status,
    detail,
    due,
    payload,
  );
}
function finish(sql, id, { status, detail, receipt }) {
  sql.exec(
    'UPDATE wa_jobs SET status=?,detail=?,receipt=?,payload=NULL WHERE id=?',
    status,
    detail,
    receipt || null,
    id,
  );
  return { status, detail };
}
function report(sql, env) {
  const { enabled, updatedAt } = config(sql);
  return {
    enabled: !!enabled,
    updatedAt,
    ready: ready(env),
    templates: catalogue(sql),
    history: [
      ...sql.exec(
        'SELECT at,actor,name,recipient,status,detail FROM wa_jobs ORDER BY at DESC,rowid DESC LIMIT 100',
      ),
    ],
  };
}
function recover(sql, now) {
  sql.exec(
    "UPDATE wa_jobs SET status='uncertain',detail='Interrupted. Check Meta before sending again.',payload=NULL WHERE status='sending' AND at<?",
    now - minute,
  );
  sql.exec(
    "DELETE FROM wa_jobs WHERE at<? AND status NOT IN ('queued','sending','enabled','disabled')",
    now - 90 * day,
  );
}
export async function whatsapp(school, user, body, send = fetch) {
  const { sql, env, suite } = school;
  const { role, email } = user;
  if (!body || body.expectedActor !== email || !role || suite.role('roster', email) !== role)
    throw new Problem('Access changed.', 403);
  const op = body.operation;
  if (op === 'ack') return acknowledge(sql, email, body);
  if (!['admin', 'power'].includes(role))
    throw new Problem('Roster Administrator or Power User required.', 403);
  const now = Date.now();
  recover(sql, now);
  if (op === 'state') return report(sql, env);
  if (op === 'configure') {
    if (role !== 'admin' || typeof body.enabled !== 'boolean')
      throw new Problem('Administrator required.', 403);
    if (body.enabled && !ready(env)) throw new Problem('Configure the WhatsApp credential first.');
    school.ctx.storage.transactionSync(() => {
      sql.exec('UPDATE wa_settings SET enabled=? WHERE id=1', Number(body.enabled));
      if (!body.enabled)
        sql.exec(
          "UPDATE wa_jobs SET status='cancelled',detail='Automatic dispatch disabled.',payload=NULL WHERE status='queued'",
        );
      log(sql, crypto.randomUUID(), email, 'Automatic dispatch', '', body.enabled ? 'enabled' : 'disabled');
    });
    await school.scheduleExpiry();
    return report(sql, env);
  }
  if (!ready(env)) throw new Problem('WhatsApp sending credential is missing.', 503);
  if (op === 'refresh') {
    const rows = await retrieve(env, send);
    if (suite.role('roster', email) !== role) throw new Problem('Access changed.', 403);
    sql.exec(
      'UPDATE wa_settings SET updatedAt=?,catalog=? WHERE id=1 AND updatedAt<=?',
      now,
      JSON.stringify(rows),
      now,
    );
    return report(sql, env);
  }
  if (op !== 'test' || !uuid(body.requestId)) throw new Problem('Invalid WhatsApp operation.');
  const id = 'test:' + email + ':' + body.requestId;
  const prior = first(sql, 'SELECT status,detail FROM wa_jobs WHERE id=?', id);
  if (prior) return prior;
  if (body.updatedAt !== config(sql).updatedAt)
    throw new Problem('Templates changed. Refresh and review the message again.', 409);
  if (
    first(
      sql,
      "SELECT COUNT(*) AS n FROM wa_jobs WHERE actor=? AND at>? AND id LIKE 'test:%'",
      email,
      now - minute,
    ).n >= 10
  )
    throw new Problem('Wait one minute before sending more tests.', 429);
  const to = phone(body.mobile);
  const row = catalogue(sql).find((t) => t.name === body.name && t.language === body.language);
  let template;
  try {
    template = renderTemplate(row, body.fields || {});
  } catch (e) {
    throw new Problem(e.message);
  }
  log(sql, id, email, row.name, masked(to), 'sending', 'Waiting for Meta.');
  return finish(sql, id, await submit(env, to, template, send));
}

const forTeacher = new Set([
  'mutual_override',
  'relief_assignment',
  'relief_updated',
  'relief_urgent',
  'relief_reminder',
]);
function enqueue(sql, jobs, data, actor) {
  for (const job of jobs) {
    const { key, date, templateKey, recipient, bookingId } = job;
    if (bookingId) job.booking = data.bookings.find((b) => b.id === bookingId);
    else if (forTeacher.has(templateKey) || job.ackStaffId) job.publication = latest(data, date);
    log(
      sql,
      key,
      actor,
      templateKey,
      masked(recipient.mobile),
      'queued',
      date,
      job.dueAt,
      JSON.stringify(job),
    );
  }
}
function blocked(sql, actor) {
  return ({ date, templateKey, id, reason, bookingId }) => {
    log(
      sql,
      JSON.stringify(['blocked', date, templateKey, id, bookingId, reason]),
      actor,
      templateKey,
      '',
      'blocked',
      date + ' · ' + reason,
    );
  };
}
function managers(sql) {
  return [
    ...sql.exec("SELECT email FROM module_members WHERE module='venues' AND role IN ('admin','power')"),
  ].map((m) => m.email);
}
// Run in the same transaction as the source edit. Pending records are rechecked on dequeue.
export function changeNotices(sql, module, data, previous, actor, revision, now = Date.now()) {
  if (!['roster', 'venues'].includes(module) || !config(sql).enabled) return;
  const common = {
    data,
    previous,
    now,
    contacts: contacts(sql),
    onBlocked: blocked(sql, actor),
  };
  if (module === 'venues') {
    enqueue(sql, venueNotices({ ...common, revision, managerEmails: managers(sql) }), data, actor);
    return;
  }
  for (const date of Object.keys(data.days || {})) {
    if (date < singapore(now)) continue;
    if (
      JSON.stringify(data.days[date]) === JSON.stringify(previous.days?.[date]) &&
      data.visibility?.[date] === previous.visibility?.[date] &&
      latest(data, date) === latest(previous, date)
    )
      continue;
    enqueue(sql, rosterNotices({ ...common, date, mode: 'diff' }), data, actor);
  }
}
function timedNotices(sql, now) {
  const today = singapore(now);
  const data = noticeRoster(sql, today, singapore(now + 7 * day));
  const nextSchoolDay = Object.keys(data.days || {})
    .filter((d) => d > today && d <= singapore(now + 7 * day))
    .sort()[0];
  for (const date of [today, nextSchoolDay]) {
    if (!date || !data.days?.[date]) continue;
    const id = latest(data, date);
    const acks = id ? [...sql.exec('SELECT staff FROM wa_ack WHERE publication=?', id)] : [];
    const acknowledgements = {
      [id]: Object.fromEntries(acks.map((r) => [r.staff, true])),
    };
    const jobs = rosterNotices({
      mode: 'scheduled',
      date,
      nextSchoolDay,
      now,
      data,
      acknowledgements,
      contacts: contacts(sql),
      onBlocked: blocked(sql, 'Roster'),
    });
    enqueue(sql, jobs, data, 'Roster');
  }
}
function valid(sql, job, now) {
  if (now >= job.expiresAt) return false;
  const { recipient, bookingId, date, publication, ackStaffId } = job;
  const current = noticeDirectory(contacts(sql))(recipient.id);
  if (
    !current ||
    current.mobile !== recipient.mobile ||
    current.email !== recipient.email ||
    current.name !== recipient.name
  )
    return false;
  if (bookingId) {
    const saved = first(sql, "SELECT data FROM suite_documents WHERE module='venues'");
    const b = saved && JSON.parse(saved.data).bookings.find((b) => b.id === bookingId);
    return (
      b &&
      JSON.stringify(b) === JSON.stringify(job.booking) &&
      (b.owner === current.email || (b.status === 'Pending' && managers(sql).includes(current.email)))
    );
  }
  const data = noticeRoster(sql, date, date, true);
  if (publication && (!data.visibility?.[date] || latest(data, date) !== publication)) return false;
  if (ackStaffId && acked(sql, publication, ackStaffId)) return false;
  if (forTeacher.has(job.templateKey)) return !!publication;
  return data.onDuty?.[date]?.includes(current.email);
}
export function nextDispatch(sql, env, now = Date.now()) {
  if (!ready(env) || !config(sql).enabled) return Infinity;
  const due = first(sql, "SELECT MIN(due) AS due FROM wa_jobs WHERE status='queued'").due;
  return Math.min(due === null ? Infinity : Math.max(now + 150, due), now - (now % minute) + minute + 1000);
}
// The Durable Object also owns editing locks. Only one minute tick and a bounded batch per wake.
export async function dispatch(school, send = fetch, now = Date.now()) {
  const { sql, env } = school;
  if (!ready(env) || !config(sql).enabled) return;
  const tick = Math.floor(now / minute);
  if (school.lastNoticeTick !== tick) {
    school.lastNoticeTick = tick;
    if (tick % 60 === 0) recover(sql, now);
    timedNotices(sql, now);
  }
  const rows = [
    ...sql.exec("SELECT id FROM wa_jobs WHERE status='queued' AND due<=? ORDER BY due,rowid LIMIT 12", now),
  ];
  if (!rows.length) return;
  const catalog = catalogue(sql);
  const process = async () => {
    while (rows.length && config(sql).enabled) {
      const { id } = rows.shift();
      const row = first(sql, "SELECT payload FROM wa_jobs WHERE id=? AND status='queued'", id);
      if (!row) continue;
      const job = JSON.parse(row.payload);
      if (!valid(sql, job, Date.now())) {
        finish(sql, id, {
          status: 'cancelled',
          detail: 'Expired or superseded. Check current recipients, visibility and acknowledgements.',
        });
        continue;
      }
      let template;
      try {
        template = templateFor(job.templateKey, job.fields, catalog);
      } catch (e) {
        finish(sql, id, { status: 'blocked', detail: e.message });
        continue;
      }
      // The output gate persists the claim before a network request can leave the Worker.
      sql.exec(
        "UPDATE wa_jobs SET status='sending',at=?,name=?,payload=NULL WHERE id=?",
        Date.now(),
        template.name,
        id,
      );
      finish(sql, id, await submit(env, job.recipient.mobile, template, send));
    }
  };
  await Promise.all(Array.from({ length: 4 }, process));
}
