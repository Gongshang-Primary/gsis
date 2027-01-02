import { Problem, string, uuid } from './classes.mjs';
import { graph, account, sender, ready, options, retrieve, submit, submitText, uncertain } from './wa-provider.mjs';
import { mergeTemplates, renderTemplate } from './wa-catalog.mjs';
import { catalogue } from './wa.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';

const day = 86400000;
const first = (sql, q, ...args) => [...sql.exec(q, ...args)][0];
const digits = (n) => typeof n === 'string' && /^[1-9]\d{7,14}$/.test(n);
const configured = (env) => !!(env.WHATSAPP_APP_SECRET?.trim() && env.WHATSAPP_VERIFY_TOKEN?.trim());
const bytes = (value) => new TextEncoder().encode(value);
const hex = (buffer) => Array.from(new Uint8Array(buffer), (x) => x.toString(16).padStart(2, '0')).join('');

// These tables are deliberately outside the shared Roster document and its exports.
export function setupInbox(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS wa_threads(
    phone TEXT PRIMARY KEY, name TEXT, inboundAt INTEGER, lastId INTEGER,
    seen INTEGER DEFAULT 0, resolved INTEGER DEFAULT 0, assignedTo TEXT DEFAULT '')`);
  sql.exec(`CREATE TABLE IF NOT EXISTS wa_messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT, at INTEGER, direction TEXT, type TEXT, text TEXT,
    mediaId TEXT, actor TEXT, status TEXT, detail TEXT, receipt TEXT, requestKey TEXT UNIQUE, digest TEXT,
    UNIQUE(receipt,direction))`);
  sql.exec('CREATE INDEX IF NOT EXISTS wa_message_history ON wa_messages(phone,id)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_reply_limit ON wa_messages(actor,at)');
  sql.exec("CREATE INDEX IF NOT EXISTS wa_pending_reply ON wa_messages(at) WHERE status='sending'");
  sql.exec('CREATE TABLE IF NOT EXISTS wa_actions(phone TEXT,at INTEGER,actor TEXT,action TEXT)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_action_history ON wa_actions(phone,at)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_receipts(receipt TEXT PRIMARY KEY,rank INTEGER,status TEXT,detail TEXT,at INTEGER)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS wa_receipt_expiry ON wa_receipts(at)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_job_receipt ON wa_jobs(receipt)');
  // Separate tables avoid rebuilding any pre-existing conversation history.
  sql.exec('CREATE TABLE IF NOT EXISTS wa_archives(phone TEXT PRIMARY KEY)');
  sql.exec('CREATE TABLE IF NOT EXISTS wa_removed(lastId INTEGER PRIMARY KEY,actor TEXT,at INTEGER)');
  sql.exec('CREATE TABLE IF NOT EXISTS wa_replay(digest TEXT PRIMARY KEY,expires INTEGER)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_replay_expiry ON wa_replay(expires)');
}

const receiptOrder = ['sent', 'failed', 'delivered', 'read'];
// Meta can deliver a status before the send response. Reconcile on either arrival.
export function settleReceipt(sql, receipt) {
  const row = first(sql, 'SELECT status,detail FROM wa_receipts WHERE receipt=?', receipt);
  if (!row) return;
  // The transient receipt expires after 90 days. Keep stronger evidence
  // on persistent messages and jobs even if an older signal arrives later.
  const rank = receiptOrder.indexOf(row.status);
  if (rank < 0) return;
  const keep = receiptOrder.slice(rank);
  const guard = 'receipt=? AND status NOT IN (' + keep.map(() => '?').join(',') + ')';
  const args = [row.status, row.detail, receipt, ...keep];
  sql.exec('UPDATE wa_jobs SET status=?,detail=? WHERE ' + guard, ...args);
  sql.exec("UPDATE wa_messages SET status=?,detail=? WHERE direction='out' AND " + guard, ...args);
}

function delivery(sql, event) {
  const rank = receiptOrder.indexOf(event.status) + 1;
  if (!rank) return;
  const code = event.errors?.[0]?.code;
  const detail =
    event.status === 'failed'
      ? 'Delivery failed' + (Number.isSafeInteger(code) ? ' (code ' + code + ').' : '.')
      : 'Meta confirmed ' + event.status + '.';
  sql.exec(
    `INSERT INTO wa_receipts VALUES(?,?,?,?,?)
    ON CONFLICT(receipt) DO UPDATE SET rank=excluded.rank,status=excluded.status,detail=excluded.detail,at=excluded.at
    WHERE excluded.rank>wa_receipts.rank`,
    event.id,
    rank,
    event.status,
    detail,
    event.at,
  );
  settleReceipt(sql, event.id);
}

function receive(sql, message) {
  const { id, from, at, type, name, text, mediaId, menuResponse } = message;
  if (first(sql, 'SELECT 1 FROM wa_replay WHERE digest=?', message.digest)) return;
  const saved = first(
    sql,
    `INSERT OR IGNORE INTO wa_messages
    (phone,at,direction,type,text,mediaId,actor,status,detail,receipt,digest)
    VALUES(?,?,'in',?,?,?,'','received','',?,?) RETURNING id`,
    from,
    at,
    type,
    text,
    mediaId,
    id,
    message.digest,
  );
  if (!saved) return;
  const { threadId, resolved } = first(
    sql,
    `INSERT INTO wa_threads(phone,name,inboundAt,lastId) VALUES(?,?,?,?)
    ON CONFLICT(phone) DO UPDATE SET
      name=CASE WHEN excluded.inboundAt>=wa_threads.inboundAt AND excluded.name<>'' THEN excluded.name ELSE wa_threads.name END,
      inboundAt=MAX(wa_threads.inboundAt,excluded.inboundAt),lastId=excluded.lastId,
      seen=CASE WHEN wa_threads.resolved=1 AND excluded.inboundAt<wa_threads.inboundAt THEN excluded.lastId ELSE wa_threads.seen END,
      resolved=CASE WHEN excluded.inboundAt<wa_threads.inboundAt THEN wa_threads.resolved ELSE 0 END
      RETURNING rowid AS threadId,resolved`,
    from,
    name,
    at,
    saved.id,
  );
  // Keep late history without reopening handled work or running its menu twice.
  if (resolved) return;
  return {
    id,
    from,
    threadId,
    timestamp: at,
    type,
    selection: message.selection,
    text: ['text', 'button', 'interactive'].includes(type) ? text : '',
    menuResponse,
  };
}

const response = (status, text = '') =>
  new Response(text, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
async function boundedBody(input, max) {
  if (Number(input.headers.get('Content-Length')) > max) throw new Problem('Payload too large.', 413);
  const reader = input.body?.getReader();
  if (!reader) throw new Problem('Missing payload.');
  let size = 0;
  const list = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Problem('Payload too large.', 413);
    }
    list.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const part of list) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}

function parseEvents(data, now) {
  const events = [];
  if (data?.object !== 'whatsapp_business_account' || !Array.isArray(data.entry))
    throw new Problem('Bad event.');
  function timestamp(item) {
    const at = Number(item.timestamp) * 1000;
    if (!Number.isSafeInteger(at) || at <= 0 || at > now + 60000) throw new Problem('Invalid event date.');
    if (!string(item.id, 512)) throw new Problem('Missing provider identifier.');
    if (events.length >= 100) throw new Problem('Too many events.', 413);
    return Math.min(now, at);
  }
  for (const entry of data.entry) {
    if (entry.id !== account) throw new Problem('Unexpected account.', 403);
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const value = change.value;
      if (value.metadata?.phone_number_id !== sender || value.messaging_product !== 'whatsapp')
        throw new Problem('Unexpected sender.', 403);
      for (const m of value.messages ?? []) {
        if (m.type === 'system') continue;
        const at = timestamp(m);
        if (!digits(m.from)) throw new Problem('Invalid sender.');
        const contact = value.contacts?.find((c) => c.wa_id === m.from);
        const name =
          typeof contact?.profile?.name === 'string'
            ? contact.profile.name
                .replace(/[\u0000-\u001f]/g, ' ')
                .slice(0, 120)
                .trim()
            : '';
        const type = typeof m.type === 'string' && /^[a-z_]{1,32}$/.test(m.type) ? m.type : 'unknown';
        const media = ['image', 'audio'].includes(type) ? m[type] : null;
        const mediaId = typeof media?.id === 'string' && /^\d{1,50}$/.test(media.id) ? media.id : null;
        const selected = m.interactive?.button_reply || m.interactive?.list_reply || m.button;
        const raw = m.text?.body ?? selected?.title ?? selected?.text ?? media?.caption ?? m.reaction?.emoji;
        const text =
          typeof raw === 'string' && raw.trim() ? raw.replaceAll('\0', '').slice(0, 8192) : '[' + type + ']';
        events.push({
          id: m.id,
          from: m.from,
          name,
          type,
          at,
          text,
          mediaId,
          selection: selected?.id ?? selected?.payload,
          menuResponse: !!selected || (type === 'text' && /^[1-5]$/.test(text.trim())),
        });
      }
      for (const s of value.statuses ?? [])
        events.push({ id: s.id, status: s.status, errors: s.errors, at: timestamp(s) });
    }
  }
  return events;
}

export async function webhook(school, request) {
  const { env, sql } = school;
  if (!configured(env)) return response(503);
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams,
      challenge = q.get('hub.challenge');
    const valid = q.get('hub.mode') === 'subscribe' &&
      q.get('hub.verify_token') === env.WHATSAPP_VERIFY_TOKEN &&
      challenge &&
      challenge.length <= 512;
    if (!valid) return response(403);
    sql.exec('UPDATE wa_connection SET challengeAt=? WHERE id=1',Date.now());
    return response(200, challenge);
  }
  if (request.method !== 'POST') return response(405);
  const signature = request.headers.get('X-Hub-Signature-256') || '';
  if (!/^sha256=[a-f\d]{64}$/i.test(signature)) return response(403);
  const now = Date.now();
  let events;
  try {
    const body = await boundedBody(request, 1024 * 1024);
    const key = await crypto.subtle.importKey(
      'raw',
      bytes(env.WHATSAPP_APP_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sig = Uint8Array.from(signature.slice(7).match(/../g), (s) => parseInt(s, 16));
    if (!(await crypto.subtle.verify('HMAC', key, sig, body))) return response(403);
    events = parseEvents(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)), now);
    await Promise.all(
      events
        .filter((e) => e.from)
        .map(async (event) => {
          event.digest = hex(await crypto.subtle.digest('SHA-256', bytes(event.id)));
        }),
    );
  } catch (e) {
    return response(e instanceof Problem ? e.status : 400);
  }
  school.ctx.storage.transactionSync(() => {
    if(events.length) sql.exec('UPDATE wa_connection SET eventAt=? WHERE id=1',now);
    // Only transient delivery and replay metadata expires. Keep all conversations.
    sql.exec('DELETE FROM wa_receipts WHERE at<?', now - 90 * day);
    sql.exec('DELETE FROM wa_replay WHERE expires<?', now);
    for (const event of events) {
      // A replay must not recreate a manually removed conversation.
      if (event.at < now - 7 * day) continue;
      if (!event.from) {
        delivery(sql, event);
        continue;
      }
      const saved = receive(sql, event);
      if (saved && now - saved.timestamp < day) school.inboxAlert?.(saved);
    }
  });
  return response(200, 'OK');
}

function authorize(school, user, body) {
  if (
    !user?.email ||
    user.email !== body?.expectedActor ||
    school.suite.role('roster', user.email) !== user.role ||
    !school.rosterInbox(user.email)
  )
    throw new Problem('WhatsApp Inbox access required.', 403);
}

const summary = `SELECT t.phone,t.name,t.resolved,t.assignedTo,t.inboundAt+86400000 AS replyUntil,
  (SELECT COUNT(*) FROM wa_actions a WHERE a.phone=t.phone) AS actionCount,
  m.at AS lastAt,m.id AS lastId,substr(m.text,1,160) AS lastText,
  EXISTS(SELECT 1 FROM wa_archives a WHERE a.phone=t.phone) AS archived,
  (SELECT COUNT(*) FROM wa_messages x WHERE x.phone=t.phone AND x.direction='in' AND x.id>t.seen) AS unread
  FROM wa_threads t JOIN wa_messages m ON t.lastId=m.id`;
const asThread = (row) => ({ ...row, resolved: !!row.resolved, archived: !!row.archived });
function thread(sql, phone) {
  const row = first(sql, summary + ' WHERE t.phone=?', phone);
  if (!row) throw new Problem('Conversation not found.', 404);
  return asThread(row);
}

function list(school, { q = '', filter = 'all', offset = 0 }) {
  const { sql, env } = school;
  const filters = {
    all: '1',
    open: 't.resolved=0 AND archived=0',
    resolved: 't.resolved=1 AND archived=0',
    unread: 'unread>0',
    archived: 'archived=1',
  };
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof filter !== 'string' ||
    !Object.hasOwn(filters, filter)
  )
    throw new Problem('Invalid inbox filter.');
  const search = string(q, 120);
  const conditions = search
    ? ` AND (instr(lower(t.name),lower(?))>0 OR instr(t.phone,?)>0 OR
    EXISTS (SELECT 1 FROM wa_messages x WHERE x.phone=t.phone AND instr(lower(x.text),lower(?))>0))`
    : '';
  const rows = [
    ...sql.exec(
      summary + ' WHERE ' + filters[filter] + conditions + ' ORDER BY t.lastId DESC LIMIT 51 OFFSET ?',
      ...(search ? [search, search.replace(/[+ ()-]/g, '') || search, search] : []),
      offset,
    ),
  ];
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const people = new Set(
    [...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role IN ('admin','power')")].map(
      (r) => r.email,
    ),
  );
  for (const email of noticeRoster(sql, today, today, true).onDuty?.[today] ?? []) people.add(email);
  return {
    threads: rows.slice(0, 50).map(asThread),
    more: rows.length > 50,
    ready: ready(env),
    configured: configured(env),
    people: [...people].filter((email) => school.rosterInbox(email)).sort(),
  };
}

function receipts(sql, phone, ids) {
  if (!digits(phone)) throw new Problem('Invalid conversation.');
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
      !ids.every(id => Number.isSafeInteger(id) && id > 0))
    throw new Problem('Choose up to 50 reply IDs.');
  if (!first(sql, 'SELECT 1 FROM wa_threads WHERE phone=?', phone))
    throw new Problem('Conversation not found.', 404);
  const messages = [...sql.exec(
    `SELECT id,status,detail,at FROM wa_messages WHERE phone=? AND direction='out'
      AND id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
    phone, ...ids,
  )];
  const cutoff = Date.now() - 60000;
  return {messages:messages.map(({id,status,detail,at}) =>
    status === 'sending' && at < cutoff
      ? {id,status:'uncertain',detail:uncertain.detail}
      : {id,status,detail})};
}

function history(sql, current, before = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(before) || before <= 0) throw new Problem('Invalid history cursor.');
  const rows = [
    ...sql.exec(
      `SELECT id,at,direction,type,text,status,detail,actor,mediaId IS NOT NULL AS media
    FROM wa_messages WHERE phone=? AND id<? ORDER BY id DESC LIMIT 51`,
      current.phone,
      before,
    ),
  ];
  return {
    thread: current,
    // The same number can start a new history after an explicit removal.
    firstId: first(sql, 'SELECT id FROM wa_messages WHERE phone=? ORDER BY id LIMIT 1', current.phone).id,
    messages: rows
      .slice(0, 50)
      .reverse()
      .map((row) => ({ ...row, media: !!row.media })),
    more: rows.length > 50,
    audit: [
      ...sql.exec(
        'SELECT at,actor,action FROM wa_actions WHERE phone=? ORDER BY at DESC,rowid DESC LIMIT 20',
        current.phone,
      ),
    ],
  };
}

function removeThread(sql, phone, lastId, actor) {
  // Removing while a send is in flight could erase the provider outcome.
  if (first(sql, "SELECT 1 FROM wa_messages WHERE phone=? AND status='sending'", phone))
    throw new Problem('Wait for the current send to finish.', 409);
  const now = Date.now();
  // Remember recent provider IDs only as hashes until the retry window closes.
  sql.exec(
    `INSERT OR IGNORE INTO wa_replay SELECT digest,at+? FROM wa_messages
    WHERE phone=? AND direction='in' AND at>=? AND digest IS NOT NULL`,
    7 * day,
    phone,
    now - 7 * day,
  );
  sql.exec(
    `UPDATE wa_jobs SET status='cancelled',detail='Conversation removed.',payload=NULL
    WHERE status='queued' AND id IN(SELECT 'menu:'||receipt FROM wa_messages WHERE phone=? AND direction='in')`,
    phone,
  );
  sql.exec('DELETE FROM wa_menu_sessions WHERE phone=?', phone);
  sql.exec('DELETE FROM wa_archives WHERE phone=?', phone);
  sql.exec('DELETE FROM wa_actions WHERE phone=?', phone);
  sql.exec('DELETE FROM wa_messages WHERE phone=?', phone);
  sql.exec('DELETE FROM wa_threads WHERE phone=?', phone);
  sql.exec('INSERT INTO wa_removed VALUES(?,?,?)', lastId, actor, now);
  return { removed: true };
}

// Read markers and delivery receipts do not change the reviewed conversation.
// Handoffs and history actions append an audit row even within the same millisecond.
function requireReview(current, { through, actionCount }) {
  if (!Number.isSafeInteger(actionCount) || !Number.isSafeInteger(through))
    throw new Problem('Copy your draft, reload Roster and review the conversation again.', 409);
  if (through !== current.lastId)
    throw new Problem('A new message arrived. Refresh this conversation and review it first.', 409);
  if (actionCount !== current.actionCount)
    throw new Problem('Conversation changed. Refresh it and review the latest activity first.', 409);
}

function updateThread(
  school,
  user,
  current,
  { operation, through, actionCount, assignedTo, resolved, confirmed, archived },
) {
  const { sql } = school;
  const { phone, lastId } = current;
  if (
    !Number.isSafeInteger(through) ||
    !first(sql, 'SELECT 1 FROM wa_messages WHERE phone=? AND id=?', phone, through)
  )
    throw new Problem('Reload the conversation.', 409);
  if (operation !== 'inboxRead') requireReview(current, { through, actionCount });
  let action;
  if (['inboxArchive', 'inboxUnarchive', 'inboxRemove'].includes(operation)) {
    if (user.role !== 'admin')
      throw new Problem('Only an administrator can manage conversation history.', 403);
    if (confirmed !== true) throw new Problem('Confirm this conversation action.');
    if (archived !== current.archived)
      throw new Problem('Archive status changed. Refresh this conversation.', 409);
    if (operation === 'inboxRemove') return removeThread(sql, phone, lastId, user.email);
    const archive = operation === 'inboxArchive';
    if (archived === archive) throw new Problem('Refresh this conversation.', 409);
    sql.exec(archive ? 'INSERT INTO wa_archives VALUES(?)' : 'DELETE FROM wa_archives WHERE phone=?', phone);
    action = archive ? 'Archived' : 'Unarchived';
  } else if (operation === 'inboxAssign') {
    if (typeof assignedTo !== 'string' || (assignedTo && !school.rosterInbox(assignedTo)))
      throw new Problem('Choose a current Inbox user.');
    sql.exec('UPDATE wa_threads SET assignedTo=? WHERE phone=?', assignedTo, phone);
    action = assignedTo ? 'Assigned to ' + assignedTo : 'Unassigned';
  } else if (operation === 'inboxResolve') {
    if (typeof resolved !== 'boolean') throw new Problem('Choose Resolve or Reopen.');
    sql.exec(
      'UPDATE wa_threads SET resolved=?,seen=MAX(seen,?) WHERE phone=?',
      Number(resolved),
      through,
      phone,
    );
    action = resolved ? 'Resolved' : 'Reopened';
  } else if (operation === 'inboxRead') {
    sql.exec('UPDATE wa_threads SET seen=MAX(seen,?) WHERE phone=?', through, phone);
  } else throw new Problem('Invalid inbox operation.');
  if (action) sql.exec('INSERT INTO wa_actions VALUES(?,?,?,?)', phone, Date.now(), user.email, action);
  return { thread: thread(sql, phone) };
}

const mediaTypes = {
  image: ['image/jpeg', 'image/png'],
  audio: ['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'],
};
// Compare the Graph digest with the bytes downloaded from Meta, then verify the
// expected file signature. Never render arbitrary provider content as active HTML.
async function validAttachment(data, mime, expected) {
  if (typeof expected !== 'string') return false;
  const hash = await crypto.subtle.digest('SHA-256', data);
  if (hex(hash) !== expected.toLowerCase() && btoa(String.fromCharCode(...new Uint8Array(hash))) !== expected)
    return false;
  const starts = (...prefix) => prefix.every((x, i) => data[i] === x);
  const ascii = String.fromCharCode(...data.subarray(0, 20));
  switch (mime) {
    case 'image/jpeg':
      return starts(255, 216, 255);
    case 'image/png':
      return starts(137, 80, 78, 71, 13, 10, 26, 10);
    case 'audio/ogg':
      return ascii.startsWith('OggS');
    case 'audio/mpeg':
      return ascii.startsWith('ID3') || (data[0] === 255 && (data[1] & 224) === 224);
    case 'audio/mp4':
      return ascii.slice(4, 8) === 'ftyp';
    case 'audio/aac':
      return starts(255, 241) || starts(255, 249) || ascii.startsWith('ADIF');
    case 'audio/amr':
      return ascii.startsWith('#!AMR');
    default:
      return false;
  }
}
async function media(school, user, body, send) {
  const { sql, env } = school;
  if (!Number.isSafeInteger(body.id)) throw new Problem('Invalid attachment.');
  const row = first(
    sql,
    "SELECT mediaId,type FROM wa_messages WHERE phone=? AND id=? AND direction='in'",
    body.phone,
    body.id,
  );
  if (!row?.mediaId || !Object.hasOwn(mediaTypes, row.type)) throw new Problem('Attachment not found.', 404);
  if (!ready(env)) throw new Problem('WhatsApp credential is missing.', 503);
  const max = 4 * 1024 * 1024;
  try {
    const res = await send(graph + row.mediaId + '?phone_number_id=' + sender, options(env));
    if (!res.ok) throw Error();
    const meta = await res.json();
    const url = new URL(meta.url);
    const mime = meta.mime_type?.split(';')[0].trim().toLowerCase();
    if (
      meta.id !== row.mediaId ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !['lookaside.fbsbx.com', 'lookaside.facebook.com', 'graph.facebook.com'].includes(url.hostname) ||
      !mediaTypes[row.type].includes(mime)
    )
      throw Error();
    if (Number(meta.file_size) > max) throw new Problem('Attachment exceeds 4 MB.', 413);
    authorize(school, user, body);
    const file = await send(url, options(env));
    if (!file.ok || file.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mime)
      throw Error();
    const data = await boundedBody(file, max);
    if (!(await validAttachment(data, mime, meta.sha256))) throw Error();
    authorize(school, user, body);
    if (!first(sql, 'SELECT 1 FROM wa_messages WHERE phone=? AND id=?', body.phone, body.id))
      throw new Problem('Conversation removed.', 404);
    return new Response(data, {
      headers: {
        'Content-Type': mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem('Attachment unavailable or expired.', 502);
  }
}

const version = (sql) => first(sql, 'SELECT updatedAt FROM wa_settings WHERE id=1').updatedAt;
function priorReply(sql, key, digest) {
  const saved = first(sql, 'SELECT id,digest,status,detail FROM wa_messages WHERE requestKey=?', key);
  if (!saved) return;
  if (saved.digest !== digest) throw new Problem('This request ID belongs to a different reply.', 409);
  return { id: saved.id, status: saved.status, detail: saved.detail };
}

// A number can be reused after an administrator removes a conversation.
// Bind an outstanding reply to a message in the original conversation.
function checkReplyThread(sql, { phone, through }) {
  if (!digits(phone) || !Number.isSafeInteger(through) || through < 1)
    throw new Problem('Invalid reply conversation.');
  if (!first(sql, 'SELECT 1 FROM wa_messages WHERE phone=? AND id=?', phone, through))
    throw new Problem('The original conversation is no longer available.', 404);
}

// Read only. A missing record is never permission to submit a message here.
// Do not ask the browser to send private text or template parameters again.
function replyStatus(sql, user, body) {
  const { phone, requestId } = body;
  if (!uuid(requestId)) throw new Problem('Invalid request ID.');
  checkReplyThread(sql, body);
  const row = first(
    sql,
    "SELECT id FROM wa_messages WHERE requestKey=? AND phone=? AND actor=? AND direction='out'",
    user.email + ':' + requestId,
    phone,
    user.email,
  );
  return row ? receipts(sql, phone, [row.id]).messages[0] : { status: 'missing' };
}

async function reply(school, user, body, send) {
  const { sql, env } = school;
  const { phone, requestId, name, language, fields = {}, updatedAt } = body;
  if (!uuid(requestId)) throw new Problem('Invalid request ID.');
  const isTemplate = name !== undefined;
  const text = isTemplate ? string(name, 512) : string(body.text, 4096);
  if (!text || (isTemplate && body.text)) throw new Problem('Choose one reply.');
  const key = user.email + ':' + requestId;
  const digest = hex(
    await crypto.subtle.digest('SHA-256', bytes(JSON.stringify([phone, isTemplate, text, language, fields]))),
  );
  authorize(school, user, body);
  if (body.through !== undefined) checkReplyThread(sql, body);
  const previous = priorReply(sql, key, digest);
  if (previous) return previous;
  requireReview(thread(sql, phone), body);
  if (!ready(env)) throw new Problem('WhatsApp sending credential is missing.', 503);
  let template;
  if (isTemplate) {
    const lookup = (rows) => rows.find((r) => r.name === name && r.language === language);
    const saved = lookup(catalogue(sql));
    if (!saved || saved.status !== 'APPROVED' || updatedAt !== version(sql))
      throw new Problem('Refresh the template list.', 409);
    const current = lookup(mergeTemplates(await retrieve(env, send)));
    authorize(school, user, body);
    const duplicate = priorReply(sql, key, digest);
    if (duplicate) return duplicate;
    if (
      updatedAt !== version(sql) ||
      current?.status !== 'APPROVED' ||
      JSON.stringify(saved.components) !== JSON.stringify(current.components)
    )
      throw new Problem('Template changed. Refresh the template list and review the message.', 409);
    try {
      template = renderTemplate(current, fields);
    } catch (e) {
      throw new Problem(e.message);
    }
  }
  const now = Date.now();
  // Meta lookup can overlap a message, another reply or a handoff. Check
  // again after the last await, before recording a new outgoing message.
  checkReplyThread(sql, body);
  const latest = thread(sql, phone);
  requireReview(latest, body);
  if (!template && now >= latest.replyUntil)
    throw new Problem('The 24 hour reply window closed. Choose an approved template.', 409);
  if (
    first(sql, 'SELECT COUNT(*) AS n FROM wa_messages WHERE actor=? AND at>?', user.email, now - 60000).n >=
    10
  )
    throw new Problem('Wait one minute before sending more replies.', 429);
  // Claim before the network call. Never automatically resend an uncertain reply.
  school.ctx.storage.transactionSync(() => {
    const row = first(
      sql,
      `INSERT INTO wa_messages(phone,at,direction,type,text,actor,status,detail,requestKey,digest)
      VALUES(?,?,'out',?,?,?,'sending','Waiting for Meta.',?,?) RETURNING id`,
      phone,
      now,
      template ? 'template' : 'text',
      template ? '[Template] ' + name : text,
      user.email,
      key,
      digest,
    );
    sql.exec('UPDATE wa_threads SET lastId=? WHERE phone=?', row.id, phone);
  });
  const result = template
    ? await submit(env, phone, template, send)
    : await submitText(env, phone, text, send);
  school.ctx.storage.transactionSync(() => {
    sql.exec(
      'UPDATE wa_messages SET status=?,detail=?,receipt=? WHERE requestKey=?',
      result.status,
      result.detail,
      result.receipt || null,
      key,
    );
    if (result.receipt) settleReceipt(sql, result.receipt);
  });
  authorize(school, user, body);
  return priorReply(sql, key, digest);
}

export async function inbox(school, user, body, send = fetch) {
  authorize(school, user, body);
  const { sql } = school;
  if (body.operation === 'inboxReceipts') return receipts(sql, body.phone, body.ids);
  if (body.operation === 'inboxReplyStatus') return replyStatus(sql, user, body);
  sql.exec(
    "UPDATE wa_messages SET status='uncertain',detail=? WHERE status='sending' AND at<?",
    uncertain.detail,
    Date.now() - 60000,
  );
  if (body.operation === 'inboxList') return list(school, body);
  if (body.operation === 'inboxTemplates')
    return {
      templates: catalogue(sql).filter((t) => t.status === 'APPROVED' && !t.unsupported),
      updatedAt: version(sql),
    };
  if (!digits(body.phone)) throw new Problem('Invalid conversation.');
  const current = thread(sql, body.phone);
  if (body.operation === 'inboxThread') return history(sql, current, body.before);
  if (body.operation === 'inboxMedia') return media(school, user, body, send);
  if (body.operation === 'inboxReply') return reply(school, user, body, send);
  return school.ctx.storage.transactionSync(() => updateThread(school, user, current, body));
}
