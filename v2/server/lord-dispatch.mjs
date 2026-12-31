// A LORD alarm inspects live D1 records. It cannot book, cancel or return equipment.
// Claims are durable before provider I/O. An interrupted claim is never replayed.
import { lordRelayReady } from './lord-relay.mjs';
import { contacts } from './wa.mjs';
import { noticeDirectory } from './wa-roster.mjs';
import { mergeTemplates, renderTemplate } from './wa-catalog.mjs';
import { ready, submit } from './wa-provider.mjs';
import { lordMessages, lordTemplateReady } from './lord-messaging.mjs';

const minute = 60000;
const day = 1440 * minute;
const enabled = (flag) => flag === true || flag === 'true';
const first = (sql, query, ...params) => [...sql.exec(query, ...params)][0];

// A partially configured test must never fall through to school-wide delivery.
function trial(env) {
  if (!['LORD_UAT_ONLY', 'LORD_UAT_EMAIL', 'LORD_UAT_MARKER'].some((k) => env[k] != null)) return null;
  const email = String(env.LORD_UAT_EMAIL || '').trim().toLowerCase(), marker = env.LORD_UAT_MARKER;
  const valid = enabled(env.LORD_UAT_ONLY) && /^[a-z0-9][a-z0-9._+-]*@gsps\.edu\.sg$/.test(email) &&
    typeof marker === 'string' && /^LORD-UAT-[A-Za-z0-9_-]{6,64}$/.test(marker);
  return { valid, email, marker };
}

export function lordChannels({ env, sql }) {
  const test = trial(env);
  const whatsapp = (test ? test.valid : enabled(env.LORD_WHATSAPP_ENABLED)) && enabled(env.LORD_SCHOOL_AGREEMENT) &&
    ready(env) && !!first(sql, 'SELECT enabled FROM wa_settings WHERE id=1')?.enabled;
  const telegram = !test && enabled(env.LORD_TELEGRAM_ENABLED) &&
    /^\d+:[A-Za-z0-9_-]+$/.test(env.LORD_TELEGRAM_BOT_TOKEN || '') &&
    /^-?[1-9]\d*$/.test(env.LORD_TELEGRAM_CHAT_ID || '');
  return { whatsapp, telegram };
}

export function bookingChannels(school, booking, actor) {
  const test = trial(school.env);
  if (!test && !/^LORD-UAT-/i.test(booking.notes)) return lordChannels(school);
  if (!test?.valid || booking.owner !== test.email || actor !== test.email || booking.notes !== test.marker)
    return {};
  return { ...lordChannels(school), uat: test.marker };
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
  sql.exec('CREATE TABLE IF NOT EXISTS lord_uat_claims(marker TEXT PRIMARY KEY,booking TEXT NOT NULL)');
  initialised.add(sql);
}

const receiptKey = (id) => 'lord:' + id + ':whatsapp:bookingSuccess';
const edition = b => b.notificationRevision ? ':edit:'+b.notificationRevision : '';
const followups = env => enabled(env.LORD_FOLLOWUPS_APPROVED) && enabled(env.LORD_DECLARATIONS_READY) && !trial(env);

// Load the potentially large contact list and catalogue at most once per view.
// Never infer provider acceptance from environment flags or catalogue presence.
export function receiptCheck(school) {
  let resolve, templates;
  return (owner) => {
    templates ??= catalogue(school.sql);
    if (!templates.some((row) => lordTemplateReady(row, 'bookingSuccess')))
      return 'Blocked · Check WhatsApp connection and booking template';
    resolve ??= noticeDirectory(contacts(school.sql));
    return resolve(owner, true) ? 'Queued' : 'Blocked · Check active contact and unique mobile';
  };
}

export function lordStatus(school, b, now = Date.now(), check = receiptCheck(school)) {
  const initial = b.notice?.whatsapp;
  if (b.notifyV2?.whatsapp !== true) return initial || 'Skipped';
  const { sql, env } = school;
  setup(sql);
  const result = first(sql, 'SELECT status FROM lord_sends WHERE id=?', receiptKey(b.id)+edition(b));
  if (result) return result.status;
  if (initial && initial !== 'Queued') return initial;
  if (!['Booked', 'Collected'].includes(b.status)) return 'Skipped';
  const test = trial(env);
  if (!permitted(test, b)) return 'Blocked · Outside active test';
  if (test && first(sql, 'SELECT booking FROM lord_uat_claims WHERE marker=?', test.marker))
    return 'Blocked · Test already claimed';
  if (!lordChannels(school).whatsapp) return 'WhatsApp disabled';
  if (!enabled(env.LORD_V2_LINKS_READY)) return 'V2 booking links unavailable';
  const expiry = Math.min(Date.parse(b.updatedAt || b.createdAt) + day, Date.parse(b.date + 'T' + b.to + ':00+08:00'));
  return now < expiry ? check(b.owner) : 'Booking confirmation expired';
}

// OVERLORD administrators see configuration and aggregate outcomes, never
// credentials, contact addresses, Drive IDs, file contents or provider bodies.
export function lordReadiness(school, summary) {
  const { env, sql } = school;
  const channels = lordChannels(school);
  const templates = catalogue(sql);
  const approved = (kind) => templates.some((t) => lordTemplateReady(t, kind));
  const test = trial(env);
  const whatsapp = test && !test.valid ? 'Incomplete test configuration'
    : !test && !enabled(env.LORD_WHATSAPP_ENABLED) ? 'Disabled'
    : !enabled(env.LORD_SCHOOL_AGREEMENT) ? 'School agreement missing'
    : !ready(env) ? 'Sender credential missing'
    : !channels.whatsapp ? 'School sender disabled'
    : !templates.length ? 'Check connection and refresh templates' : 'Configured';
  const links = enabled(env.LORD_V2_LINKS_READY);
  const templateStatus = (kind) => !approved(kind) ? 'Approved template unavailable'
    : kind !== 'overdue' && !links ? 'Booking links disabled' : 'Configured';
  const relay = !env.LORD_SCRIPT_AUDIENCE || !env.LORD_SCRIPT_EMAIL ? 'Not configured'
    : lordRelayReady(env) ? 'Configured' : 'Check relay identity';
  const counts = (type) => {
    const totals = [0, 0, 0, 0];
    for (const row of summary) if (row.type === type) totals[row.pending]++;
    return totals[0] + ' complete, ' + totals[1] + ' pending, ' + totals[2] + ' cancelled, ' + totals[3] + ' for review';
  };
  return [
    ['WhatsApp', test ? 'Isolated receipt test · ' + whatsapp : whatsapp],
    ...(whatsapp === 'Configured' ? [
      ['Booking receipt', templateStatus('bookingSuccess')],
      ...(!test ? [
        ['Collection reminder', templateStatus('collectReminder')],
        ['Return reminder', templateStatus('returnReminder')],
        ['Overdue alert', templateStatus('overdue')],
      ] : []),
    ] : []),
    ['Missing photo followups', followups(env) ? templateStatus('collectionFollowup')+' / '+templateStatus('returnFollowup') : 'Disabled pending approval'],
    ['Ad hoc return reminders', enabled(env.LORD_ADHOC_LINKS_READY) && links && channels.whatsapp ? 'Covered by daily relief duty agreement' : 'Disabled'],
    ['Evening closure', enabled(env.LORD_EVENING_CLOSE) && !test ? '18:00 Singapore time' : 'Disabled'],
    ['Telegram', test ? 'Disabled during receipt test' : channels.telegram ? 'Configured' : enabled(env.LORD_TELEGRAM_ENABLED) ? 'Check bot and chat settings' : 'Disabled'],
    ['Email and photo relay', relay],
    ['Email by booking', counts('mail')],
    ['Photos by booking', counts('photo')],
  ];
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
    test: trial(env),
    channels, templates: channels.whatsapp ? catalogue(sql) : [], contacts: contacts(sql), admins: admins.map((a) => a.email),
    schoolAgreement: channels.whatsapp, teacherEnabled: enabled(env.LORD_V2_LINKS_READY),
    followupsApproved: followups(env),
  };
}

function permitted(test, booking) {
  if (!test) return !booking.notifyV2?.uat;
  return test.valid && booking.notifyV2?.uat === test.marker &&
    booking.notes === test.marker && booking.owner === test.email;
}

function targets(settings, booking, now) {
  if (!permitted(settings.test, booking)) return [];
  return lordMessages({
    ...settings, now, booking: { ...booking, notifyV2: {
      reliefDay: booking.notifyV2?.reliefDay,
      whatsapp: settings.channels.whatsapp && booking.notifyV2?.whatsapp === true,
      telegram: settings.channels.telegram && booking.notifyV2?.telegram === true,
    } },
  }).filter((job) => {
    if (settings.test && (job.channel !== 'whatsapp' || job.kind !== 'bookingSuccess' ||
      job.recipient !== settings.test.email || booking.notice?.whatsapp !== 'Queued')) return false;
    return job.kind !== 'bookingSuccess' || !booking.notice?.whatsapp || booking.notice.whatsapp === 'Queued';
  });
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

const key = (booking, job) => (job.kind === 'bookingSuccess' ? receiptKey(booking.id) : job.key)+edition(booking);
async function reminderContext(school,settings,b) {
  if (settings.test || !settings.channels.whatsapp || !enabled(school.env.LORD_ADHOC_LINKS_READY)
      || b.notifyV2?.reliefDay !== b.date || b.collectedBy!=='Ad hoc' || b.status!=='Collected') return settings;
  const relief=await school.env.EQUIPMENT.prepare(
    "SELECT name,mobile FROM lord_adhoc WHERE booking=? AND action='collect'"
  ).bind(b.id).first();
  return {...settings,relief};
}
async function sendOnce(school, booking, job, templates, send, now) {
  const { env, sql } = school;
  const template = job.channel === 'whatsapp' ? compiled(templates, job) : null;
  if (!template && job.channel === 'whatsapp') return false;
  const id = key(booking, job);
  if (booking.notifyV2?.uat && !first(sql,
    'INSERT OR IGNORE INTO lord_uat_claims VALUES(?,?) RETURNING marker', booking.notifyV2.uat, booking.id))
    return false;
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
    SELECT id FROM equipment_bookings WHERE COALESCE(json_extract(record,'$.updatedAt'),json_extract(record,'$.createdAt'))>?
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
    for (const job of targets(await reminderContext(school,settings,booking), booking, now)) {
      const id = key(booking, job);
      if (first(sql, 'SELECT id FROM lord_sends WHERE id=?', id)) continue;
      if (job.channel === 'whatsapp' && !compiled(settings.templates, job)) continue;
      if (attempts >= limit || Date.now() - started > 20000) { pending = true; break; }
      // Contact, duty eligibility, custody and booking state can change between sends.
      attempts++;
      const live = await db.prepare("SELECT record FROM equipment_bookings WHERE id=? AND status IN ('Booked','Collected')")
        .bind(row.id).first();
      if (!live) break;
      const current = JSON.parse(live.record);
      const at = now + (Date.now() - started);
      const latest = await reminderContext(school,context(school),current);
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
      reference: ['forceClose','evening'].includes(kind) && /^20\d\d-\d\d-\d\d$/.test(booking)
        ? 'Evening · ' + booking : 'Loan ' + booking.slice(0, 8).toUpperCase(),
      channel: channel === 'telegram' ? 'Telegram' : 'WhatsApp',
      kind, status: row.status, at: row.at,
    };
  });
}

export async function notifyEvening(school,closed,send=fetch,now=Date.now()) {
  if (!closed || trial(school.env) || !enabled(school.env.LORD_EVENING_CLOSE)) return;
  const channels=lordChannels(school);
  if(!channels.telegram && !channels.whatsapp) return;
  setup(school.sql);
  const date=new Date(now+28800000).toISOString().slice(0,10);
  const booking={id:date};
  if(channels.telegram) {
    const job={channel:'telegram',kind:'evening',key:'lord:'+date+':telegram:evening',
      text:'OVERLORD · '+date+'\n'+closed+' open loans closed at the evening check. Physical return is unverified. Check each issue in OVERLORD.'};
    await sendOnce(school,booking,job,[],send,now);
  }
  if(!channels.whatsapp) return;
  const {results}=await school.env.EQUIPMENT.prepare(
    "SELECT json_extract(record,'$.name') AS cart FROM equipment_bookings WHERE json_extract(record,'$.sweepDay')=? ORDER BY id"
  ).bind(date).all();
  const summary=results.map(r=>r.cart).join(', ').replace(/[\s\x00-\x1f]+/g,' ').slice(0,350);
  for(const address of context(school).admins) {
    const fresh=context(school);
    if(!fresh.channels.whatsapp || !fresh.admins.includes(address)) continue;
    const person=noticeDirectory(fresh.contacts)(address,true);
    if(!person) continue;
    const job={channel:'whatsapp',kind:'forceClose',key:'lord:'+date+':whatsapp:forceClose:'+person.id,
      to:person.mobile,fields:{sessions_count:closed,closed_at:new Date(now+28800000).toISOString().slice(0,16).replace('T',' '),
        cart_collector_summary:(summary || 'See OVERLORD')+' · Check collectors in OVERLORD'}};
    await sendOnce(school,booking,job,fresh.templates,send,now);
  }
}
