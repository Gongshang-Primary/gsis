// A LORD alarm inspects live D1 records. It cannot book, cancel or return equipment.
// Claims are durable before provider I/O. An interrupted claim is never replayed.
import { contacts } from './wa.mjs';
import { mergeTemplates, renderTemplate } from './wa-catalog.mjs';
import { ready, submit } from './wa-provider.mjs';
import { lordMessages, lordTemplateReady } from './lord-messaging.mjs';

const minute = 60000;
const day = 1440 * minute;
const enabled = (flag) => flag === true || flag === 'true';
const first = (sql, query, ...params) => [...sql.exec(query, ...params)][0];

export function lordChannels({ env, sql }) {
  const whatsapp = enabled(env.LORD_WHATSAPP_ENABLED) && enabled(env.LORD_SCHOOL_AGREEMENT) &&
    ready(env) && !!first(sql, 'SELECT enabled FROM wa_settings WHERE id=1')?.enabled;
  const telegram = enabled(env.LORD_TELEGRAM_ENABLED) &&
    /^\d+:[A-Za-z0-9_-]+$/.test(env.LORD_TELEGRAM_BOT_TOKEN || '') &&
    /^-?[1-9]\d*$/.test(env.LORD_TELEGRAM_CHAT_ID || '');
  return { whatsapp, telegram };
}

export function nextLordAlarm(school, now = Date.now()) {
  if (!school.env.EQUIPMENT) return Infinity;
  const { whatsapp, telegram } = lordChannels(school);
  if (!whatsapp && !telegram) return Infinity;
  const step = whatsapp ? minute : 5 * minute;
  return now - now % step + step + 1000;
}

const initialised = new WeakSet();
function setup(sql) {
  if (initialised.has(sql)) return;
  sql.exec(`CREATE TABLE IF NOT EXISTS lord_sends (
    id TEXT PRIMARY KEY, status TEXT NOT NULL, at INTEGER NOT NULL, receipt TEXT)`);
  sql.exec('CREATE TABLE IF NOT EXISTS lord_scan(id INTEGER PRIMARY KEY,tick INTEGER,cursor TEXT)');
  initialised.add(sql);
}

const receiptKey = (id) => 'lord:' + id + ':whatsapp:bookingSuccess';
export function lordStatus(school, b, now = Date.now()) {
  const initial = b.notice?.whatsapp;
  if (b.notifyV2?.whatsapp !== true) return initial || 'Skipped';
  const { sql, env } = school;
  setup(sql);
  const result = first(sql, 'SELECT status FROM lord_sends WHERE id=?', receiptKey(b.id));
  if (result) return result.status;
  if (initial && initial !== 'Queued') return initial;
  if (!['Booked', 'Collected'].includes(b.status)) return 'Skipped';
  if (!lordChannels(school).whatsapp) return 'WhatsApp disabled';
  if (!enabled(env.LORD_V2_LINKS_READY)) return 'V2 booking links unavailable';
  const expiry = Math.min(Date.parse(b.createdAt) + day, Date.parse(b.date + 'T' + b.to + ':00+08:00'));
  return now < expiry ? 'Queued' : 'Booking confirmation expired';
}

async function telegramSend(env, text, send) {
  const response = await send('https://api.telegram.org/bot' + env.LORD_TELEGRAM_BOT_TOKEN + '/sendMessage', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.LORD_TELEGRAM_CHAT_ID, text, link_preview_options: { is_disabled: true },
    }),
  });
  const body = await response.json();
  if (response.ok && body?.ok === true && Number.isSafeInteger(body.result?.message_id))
    return { status: 'accepted', receipt: String(body.result.message_id) };
  if (response.status >= 400 && response.status < 500 && response.status !== 408 && body?.ok === false)
    return { status: 'rejected' };
  return { status: 'uncertain' };
}

function context(school) {
  const { env, sql } = school;
  const admins = [...sql.exec("SELECT email FROM module_members WHERE module='overlord' AND role='admin'")];
  const channels = lordChannels(school);
  return {
    channels, templates: channels.whatsapp ? catalogue(sql) : [], contacts: contacts(sql), admins: admins.map((a) => a.email),
    schoolAgreement: channels.whatsapp, teacherEnabled: enabled(env.LORD_V2_LINKS_READY),
    followupsApproved: enabled(env.LORD_FOLLOWUPS_APPROVED),
  };
}

function targets(settings, booking, now) {
  return lordMessages({
    ...settings, now, booking: { ...booking, notifyV2: {
      whatsapp: settings.channels.whatsapp && booking.notifyV2?.whatsapp === true,
      telegram: settings.channels.telegram && booking.notifyV2?.telegram === true,
    } },
  }).filter((job) => job.kind !== 'bookingSuccess' ||
    !booking.notice?.whatsapp || booking.notice.whatsapp === 'Queued');
}

function catalogue(sql) {
  // Never fall back to the bundled examples when the saved Meta listing is absent.
  const settings = first(sql, `SELECT catalog FROM wa_settings s JOIN wa_connection c ON c.id=s.id
    WHERE s.id=1 AND s.enabled=1 AND c.checkedAt>0 AND coalesce(c.problem,'')=''`);
  if (!settings?.catalog) return [];
  try {
    const rows = JSON.parse(settings.catalog);
    return Array.isArray(rows) ? mergeTemplates(rows) : [];
  } catch {
    return [];
  }
}

function compiled(templates, job) {
  try {
    const template = templates.find((row) => lordTemplateReady(row, job.kind));
    return template ? renderTemplate(template, job.fields) : null;
  } catch {
    return null;
  }
}

const key = (booking, job) => job.kind === 'bookingSuccess' ? receiptKey(booking.id) : job.key;
async function sendOnce(school, booking, job, templates, send, now) {
  const { env, sql } = school;
  const template = job.channel === 'whatsapp' ? compiled(templates, job) : null;
  if (!template && job.channel === 'whatsapp') return false;
  const id = key(booking, job);
  const claim = first(sql, "INSERT OR IGNORE INTO lord_sends VALUES(?,'Review',?,NULL) RETURNING id", id, now);
  if (!claim) return false;
  let result;
  try {
    result = template ? await submit(env, job.to, template, send) : await telegramSend(env, job.text, send);
  } catch {
    // An interrupted request can have succeeded. Never persist a URL or provider error.
    return true;
  }
  const status = result.status === 'accepted' ? 'Accepted' : result.status === 'rejected' ? 'Rejected' : 'Review';
  sql.exec('UPDATE lord_sends SET status=?,receipt=? WHERE id=?', status, result.receipt ?? null, id);
  return true;
}

const pageSize = 64;
const limit = 12;
export async function dispatchLord(school, send = fetch, now = Date.now()) {
  if (!Number.isFinite(nextLordAlarm(school, now))) return;
  const { sql, env } = school;
  const db = env.EQUIPMENT;
  setup(sql);
  const tick = Math.floor(now / minute);
  const state = first(sql, 'SELECT tick,cursor FROM lord_scan WHERE id=1');
  if (state?.tick >= tick) return;
  const cursor = state?.cursor || '';
  sql.exec('INSERT OR REPLACE INTO lord_scan VALUES(1,?,?)', tick, cursor);
  const since = new Date(now - day).toISOString();
  const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const yesterday = new Date(now + 8 * 3600000 - day).toISOString().slice(0, 10);
  // Include future bookings created today. Timers depend on the Singapore
  // booking day. An untagged historical record never enters the candidate set.
  const { results } = await db.prepare(`WITH due AS (
    SELECT id FROM equipment_bookings WHERE day BETWEEN ? AND ? AND status IN ('Booked','Collected')
      AND json_extract(record,'$.notifyV2') IS NOT NULL AND id>?
    UNION
    SELECT id FROM equipment_bookings WHERE json_extract(record,'$.createdAt')>?
      AND status IN ('Booked','Collected') AND json_extract(record,'$.notifyV2') IS NOT NULL AND id>?
    ORDER BY id LIMIT ?
  ) SELECT e.id,e.record FROM due JOIN equipment_bookings e ON e.id=due.id ORDER BY e.id`)
    .bind(yesterday, today, cursor, since, cursor, pageSize + 1).all();
  if (!results.length && !cursor) return;
  const settings = context(school);
  let attempts = 0, last = '', pending = results.length > pageSize;
  const started = Date.now();
  for (const row of results.slice(0, pageSize)) {
    const booking = JSON.parse(row.record);
    for (const job of targets(settings, booking, now)) {
      const id = key(booking, job);
      if (first(sql, 'SELECT id FROM lord_sends WHERE id=?', id)) continue;
      if (job.channel === 'whatsapp' && !compiled(settings.templates, job)) continue;
      if (attempts >= limit || Date.now() - started > 20000) { pending = true; break; }
      // Contact, consent, custody and booking state can change between sends.
      attempts++;
      const live = await db.prepare("SELECT record FROM equipment_bookings WHERE id=? AND status IN ('Booked','Collected')")
        .bind(row.id).first();
      if (!live) break;
      const current = JSON.parse(live.record);
      const at = now + (Date.now() - started);
      const latest = context(school);
      const fresh = targets(latest, current, at).find((j) => key(current, j) === id);
      if (fresh) await sendOnce(school, current, fresh, latest.templates, send, at);
    }
    if (attempts >= limit || Date.now() - started > 20000) { pending = true; break; }
    last = row.id;
  }
  sql.exec('UPDATE lord_scan SET cursor=? WHERE id=1 AND tick=?', pending ? last || cursor : '', tick);
}

// Expose a bounded operational history without recipients, provider IDs, message bodies or secrets.
export function lordHistory({ sql }) {
  setup(sql);
  return [...sql.exec('SELECT id,status,at FROM lord_sends ORDER BY rowid DESC LIMIT 100')].map(row => {
    const [, booking, channel, kind] = row.id.split(':');
    return {
      reference: 'Loan ' + booking.slice(0, 8).toUpperCase(),
      channel: channel === 'telegram' ? 'Telegram' : 'WhatsApp',
      kind, status: row.status, at: row.at,
    };
  });
}
