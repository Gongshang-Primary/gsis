import { currentSummaryTimes } from '../public/duty-summary-times.js';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { publicationAuthors } from './roster-allocation-log.mjs';
import { dutyAudience, linkedPublication, uniqueAccounts } from './roster-duty-accounts.mjs';
import { lessonLabel } from '../public/roster-arrangements.js';
import { dutyStarts, publishedTimes, readTimes, readInterval } from './roster-duty-times.mjs';
import { directions } from '../public/roster-notices.js';
import { instructions, exchangeEvents, exchangeCurrent, setupPeerReplies } from './roster-exchange.mjs';
import { providerAvailability } from './roster-availability.mjs';
import {
  setupAcknowledgements,
  publishedRules,
  carryAcknowledgements,
  changedHours,
  reviewedHours,
  dutyOrigins,
  noticeOrigins,
  rosterWarnings,
} from './suite-roster-ack.mjs';
import { Problem, uuid } from './classes.mjs';
import { contacts } from './wa-directory.mjs';
export { contacts };
import { readRoster, noticeRoster, visiblePredecessor, reportIndex } from './suite-roster-storage.mjs';
import { mergeTemplates, snapshotTemplates, renderTemplate, templateFor } from './wa-catalog.mjs';
import { ready, phone, retrieve, submit, submitMenu, submitText, schoolMenu } from './wa-provider.mjs';
import { inbox, setupInbox, settleReceipt } from './wa-inbox.mjs';
import { preferences, setupOptions, describe, savePreferences, saveSummaryTimes } from './wa-settings.mjs';
import { setupConnection, connectionState, checkConnection } from './wa-connection.mjs';
import { directionNotices, rosterNotices, noticeDirectory, rosterChangeDates, lseTeacher, startFor, reminderPeriod,
  instructionForNotice, currentDutiesLink, eveningTarget,
  reportDeadline, accountWarning, externalDuty, hasSchoolLogin, privateDutyLink, privateDutyReason } from './wa-roster.mjs';
import { lessonEventNotices, previewPublication, reviewedPublication, cancelHiddenNotices, currentAttempt, dutyReceipt, noticeSummary, automaticKey, heldDutyNotices } from './wa-publication.mjs';
import { venueMailConnected, venueMailQueue, venueMailHealth } from './venue-mail.mjs';
import { approvalFields, approvalOwners, cancellationFields, notifiedOwners, noticeRoom, venueMembers, venueNotices } from './wa-venues.mjs';

const minute = 60000,
  day = 1440 * minute;
const singapore = (at) => new Date(at + 480 * minute).toISOString().slice(0, 10);
const masked = (n) => '•••• ' + n.slice(-4);
const latest = (data, date) => data.archive?.findLast((x) => x.date === date)?.id;
const first = (sql, q, ...args) => [...sql.exec(q, ...args)][0];
const config = (sql) => first(sql, 'SELECT enabled,updatedAt FROM wa_settings WHERE id=1');
export const catalogue = (sql) => {
  const rows = first(sql, 'SELECT catalog FROM wa_settings WHERE id=1').catalog;
  return rows ? mergeTemplates(JSON.parse(rows)) : snapshotTemplates;
};
export function setupDispatch(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_settings(id INTEGER PRIMARY KEY,enabled INTEGER,updatedAt INTEGER,catalog TEXT)',
  );
  sql.exec('INSERT OR IGNORE INTO wa_settings VALUES(1,0,0,NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS wa_venue_review(id INTEGER PRIMARY KEY,revision INTEGER,at INTEGER)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_ack(publication TEXT,staff TEXT,at INTEGER,PRIMARY KEY(publication,staff))',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_jobs(id TEXT PRIMARY KEY,at INTEGER,actor TEXT,name TEXT,recipient TEXT,status TEXT,detail TEXT,due INTEGER,payload TEXT,receipt TEXT)',
  );
  sql.exec('CREATE TABLE IF NOT EXISTS wa_retry_attempts(original TEXT PRIMARY KEY,attempt TEXT UNIQUE NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_due ON wa_jobs(status,due)');
  sql.exec('CREATE INDEX IF NOT EXISTS wa_history ON wa_jobs(at)');
  setupConnection(sql);
  setupInbox(sql);
  setupOptions(sql);
  setupAcknowledgements(sql);
  setupPeerReplies(sql);
}
export function ownDuties(sql, data, email, directory, currentDecisions) {
  const result = {};
  if (!data.archive?.length) return result;
  const id = uniqueAccounts(directory ?? contacts(sql)).get(email);
  if (!id) return result;
  const revisions = new Map(data.archive.map(r => [r.date, r.id]));
  const own = [];
  for (const [date, rows] of Object.entries(data.published || {})) {
    const publication = revisions.get(date);
    if (data.visibility?.[date] !== true || !publication) continue;
    const assigned = rows.filter(r => r.coverStaffId === id);
    own.push({ date, publication, assigned });
  }
  // Load only the teacher's current visible publications. Bound the SQL
  // parameters independently of the number of days in the school archive.
  for (let offset = 0; offset < own.length; offset += 80) {
    const batch = own.slice(offset, offset + 80);
    const marks = batch.map(({assigned}) => assigned.length?'(?,1)':'(?,0)').join(',');
    const saved = new Map();
    for (const row of sql.exec(
      `WITH selected(publication,assigned) AS (VALUES ${marks}), target(staff) AS (VALUES (?))
       SELECT s.publication, d.rules, CASE WHEN l.shared=1 AND json_valid(l.detail) THEN
           CASE WHEN json_type(l.detail,'$.assignedBy')='array' THEN json_extract(l.detail,'$.assignedBy') END
         END AS authors,
         CASE WHEN l.shared=1 AND json_valid(l.detail) THEN json_extract(l.detail,'$.publishedAt') END AS publishedAt,
         CASE WHEN l.shared=1 AND json_valid(l.detail) THEN
           CASE WHEN json_type(l.detail,'$.periodTimes')='array' THEN json_extract(l.detail,'$.periodTimes') END
         END AS times,
         ${linkedPublication} AS linked, p.email AS linkedEmail, old.email AS legacyEmail,
         CASE WHEN json_valid(p.detail) THEN
           CASE WHEN json_type(p.detail,'$.omissions')='array' THEN json_extract(p.detail,'$.omissions') END
         END AS omissions,
         l.id IS NOT NULL OR EXISTS(SELECT 1 FROM contact_legacy_accounts) AS frozen,
         CASE WHEN json_valid(p.detail) THEN json_extract(p.detail,'$.timetableChanged') END AS timetableChanged,
         a.publication IS NOT NULL AS acknowledged, a.at AS acknowledgedAt,
         (SELECT json_extract(v.value,'$[1].hours') FROM json_each(b.origins) v
          WHERE json_extract(v.value,'$[0]')=target.staff LIMIT 1) AS changes
       FROM selected s CROSS JOIN target
       LEFT JOIN roster_duty_basis b ON b.publication=s.publication
       LEFT JOIN roster_directions d ON d.publication=s.publication
       LEFT JOIN roster_logs l ON l.id=s.publication
       LEFT JOIN roster_personal_links p ON p.publication=s.publication AND p.staff=target.staff
       LEFT JOIN contact_legacy_accounts old ON old.staff=target.staff
       LEFT JOIN wa_ack a ON a.publication=s.publication AND a.staff=target.staff
       WHERE s.assigned=1 OR (json_valid(p.detail) AND json_extract(p.detail,'$.timetableChanged')=1)`,
      ...batch.map(entry => entry.publication), id,
    )) saved.set(row.publication, row);
    for (const { date, publication, assigned } of batch) {
      const state = saved.get(publication);
      if (!state) continue;
      if (state.linked ? state.linkedEmail !== email : state.frozen && state.legacyEmail !== email) continue;
      const rules = state.rules ? JSON.parse(state.rules) : [];
      const omissions = new Set(state.omissions ? JSON.parse(state.omissions) : []);
      const authors = state.authors ? publicationAuthors(JSON.parse(state.authors)) : undefined;
      const log=currentDecisions?.get(publication);
      const reasons=new Map();
      if (log) for (const [i,row] of log.rows.entries()) {
        if (row.coverStaffId===id && log.decisions[i])
          reasons.set(row.id,{period:row.period,decision:log.decisions[i]});
      }
      const periods = assigned.map((row) => {
        const { period, subject, venue } = row;
        const reason=reasons.get(row.id);
        const assignedBy = row.origin === 'peer' ? 'Peer arrangement' :
          row.origin === 'automatic' ? 'Auto allocation' :
          ['manual','smc'].includes(row.origin) ? authors?.get(row.id) : undefined;
        const notes = instructions(data, date, row).map((n) => n.fromName + ' · ' + n.text);
        if (!notes.length && omissions.has(row.id)) notes.push('Instructions not applicable.');
        const instruction = notes
          .concat(directions(rules, row).map(text => 'SMC · ' + text))
          .join('\n');
        return { period, className:lessonLabel(row), subject, venue,
          ...(reason && reason.period===period && {decision:reason.decision}),
          ...(assignedBy ? {assignedBy} : {}), ...(row.charge === 0 ? {combined:true} : {}),
          ...(instruction ? { instruction } : {}) };
      });
      const periodTimes = readTimes(state.times);
      // The origin records a comparison only for matching accounts. Expose
      // just verified intervals for this person's pending published lessons.
      const earlierHours = {};
      if (state.linked && !state.acknowledged && periodTimes && state.changes) {
        for (const {period,before,after} of JSON.parse(state.changes)) {
          if (readInterval(before) && periodTimes[period]===after && before!==after &&
              assigned.some(row=>row.period===period)) earlierHours[period] = before;
        }
      }
      result[date] = { publication, periods, ...(state.timetableChanged && {timetableChanged:true}), acknowledged: !!state.acknowledged, ...(!state.linked && {legacyAccount:true}),
        ...(log && {publicationAction:log.header}),
        ...(Object.keys(earlierHours).length && {earlierHours}),
        ...(periodTimes && {periodTimes}),
        ...(Number.isSafeInteger(state.publishedAt) && {publishedAt:state.publishedAt}),
        ...(Number.isSafeInteger(state.acknowledgedAt) && {acknowledgedAt:state.acknowledgedAt}) };
    }
  }
  return result;
}
const acked = (sql, publication, id) =>
  !!first(sql, 'SELECT 1 FROM wa_ack WHERE publication=? AND staff=?', publication, id);
function acknowledge(sql, email, body) {
  if (typeof body.date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(body.date)) throw new Problem('Choose a date.');
  const data = noticeRoster(sql,body.date,body.date);
  const directory = contacts(sql);
  const duty = ownDuties(sql, data, email, directory)[body.date];
  if (!uuid(body.publication) || body.publication !== duty?.publication)
    throw new Problem('Refresh and review your current published duties.', 409);
  const staff = uniqueAccounts(directory).get(email);
  sql.exec('INSERT OR IGNORE INTO wa_ack VALUES(?,?,?)', body.publication, staff, Date.now());
  const { at } = first(sql, 'SELECT at FROM wa_ack WHERE publication=? AND staff=?', body.publication, staff);
  return { acknowledged: true, publication:body.publication, acknowledgedAt:at };
}
function log(sql, id, actor, name, recipient, status, detail = '', due = null, payload = null) {
  return first(sql,
    'INSERT OR IGNORE INTO wa_jobs VALUES(?,?,?,?,?,?,?,?,?,NULL) RETURNING id',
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
  if (receipt) settleReceipt(sql, receipt);
  return { status, detail };
}
// Only an officer summary key establishes its duty date. A delivery time
// can be days earlier. Never send the key (which includes staff IDs) to UI.
function summaryDate(prefix,name) {
  const slot = name==='relief_evening' || name==='gsis_relief_evening_v2' ? 'evening' :
    name==='relief_morning' || name==='gsis_relief_morning_v1' ? 'morning' : '';
  if (!slot) return;
  const match = /^duty-summary:(20\d\d-\d\d-\d\d):/.exec(prefix) ||
    /^roster:(20\d\d-\d\d-\d\d):(evening|morning)%3A/.exec(prefix) ||
    /^\["blocked","(20\d\d-\d\d-\d\d)","relief_(evening|morning)",/.exec(prefix);
  if (!match || (match[2] && match[2]!==slot)) return;
  const date=match[1], start=Date.parse(date+'T00:00:00+08:00');
  if (Number.isFinite(start) && singapore(start)===date) return date;
}
function report(sql, env) {
  const { enabled, updatedAt } = config(sql);
  return {
    enabled: !!enabled,
    updatedAt,
    ready: ready(env),
    connection: connectionState(sql,env),
    venueMail: venueMailHealth(sql,env),
    venueReview: first(sql, 'SELECT at,revision FROM wa_venue_review WHERE id=1') || null,
    webhookReady: !!(env.WHATSAPP_APP_SECRET?.trim() && env.WHATSAPP_VERIFY_TOKEN?.trim()),
    ...describe(sql),
    templates: catalogue(sql),
    history: [
      ...sql.exec(
        `SELECT j.at,j.actor,j.name,j.recipient,j.status,j.detail,j.due,r.id,substr(j.id,1,42) AS prefix
         FROM wa_jobs j LEFT JOIN wa_retry r ON r.original=j.id AND r.expires>?
         ORDER BY j.at DESC,j.rowid DESC LIMIT 100`,
        Date.now(),
      ),
    ].map(({prefix,...row}) => {
      const dutyDate=summaryDate(prefix,row.name);
      return { ...row, ...(dutyDate && {dutyDate}), retryable: !!(enabled && row.id && row.status === 'rejected') };
    }),
  };
}
function recover(sql, now) {
  sql.exec('DELETE FROM wa_retry WHERE expires<=?', now);
  sql.exec('DELETE FROM wa_menu_sessions WHERE until<=?', now);
  sql.exec(
    "UPDATE wa_jobs SET status='uncertain',detail='Interrupted. Check Meta before sending again.',payload=NULL WHERE status='sending' AND at<?",
    now - minute,
  );
  sql.exec(
    "DELETE FROM wa_jobs WHERE at<? AND status NOT IN ('queued','sending','enabled','disabled')",
    now - 90 * day,
  );
  sql.exec('DELETE FROM wa_retry_attempts WHERE NOT EXISTS (SELECT 1 FROM wa_jobs WHERE id=attempt)');
}
export async function whatsapp(school, user, body, send = fetch) {
  const { sql, env, suite } = school;
  const { role, email } = user;
  if (!body || body.expectedActor !== email || !role || suite.role('roster', email) !== role)
    throw new Problem('Access changed.', 403);
  const op = body.operation;
  if (op === 'publicationPreview' || op === 'dailyNotices' || op === 'dailySend' || op === 'dailyBatch')
    return dailyNotices(school, user, body, Date.now());
  if (op === 'rosterWarnings') return rosterWarnings(sql, user);
  if (op === 'ack') return acknowledge(sql, email, body);
  if (typeof op === 'string' && op.startsWith('inbox')) return inbox(school, user, body, send);
  if (!['admin', 'power'].includes(role))
    throw new Problem('Roster Administrator or Power User required.', 403);
  const now = Date.now();
  if (op === 'summaryTimes' || op === 'saveSummaryTimes') {
    if (role !== 'admin') throw new Problem('Administrator required.',403);
    if (op === 'saveSummaryTimes') school.ctx.storage.transactionSync(() => {
      const {smcSummaryTimes} = saveSummaryTimes(sql,body);
      log(sql,crypto.randomUUID(),email,'Duty SMC summary times','','updated',JSON.stringify(smcSummaryTimes));
    });
    const {revision,smcSummaryTimes,enabled} = preferences(sql);
    return {
      revision,
      smcSummaryTimes:smcSummaryTimes ?? currentSummaryTimes(),
      custom:!!smcSummaryTimes,
      enabled:!!config(sql).enabled,
      ready:ready(env),
      evening:enabled.includes('relief_evening'),
      morning:enabled.includes('relief_morning'),
    };
  }
  recover(sql, now);
  if (op === 'state') return report(sql, env);
  if(op==='checkConnection'||op==='connect'){
    await checkConnection(school,user,body,send);
    return report(sql,env);
  }
  if (op === 'preview') return preview(sql, body.date, now, user);
  if (op === 'categories' || op === 'retry') {
    if (role !== 'admin') throw new Problem('Administrator required.', 403);
    school.ctx.storage.transactionSync(() => {
      if (op === 'categories') {
        savePreferences(sql, body);
        log(
          sql,
          crypto.randomUUID(),
          email,
          'Notification settings',
          '',
          'updated',
          body.enabled.join(', ') || 'All categories off',
        );
      } else retry(sql, env, body, email, now);
    });
    await school.scheduleExpiry();
    return report(sql, env);
  }
  if (op === 'configure') {
    if (role !== 'admin' || typeof body.enabled !== 'boolean')
      throw new Problem('Administrator required.', 403);
    if (body.enabled && !ready(env)) throw new Problem('Configure the WhatsApp credential first.');
    school.ctx.storage.transactionSync(() => {
      sql.exec('UPDATE wa_connection SET generation=generation+1 WHERE id=1');
      sql.exec('UPDATE wa_settings SET enabled=? WHERE id=1', Number(body.enabled));
      if (!body.enabled) {
        sql.exec('DELETE FROM wa_retry');
        sql.exec('DELETE FROM wa_menu_sessions');
        sql.exec(
          "UPDATE wa_jobs SET status='cancelled',detail='Automatic dispatch disabled.',payload=NULL WHERE status='queued'",
        );
      }
      log(
        sql,
        crypto.randomUUID(),
        email,
        'Automatic dispatch',
        '',
        body.enabled ? 'enabled' : 'disabled',
      );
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
  'stapler_timetable',
  'mutual_override',
  'relief_assignment',
  'relief_updated',
  'relief_urgent',
  'relief_reminder',
]);
function enqueue(sql, jobs, data, actor) {
  if (!jobs.length) return;
  const { enabled, timing } = preferences(sql);
  const byDate = new Map();
  const timingApprovals = new Map();
  const held=new Map();
  for (const job of jobs) {
    if (!enabled.includes(job.ruleKey || job.templateKey)) continue;
    const { key, date, templateKey, recipient, bookingId } = job;
    if (job.ruleKey) job.timing = JSON.stringify(timing);
    if (bookingId) {
      job.booking = data.bookings.find((b) => b.id === bookingId);
      // A date or owner can revert before dispatch, making old snapshots
      // valid again. Only a new notice can replace a queued one of its kind.
      if (templateKey.startsWith('venue_'))
        sql.exec(`UPDATE wa_jobs SET status='cancelled',detail='Superseded venue notice.',payload=NULL
          WHERE status='queued' AND name=? AND NOT EXISTS (SELECT 1 FROM wa_jobs WHERE id=?)
          AND json_extract(payload,'$.bookingId')=? AND json_extract(payload,'$.recipient.email')=?`,
          templateKey, key, bookingId, recipient.email);
    } else if (forTeacher.has(templateKey) || job.ackStaffId) {
      job.publication = latest(data, date);
      if (!job.ackStaffId && forTeacher.has(templateKey)) {
        if (!held.has(date)) held.set(date,heldDutyNotices(sql,date));
        if (held.get(date).has(recipient.id)) continue;
        if (!byDate.has(date)) byDate.set(date,noticeOrigins(sql,date,job.publication));
        const origin = byDate.get(date).get(recipient.id);
        job.ackStaffId = recipient.id;
        job.dutyOrigin = origin?.id;
        job.cancelledDuty = !!origin?.cancelled;
      }
    }
    const inserted = log(
      sql,
      job.summaryId || key,
      actor,
      templateKey,
      masked(recipient.mobile),
      'queued',
      date,
      job.dueAt,
      JSON.stringify(job),
    );
    if (job.timingUpdate && inserted) {
      if (!timingApprovals.has(date)) timingApprovals.set(date,[]);
      timingApprovals.get(date).push(recipient.id);
    }
  }
  for (const [date,staff] of timingApprovals) reviewedHours(sql,date,latest(data,date),staff);
}
function blocked(sql, actor) {
  return ({ date, templateKey, ruleKey, id, reason, bookingId }) => {
    if (!preferences(sql).enabled.includes(ruleKey || templateKey)) return;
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
function releaseSettings(sql) {
  return {prefs:preferences(sql), contacts:contacts(sql), catalog:catalogue(sql), masked};
}
// Run in the same transaction as the source edit. Pending records are rechecked on dequeue.
export function changeNotices(sql, module, data, previous, actor, revision, now = Date.now(), env = {}, releaseAbsence=false) {
  const record = module === 'roster' && data.archive?.[previous.archive?.length || 0];
  const explicit = record && record.noticeMode !== undefined;
  const settings = explicit && (record.noticeMode==='quiet'
    ? (previous.days?.[record.date]?.staplerDate ? {contacts:contacts(sql),prefs:preferences(sql)} : undefined)
    : config(sql).enabled && releaseSettings(sql));
  const reviewed = explicit && reviewedPublication(sql,previous,record,actor,now,settings);
  if (module === 'roster') cancelHiddenNotices(sql,previous,data);
  const withdrawal=releaseAbsence && ((last,staff,origin)=>first(sql,
    'SELECT at FROM wa_ack WHERE publication=? AND staff=?',last.id,staff) ? 'ack' :
    dutyReceipt(sql,last.date,origin.id,staff,last.id,origin.previous)?.status);
  const releases = module === 'roster' && carryAcknowledgements(sql, previous, data,record?.id,reviewed?.morning,withdrawal);
  if (module === 'venues') {
    const whatsApp = config(sql).enabled;
    const mail = venueMailConnected(env);
    if (!mail && !whatsApp) return;
    const receipts=mail && env.VENUE_MAIL_RECEIPTS==='true';
    const directory=whatsApp || receipts ? contacts(sql) : [];
    const queueMail=mail ? venueMailQueue(sql,revision,now,env.VENUE_MAIL_EMAIL,directory) : undefined;
    const jobs = venueNotices({
      data, previous, revision, now, members: venueMembers(sql),
      contacts: whatsApp ? directory : [],
      onBlocked: whatsApp ? blocked(sql, actor) : undefined,
      onApproval: queueMail,
      onCancellation: queueMail,
      onReceipt: receipts ? queueMail : undefined,
    });
    if (whatsApp) enqueue(sql, jobs, data, actor);
    return;
  }
  if (module !== 'roster' || !config(sql).enabled) return;
  const common = {
    ...(settings?.prefs || preferences(sql)).timing,
    data,
    previous,
    now,
    contacts: settings?.contacts || contacts(sql),
    onBlocked: blocked(sql, actor),
  };
  if (data.exchange) {
    const hours = new Map();
    const publishedStarts = id => {
      if (!hours.has(id)) hours.set(id,dutyStarts(publishedTimes(sql,id),common.periodStarts));
      return hours.get(id);
    };
    for (const event of exchangeEvents(data, previous, common.periodStarts, now, publishedStarts)) {
      // Explicit releases already reviewed these recipients, or chose quiet.
      // Later edits to a teacher's note remain independent of publication.
      if (explicit && event.publicationId===record.id) continue;
      const audience = event.publicationId && dutyAudience(sql,common.contacts,event.publicationId);
      const periodStarts = event.publicationId ? publishedStarts(event.publicationId) : common.periodStarts;
      enqueue(sql, lessonEventNotices({ ...common, audience, periodStarts },event), data, actor);
    }
  }
  for (const date of rosterChangeDates(data, previous, singapore(now))) {
    // Compare releases to the last timetable teachers could actually see.
    // Never use a private intermediate version for cancellation messages.
    const publication = latest(data, date);
    const prior = releases.get(date);
    const audience = releases.has(date) && dutyAudience(sql,common.contacts,publication,prior?.id);
    const source = releases.has(date) ? {
      ...previous,
      published: { ...previous.published, [date]: audience.priorRows(prior?.rows || [],data.published[date]) },
      archive: (previous.archive || []).filter(r => r.id !== publication),
    } : previous;
    const options = { ...common, date, previous: source, audience,
      dutyStarts:dutyStarts(publishedTimes(sql,publication)),
      priorStarts:dutyStarts(publishedTimes(sql,prior?.id)) };
    // Preserve absence and duty alerts regardless of the release choice.
    // Older clients without a choice retain the original changed-only policy.
    const chosen = explicit && record.date === date;
    const skipPublication = chosen || (!releases.has(date) && latest(previous,date) === publication);
    enqueue(sql, rosterNotices({ ...options, revision, mode: 'diff', skipPublication }), data, actor);
    if (chosen) enqueue(sql, reviewed.jobs, data, actor);
    else if (releases.has(date)) {
      const extra = directionNotices(options, publishedRules(sql, publication), publishedRules(sql, prior?.id));
      enqueue(sql, extra, data, actor);
    }
  }
}
// Compare with the most recent notice for this duty officer and school
// date. A return to an earlier state is a change after an intervening send.
// Only a fingerprint survives in the job ID after the payload is cleared.
function summaryPrefix(job) {
  return 'duty-summary:'+job.date+':'+encodeURIComponent(job.recipient.id)+':';
}
function priorSummary(sql,prefix) {
  // Retries have separate IDs. Keep the original content key but check the
  // linked submission. An unresolved attempt holds this officer and date,
  // including after a deployment that already staged a newer summary.
  return first(sql,`SELECT j.id,coalesce(a.status,j.status) AS status
    FROM wa_jobs j LEFT JOIN wa_retry_attempts l ON l.original=j.id
    LEFT JOIN wa_jobs a ON a.id=l.attempt
    WHERE j.id>=? AND j.id<? AND j.status NOT IN ('queued','cancelled','blocked')
    ORDER BY coalesce(a.status,j.status) IN ('sending','uncertain') DESC,j.rowid DESC LIMIT 1`,prefix,prefix+'~');
}
function stageSummary(sql,job,digest) {
  const prefix=summaryPrefix(job);
  const prior=priorSummary(sql,prefix);
  const state=prefix+digest+':';
  job.summaryId=state+job.dueAt;
  sql.exec(`UPDATE wa_jobs SET status='cancelled',payload=NULL,detail='Summary superseded.'
    WHERE id>=? AND id<? AND id<>? AND status='queued'`,prefix,prefix+'~',job.summaryId);
  if (prior?.status==='sending' || prior?.status==='uncertain' || prior?.id.startsWith(state)) return false;
  // Older deployments keyed summaries by totals. Their payload has already
  // been cleared. Do not resend the same summary on a version change.
  if (!prior && first(sql,`SELECT 1 FROM wa_jobs WHERE id=? AND status NOT IN ('cancelled','blocked')`,job.key))
    return false;
  return true;
}

async function timedNotices(sql, now) {
  const today = singapore(now);
  const {timing,smcSummaryTimes}=preferences(sql);
  const tomorrow=eveningTarget(now,smcSummaryTimes);
  const data=noticeRoster(sql,today,tomorrow || today);
  for (const date of [today,tomorrow]) {
    if (!date || !data.days?.[date]) continue;
    const id = latest(data, date);
    const acks = id ? [...sql.exec('SELECT staff FROM wa_ack WHERE publication=?', id)] : [];
    const acknowledgements = {
      [id]: Object.fromEntries(acks.map((r) => [r.staff, true])),
    };
    const directory = contacts(sql);
    const jobs = rosterNotices({
      ...timing,smcSummaryTimes,
      mode: 'scheduled',
      dutyStarts:dutyStarts(publishedTimes(sql,id)),
      date,
      now,
      data,
      acknowledgements,
      origins: dutyOrigins(sql, date, id),
      contacts: directory,
      audience: id && dutyAudience(sql,directory,id),
      onBlocked: blocked(sql, 'Roster'),
    });
    const state=jobs.find(job=>job.summaryState)?.summaryState;
    if (!state) {
      enqueue(sql,jobs,data,'Roster');
      continue;
    }
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state));
    const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    enqueue(sql,jobs.filter(job=>!job.summaryState || stageSummary(sql,job,digest)),data,'Roster');
  }
}
function valid(sql, job, now, pending=false) {
  if (now >= job.expiresAt) return false;
  const prefs = preferences(sql);
  if (job.menu)
    return (
      prefs.menu.enabled &&
      !!first(sql, 'SELECT 1 FROM wa_threads WHERE phone=? AND inboundAt>?', job.to, now - day)
    );
  if (!prefs.enabled.includes(job.ruleKey || job.templateKey)) return false;
  if (job.ruleKey && job.timing && job.timing !== JSON.stringify(prefs.timing)) return false;
  const { recipient, bookingId, date, publication, ackStaffId } = job;
  const directory = contacts(sql);
  const resolver = noticeDirectory(directory);
  const current = resolver(recipient.id);
  if (!current || current.email!==recipient.email || current.name!==recipient.name) return false;
  if (current.mobile!==recipient.mobile) {
    // Only an unsent operational notice follows the same uniquely linked
    // school employee. Manual approvals and retries bind the reviewed number.
    if (!pending || job.retried || job.key?.startsWith('manual:') ||
        !hasSchoolLogin(current,resolver)) return false;
    job.recipient=current;
  }
  if (bookingId) {
    const saved = first(sql, "SELECT data FROM suite_documents WHERE module='venues'");
    const state = saved && JSON.parse(saved.data);
    const b = state?.bookings.find(row => row.id === bookingId);
    const room = noticeRoom(state,b);
    if (!room || b.kind !== 'Booking') return false;
    // A publication snapshots the old label before queueing. Older jobs
    // can gain a label on retirement. Never lose or replace a pinned label.
    const {roomLabel, ...snapshot} = b;
    if (JSON.stringify(job.booking?.roomLabel ? b : snapshot) !== JSON.stringify(job.booking) ||
        resolver(current.email, true)?.id !== recipient.id) return false;
    // The room label may change independently of an unchanged reservation.
    // Refresh only that label. All other approval fields must still match.
    if (job.templateKey === 'venue_booking') {
      if (b.owner !== current.email) return false;
      job.fields.venue = room.unit || room.name;
      return true;
    }
    let fields;
    if (job.templateKey === 'venue_cancellation') {
      fields = cancellationFields(b,room);
      if (!fields.reason || b.owner !== current.email) return false;
    } else {
      const eligible = job.templateKey === 'venue_approval' ? approvalOwners
        : job.templateKey === 'venue_owner' ? notifiedOwners : null;
      if (!eligible?.(b,room,venueMembers(sql)).includes(current.email)) return false;
      fields = approvalFields(b,room,lseTeacher(directory,b.owner)?.name);
    }
    if (JSON.stringify({...job.fields, venue:fields.venue}) !== JSON.stringify(fields)) return false;
    job.fields = fields;
    return true;
  }
  const deadline = reportDeadline(job);
  const checkExternal = privateDutyLink(job.fields) && !hasSchoolLogin(current,resolver);
  const data = noticeRoster(sql,date,date,!deadline && !checkExternal);
  if (checkExternal && externalDuty(data.days?.[date],current,resolver)) return false;
  if (privateDutyLink(job.fields)) {
    const live = latest(data,date);
    const prior = job.cancelledDuty && first(sql,
      'SELECT prior FROM roster_visible_prior WHERE publication=? AND day=?',publication,date)?.prior;
    if (!live || !dutyAudience(sql,directory,live,prior).canNotifyDuty(current.id,!job.cancelledDuty)) return false;
  }
  if (deadline) {
    if (now >= deadline || !configuredSchoolDay(data.days?.[date])) return false;
    // Compare with the same slot against the current timetable. Suppress a
    // stale success, gap or missed-run warning even on an open school day.
    if (job.summaryState) {
      const prior=priorSummary(sql,summaryPrefix(job));
      if (prior?.status==='sending' || prior?.status==='uncertain') return false;
    }
    const currentReport = rosterNotices({...prefs.timing,smcSummaryTimes:prefs.smcSummaryTimes,date,data,now:job.dueAt,
      mode:'scheduled',contacts:directory}).find(r=>r.key===job.key);
    if (currentReport?.templateKey !== job.templateKey || currentReport.summaryState!==job.summaryState ||
        JSON.stringify(currentReport.fields) !== JSON.stringify(job.fields)) return false;
  }
  if (job.templateKey === 'lse_notice') {
    if (!data.onDuty?.[date]?.includes(current.email) || !job.lse?.staffId) return false;
    const { reportId, absenceId, staffId } = job.lse;
    if (reportId) {
      const email = directory.find(p => p.id === staffId)?.email?.trim().toLowerCase();
      if (!email) return false;
      const teacher = lseTeacher(directory, email);
      if (teacher?.id !== staffId || teacher.name !== job.fields.absent_teacher_name) return false;
      const rows = reportIndex(sql, {role:'user',email}).data.absenceCalendar;
      return rows.some(row => row.id === reportId && row.date === date &&
        row.email === email && row.leaveSchoolEarly === true);
    }
    const day = noticeRoster(sql,date,date).days?.[date];
    return !!day?.absences.some(row => row.id === absenceId && row.staff === staffId &&
      row.typeId === 'lse' && !row.lseReportId) &&
      day.staff.some(row => row.id === staffId && row.name === job.fields.absent_teacher_name);
  }
  if (job.exchangeId) {
    const source = noticeDirectory(contacts(sql))(job.requesterId);
    if (
      !source ||
      source.name !== (job.fields.absent_teacher_name || job.fields.requesting_teacher_name)
    )
      return false;
    const roster = readRoster(sql);
    if (!exchangeCurrent(roster, job, prefs.timing.periodStarts, now, directory,
        providerAvailability(sql,roster.absenceCalendar || [],directory))) return false;
    if (job.templateKey !== 'conditional_relief_instruction') return true;
    const live = latest(roster,date);
    if (!live || !publication || !dutyAudience(sql,directory,publication).canNotifyDuty(current.id,true)) return false;
    const note = roster.exchange?.notes?.find(n=>n.date===date && n.id===job.exchangeId);
    if (!note || job.fields.conditional_instruction !== instructionForNotice(note.text)) return false;
    if (live !== publication) {
      // A new release may include the very same lesson. Retain its queued
      // instruction only when both the assignment and its hours still match.
      const earlier = publishedTimes(sql,publication), next = publishedTimes(sql,live);
      for (const id of job.rowIds) {
        const row = roster.published[date].find(r=>r.id===id);
        if (!earlier?.[row.period] || earlier[row.period]!==next?.[row.period]) return false;
      }
    }
    job.fields.absent_teacher_contact = currentDutiesLink(date,live);
    return true;
  }
  if (job.source) return false; // Retire legacy calendar and duty list notifications.
  if (job.senderId) {
    const from = verifiedUrgentSender(sql, job.fields.sender_contact, date);
    if (!from || from.id !== job.senderId || from.name !== job.fields.sender_name) return false;
  }
  if (publication) {
    if (!data.visibility?.[date]) return false;
    const currentPublication = latest(data, date);
    const period = reminderPeriod(job);
    if (period === null) return false;
    if (currentPublication !== publication || period !== undefined) {
      let origin = noticeOrigins(sql,date,currentPublication).get(ackStaffId);
      if (period !== undefined) {
        if (!origin && currentPublication === publication) origin = {id:currentPublication};
        const starts = dutyStarts(publishedTimes(sql,currentPublication),prefs.timing.periodStarts);
        if (job.expiresAt !== startFor({period},date,starts) ||
            (origin?.held && origin.hours.some(item=>item.period===period))) return false;
        origin = origin?.inherited?.[period] || origin;
      }
      if (!ackStaffId || !job.dutyOrigin || origin?.id !== job.dutyOrigin ||
          !!origin.cancelled !== !!job.cancelledDuty) return false;
    }
    if (ackStaffId && acked(sql, currentPublication, ackStaffId)) return false;
  }
  if (forTeacher.has(job.templateKey)) return !!publication;
  return data.onDuty?.[date]?.includes(current.email);
}
export function nextDispatch(sql, env, now = Date.now()) {
  if (!ready(env) || !config(sql).enabled) return Infinity;
  const due = first(sql, "SELECT MIN(due) AS due FROM wa_jobs WHERE status='queued'").due;
  return Math.min(
    due === null ? Infinity : Math.max(now + 150, due),
    now - (now % minute) + minute + 1000,
  );
}
// The Durable Object also owns editing locks. Only one minute tick and a bounded batch per wake.
export async function dispatch(school, send = fetch, now = Date.now()) {
  const { sql, env } = school;
  if (!ready(env) || !config(sql).enabled) return;
  const tick = Math.floor(now / minute);
  if (school.lastNoticeTick !== tick) {
    school.lastNoticeTick = tick;
    if (tick % 60 === 0) recover(sql, now);
    else sql.exec('DELETE FROM wa_retry WHERE expires<=?', now);
    await timedNotices(sql, now);
  }
  const rows = [
    ...sql.exec(
      "SELECT id FROM wa_jobs WHERE status='queued' AND due<=? ORDER BY due,rowid LIMIT 12",
      now,
    ),
  ];
  if (!rows.length) return;
  const catalog = catalogue(sql);
  const process = async () => {
    while (rows.length && config(sql).enabled) {
      const { id } = rows.shift();
      const row = first(sql, "SELECT payload FROM wa_jobs WHERE id=? AND status='queued'", id);
      if (!row) continue;
      const job = JSON.parse(row.payload);
      if (!valid(sql, job, Math.max(now,Date.now()),true)) {
        finish(sql, id, {
          status: 'cancelled',
          detail:
            'Expired or superseded. Check current recipients, visibility and acknowledgements.',
        });
        continue;
      }
      if (job.menu) {
        await sendMenu(school, job, send);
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
        "UPDATE wa_jobs SET status='sending',at=?,name=?,recipient=?,payload=NULL WHERE id=?",
        Date.now(),
        template.name,
        masked(job.recipient.mobile),
        id,
      );
      const outcome = await submit(env, job.recipient.mobile, template, send);
      finish(sql, id, outcome);
      if (
        outcome.status === 'rejected' &&
        !job.retried &&
        config(sql).enabled &&
        job.expiresAt > Date.now()
      ) {
        sql.exec(
          'INSERT OR IGNORE INTO wa_retry VALUES (?,?,?,?)',
          crypto.randomUUID(),
          id,
          Math.min(job.expiresAt, Date.now() + 15 * minute),
          JSON.stringify(job),
        );
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, process));
}

export function rosterInbox(sql, role, email, data) {
  if (role === 'admin' || role === 'power') return true;
  if (role !== 'user') return false;
  const date = singapore(Date.now());
  return !!(data || noticeRoster(sql, date, date, true)).onDuty?.[date]?.includes(email);
}

function retry(sql, env, body, actor, now) {
  if (!ready(env) || !config(sql).enabled || !uuid(body.id) || !uuid(body.requestId))
    throw new Problem('Check the message and automatic dispatch setting.');
  const key = 'retry:' + actor + ':' + body.requestId;
  if (first(sql, 'SELECT 1 FROM wa_jobs WHERE id=?', key)) return;
  const row = first(
    sql,
    "SELECT r.payload,r.original FROM wa_retry r JOIN wa_jobs j ON j.id=r.original WHERE r.id=? AND r.expires>? AND j.status='rejected'",
    body.id,
    now,
  );
  if (!row) throw new Problem('This message is no longer eligible for a retry.', 409);
  const job = JSON.parse(row.payload);
  if (!valid(sql, job, now))
    throw new Problem('The recipient, schedule or visibility has changed.', 409);
  sql.exec('DELETE FROM wa_retry WHERE id=?', body.id);
  sql.exec('INSERT INTO wa_retry_attempts VALUES(?,?)',row.original,key);
  log(
    sql,
    key,
    actor,
    job.templateKey,
    masked(job.recipient.mobile),
    'queued',
    'Manual retry',
    now,
    JSON.stringify({ ...job, retried: true }),
  );
}

// Preview only the current visible publication, with the same contract checks as dispatch.
// A preview neither acknowledges a duty nor creates jobs.
function preview(sql, date, now, user) {
  if (
    typeof date !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    !new Date(date).toISOString().startsWith(date)
  )
    throw new Problem('Choose a valid date.');
  const data = noticeRoster(sql, date, date);
  const messages = [];
  const {enabled,timing,smcSummaryTimes} = preferences(sql);
  const templates = catalogue(sql);
  const common = {
    ...timing,smcSummaryTimes,
    date,
    data,
    now,
    contacts: contacts(sql),
    onBlocked: ({ templateKey, reason }) =>
      messages.push({ templateKey, status: 'Blocked', detail: reason }),
  };
  const publication = latest(data,date);
  if (publication) {
    common.audience = dutyAudience(sql,common.contacts,publication);
    common.dutyStarts = dutyStarts(publishedTimes(sql,publication));
  }
  const jobs = rosterNotices({ ...common, periodStarts:common.dutyStarts || common.periodStarts, mode: 'resend' });
  if (user.role === 'admin' || data.onDuty?.[date]?.includes(user.email)) {
    const id = latest(data, date);
    const acknowledgements = {
      [id]: id
        ? Object.fromEntries(
            [...sql.exec('SELECT staff FROM wa_ack WHERE publication=?', id)].map((r) => [
              r.staff,
              true,
            ]),
          )
        : {},
    };
    jobs.push(
      ...rosterNotices({
        ...common,
        mode: 'scheduled',
        acknowledgements,
        origins: dutyOrigins(sql, date, id),
      }),
    );
  }
  for (const job of jobs) {
    const { templateKey, recipient, fields } = job;
    const item = {
      templateKey,
      recipient: masked(recipient.mobile),
      status: enabled.includes(job.ruleKey || templateKey) ? 'Preview' : 'Category off',
    };
    try {
      templateFor(templateKey, fields, templates);
      item.fields = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          /url|token|contact/i.test(key) ? '[Private link or contact]' : value,
        ]),
      );
    } catch (e) {
      item.status = 'Blocked';
      item.detail = e.message;
    }
    messages.push(item);
  }
  return { messages };
}

const menuRows = schoolMenu.action.sections[0].rows;
const selections = new Map(
  menuRows.flatMap(({ id, title }, i) =>
    [id, title.toLowerCase(), title.slice(3).toLowerCase(), String(i + 1)].map((k) => [
      k,
      String(i + 1),
    ]),
  ),
);

// A signed Meta sender must match exactly one Contacts profile. Never match a
// timetable name or trust a profile name or number supplied in a message.
export function verifiedUrgentSender(sql, from, date) {
  const profiles = [];
  for (const { staff, data } of sql.exec('SELECT staff,data FROM contact_profiles')) {
    const profile = JSON.parse(data);
    const mobile = String(profile.mobile || '').replace(/[ +()-]/g, '');
    if ((/^[89]\d{7}$/.test(mobile) ? '65' + mobile : mobile) === from) profiles.push(staff);
  }
  if (profiles.length !== 1) return null;
  const [id] = profiles;
  const directory = contacts(sql);
  const row = noticeDirectory(directory)(id);
  const staff = noticeRoster(sql, date, date).days?.[date]?.staff?.find((p) => p.id === id);
  if (staff?.group === 'Daily ad hoc')
    return String(staff.available ?? '').trim() && row?.mobile === from ? row : null;
  return row?.mobile === from &&
    /^[^@\s]+@gsps\.edu\.sg$/.test(row.email) &&
    noticeDirectory(directory)(row.email, true)?.id === id
    ? row
    : null;
}

// Only trusted, deduplicated webhook events reach this transaction.
export function inboxAlert(school, event) {
  const { sql, env } = school;
  if (!ready(env) || !config(sql).enabled) return;
  const now = Date.now(),
    date = singapore(now);
  const { from, id, timestamp } = event;
  if (timestamp > now + minute || timestamp < now - 10 * minute) return;
  const { menu, enabled } = preferences(sql);
  const text = (event.text || '').trim();
  const selected = selections.get(event.selection || text.toLowerCase());
  const respond = (body = schoolMenu.body.text, kind = 'text') => {
    const key = 'menu:' + id;
    log(
      sql,
      key,
      'Roster',
      'School menu',
      masked(from),
      'queued',
      date,
      now,
      JSON.stringify({
        key,
        menu: true,
        to: from,
        text: body,
        kind,
        ...(kind === 'contacts' ? { office: menu.links[3].url } : {}),
        expiresAt: timestamp + 10 * minute,
      }),
    );
  };
  function notify(e) {
    const jobs = rosterNotices({
      mode: 'event',
      now,
      date,
      contacts: contacts(sql),
      data: noticeRoster(sql, date, date, true),
      event: { id, ...e },
      onBlocked: blocked(sql, 'Roster'),
    });
    if (e.type === 'urgent_forward') for (const job of jobs) job.senderId = e.senderId;
    enqueue(sql, jobs, {}, 'Roster');
    return jobs.length;
  }
  if (!menu.enabled) {
    if (!event.menuResponse && enabled.includes('inbox_alert')) {
      const sender = verifiedUrgentSender(sql, from, date);
      notify({ type: 'inbox_alert', senderId: sender?.id || 'unknown-thread-' + event.threadId });
    }
    return;
  }

  sql.exec('DELETE FROM wa_menu_rate WHERE at<=?', now - minute);
  const { attempts } = first(
    sql,
    'INSERT INTO wa_menu_rate VALUES(?,?,1) ON CONFLICT(phone) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
    from,
    now,
  );
  if (attempts > 6) {
    if (attempts === 7)
      respond(
        'Please wait a minute before sending another menu request. For urgent help, call the school directly.',
      );
    return;
  }
  const session = first(sql, 'SELECT staff,at,until FROM wa_menu_sessions WHERE phone=?', from);
  if (session && timestamp < session.at) return;
  const clear = () => sql.exec('DELETE FROM wa_menu_sessions WHERE phone=?', from);
  const showMenu = () => respond(schoolMenu.body.text, 'interactive');
  if (selected || /^(menu|cancel)$/i.test(text) || !session || now >= session.until) {
    clear();
    if (selected === '5') return respond('General Office · ' + menu.links[3].url, 'contacts');
    const item = menu.links[['1', '3', '4'].indexOf(selected)];
    if (item)
      return respond(
        item.label +
          ': ' +
          item.url +
          (item.key === 'absence' && item.url === 'https://gsis.gsps.edu.sg/v2/roster/'
            ? '#Report'
            : ''),
      );
    if (selected !== '2') return showMenu();
  }
  // A stale or unrecognised button is never forwarded as urgent content.
  if (!selected && (event.selection || (event.type && event.type !== 'text') || !text))
    return respond(
      'Please type your urgent message as text. Voice notes, pictures and attachments are not forwarded.',
    );
  const sender = verifiedUrgentSender(sql, from, date);
  const office = menu.links[3].url;
  if (!sender || (!selected && sender.id !== session.staff)) {
    clear();
    return respond(
      'Urgent Message is available only to registered staff and engaged relief teachers with one matching school record. Call ' +
        office +
        '.',
    );
  }
  const duty = noticeRoster(sql, date, date, true).onDuty?.[date] || [];
  const resolve = noticeDirectory(contacts(sql));
  if (!enabled.includes('urgent_forward') || !duty.some((mail) => resolve(mail, true))) {
    clear();
    return respond('No duty officer available. Call ' + office + '.');
  }
  if (selected === '2') {
    sql.exec(
      'INSERT INTO wa_menu_sessions VALUES(?,?,?,?)',
      from,
      sender.id,
      timestamp,
      timestamp + 15 * minute,
    );
    return respond(
      'Type your urgent message for the Relief Team within 15 minutes. Duty officers will receive your name, phone number and text. Reply Cancel to stop.',
    );
  }
  clear();
  let queued = 0;
  const parts = text.replace(/\s+/gu, ' ').match(/[\s\S]{1,730}(?![\uDC00-\uDFFF])/g);
  for (const [index, part] of parts.entries())
    queued += notify({
      type: 'urgent_forward',
      senderId: sender.id,
      id: id + ':' + index,
      message: parts.length === 1 ? part : '(' + (index + 1) + '/' + parts.length + ') ' + part,
    });
  respond(
    queued
      ? 'Queued for duty officers. Delivery is unconfirmed. For immediate help, call ' +
          office +
          '.'
      : 'No duty officer available. Call ' + office + '.',
  );
}

async function sendMenu(school, job, send) {
  const { sql, ctx, env } = school;
  const key = job.key;
  ctx.storage.transactionSync(() => {
    sql.exec("UPDATE wa_jobs SET status='sending',at=?,payload=NULL WHERE id=?", Date.now(), key);
    const row = first(
      sql,
      "INSERT INTO wa_messages(phone,at,direction,type,text,actor,status,detail,requestKey) VALUES(?,?,'out',?,?,'Roster','sending','Waiting for Meta.',?) RETURNING id",
      job.to,
      Date.now(),
      job.kind || 'text',
      job.text,
      key,
    );
    sql.exec('UPDATE wa_threads SET lastId=? WHERE phone=?', row.id, job.to);
  });
  const result = ['interactive', 'contacts'].includes(job.kind)
    ? await submitMenu(env, job.to, job.office, send)
    : await submitText(env, job.to, job.text, send);
  ctx.storage.transactionSync(() => {
    sql.exec(
      'UPDATE wa_messages SET status=?,detail=?,receipt=? WHERE requestKey=?',
      result.status,
      result.detail,
      result.receipt || null,
      key,
    );
    finish(sql, key, result);
  });
}

// Keep the exact contact server side. A mobile change that keeps the last four
// digits must invalidate an open review. Eviction requires another preview.
const openReviews = new WeakMap();
function reviewKey(school,actor,publication,job,now,revision) {
  let map = openReviews.get(school);
  if (!map) openReviews.set(school,map=new Map());
  const key = JSON.stringify([actor,publication,job.recipient.id]);
  const identity = JSON.stringify([job.recipient,job.templateKey,job.fields,revision]);
  const saved = map.get(key);
  if (saved?.identity === identity && now < saved.until) return saved.id;
  const id = crypto.randomUUID();
  if (map.size >= 4096) {
    for (const [k, v] of map) if (now >= v.until) map.delete(k);
    if (map.size >= 4096) map.delete(map.keys().next().value);
  }
  map.set(key,{id,identity,until:now+5*minute});
  return id;
}

// Daily Notify uses the last visible snapshot, never an unpublished edit or client-supplied phone.
async function dailyNotices(school, user, body, now) {
  const { sql, env } = school;
  const { date } = body;
  if (
    typeof date !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    !new Date(date).toISOString().startsWith(date)
  )
    throw new Problem('Choose a valid date.');
  const data = noticeRoster(sql, date, date);
  if (user.role !== 'admin' && !data.onDuty?.[date]?.includes(user.email))
    throw new Problem(
      'Only an administrator or the duty officer can review individual messages.',
      403,
    );
  if (body.operation === 'publicationPreview') {
    if (!config(sql).enabled || !ready(env))
      throw new Problem('WhatsApp dispatch is off. Choose quiet publication or contact an administrator.',409);
    if (date < singapore(now)) throw new Problem('Choose quiet publication for a past date.',409);
    return previewPublication(sql,data,date,body.mode,user.email,now,releaseSettings(sql));
  }
  const publication = latest(data, date);
  if (!publication || !data.visibility?.[date])
    throw new Problem('Make the roster visible before reviewing published notices.', 409);
  const prefs = preferences(sql);
  const predecessor = first(sql,'SELECT prior FROM roster_visible_prior WHERE publication=? AND day=?',publication,date);
  const directory = contacts(sql);
  const audience = dutyAudience(sql,directory,publication,predecessor?.prior);
  const times = publishedTimes(sql,publication), priorTimes = publishedTimes(sql,predecessor?.prior);
  const options = { date, now, data, contacts:directory, ...prefs.timing, audience,
    periodStarts:dutyStarts(times,prefs.timing.periodStarts), priorStarts:dutyStarts(priorTimes) };
  const priorRows = visiblePredecessor(sql,date,publication);
  const origins = noticeOrigins(sql,date,publication);
  const previousRows = audience.priorRows(priorRows || [],data.published[date]);
  const resolver = noticeDirectory(options.contacts);
  const jobsByStaff = jobs => new Map(jobs.map(job => [job.recipient.id,job]));
  const timetableNotices=new Map([...origins].filter(([,o])=>o.morning?.active)
    .map(([id,o])=>[id,o.morning.summary]));
  if (prefs.enabled.includes('stapler_timetable')) options.timetableNotices=timetableNotices;
  const jobs = jobsByStaff(rosterNotices({ ...options, mode:'resend' }));
  // For older releases without visibility evidence, keep individual review.
  // The absence of a known predecessor is not evidence of a first publication.
  const changes = jobsByStaff(priorRows === undefined ? [] : rosterNotices({
    ...options, mode:'publish', previous:{ published:{ [date]:previousRows } },
    timingChanges:changedHours(previousRows,data.published[date],priorTimes,times,origins),
  }));
  const groups = new Map();
  const enabled = !!config(sql).enabled && ready(env);
  const catalog = catalogue(sql);
  for (const row of data.published?.[date] || []) {
    const id = row.coverStaffId;
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, { id, name: row.cover, periods: [] });
    groups.get(id).periods.push('P' + row.period + ' ' + row.className);
  }
  for (const row of priorRows || []) {
    const id = row.coverStaffId;
    if (id && !groups.has(id)) groups.set(id,{ id, name:row.cover, periods:[] });
  }
  for (const id of timetableNotices.keys()) {
    if (!groups.has(id)) groups.set(id,{id,name:directory.find(p=>p.id===id)?.name || 'Teacher',periods:[]});
    groups.get(id).timetableChanged=true;
  }
  const priorJobs = new Map();
  for (const [staff,origin] of origins) {
    // A later release may change a different teacher while this job is pending.
    const receipt = dutyReceipt(sql,date,origin.id,staff,publication,origin.previous);
    if (!receipt) continue;
    priorJobs.set(staff,receipt);
    if (origin.cancelled && !groups.has(staff)) {
      const contact = options.contacts.find(r=>r.id===staff);
      groups.set(staff,{id:staff,name:contact?.name || 'Previous teacher',periods:[],carried:true});
    }
  }
  const messages = [], batch = [], reviews = [];
  const heldRecipients=new Map();
  const held=heldDutyNotices(sql,date,heldRecipients);
  for (const row of groups.values()) {
    if (row.carried) {
      messages.push({...row,...priorJobs.get(row.id),summary:'Cover cancelled in an earlier release',
        acknowledged:false,canSend:false});
      continue;
    }
    const change = changes.get(row.id);
    const job = change || jobs.get(row.id);
    const prior = priorJobs.get(row.id) || (job && currentAttempt(sql,job.key));
    const origin = origins.get(row.id)?.id || publication;
    const key = 'manual:' + origin + ':' + row.id;
    const manual = currentAttempt(sql,key,'manual:' + publication + ':' + row.id);
    const acknowledged = acked(sql, publication, row.id);
    let problem = '';
    const external = externalDuty(data.days?.[date],resolver(row.id),resolver) &&
      audience.canUsePrivateLink(row.id,row.periods.length>0);
    if (date < singapore(now)) problem = 'Expired';
    else if (external) problem = privateDutyReason(row.periods.length);
    else if (row.timetableChanged && !row.periods.length && !options.timetableNotices) problem='Timetable category off';
    else if (row.timetableChanged && !row.periods.length && date!==singapore(now)) problem='Review on the duty date';
    else if (!audience.canNotifyDuty(row.id,row.timetableChanged || row.periods.length>0)) problem = accountWarning;
    else if (!job) problem = 'Check contact or shared number';
    else if (!prefs.enabled.includes(job.templateKey)) problem = 'Category off';
    else if (!enabled) problem = 'Dispatch off';
    else if (!acknowledged && !manual) {
      try {
        templateFor(job.templateKey, job.fields, catalog);
      } catch (e) {
        problem = e.message;
      }
    }
    // A provider failure on this delivery overrides the provisional
    // accepted state. Only individual review can reconsider a failed job.
    const alreadyShown=prior?.status!=='failed' && origins.get(row.id)?.morning?.alreadyShown;
    const status = held.get(row.id) || manual?.status || prior?.status ||
      (alreadyShown?'Earlier notice or acknowledgment':'No send recorded');
    const canSend =
      !alreadyShown && !problem &&
      !manual &&
      !acknowledged &&
      ['No send recorded','cancelled','blocked','failed'].includes(status);
    const currentNumber=job ? masked(job.recipient.mobile) : '';
    const recorded=heldRecipients.get(row.id) || manual?.recipient || prior?.recipient;
    const recipient=currentNumber && !canSend && recorded ? recorded : currentNumber;
    const previousRecipient=canSend && recorded && recorded!==currentNumber ? recorded : '';
    const summary = noticeSummary(job);
    const reviewId = canSend ? reviewKey(school,user.email,publication,job,now,prefs.revision) : null;
    const review = canSend && change && !prior && summary
      ? { staff:row.id, name:row.name, recipient, template:change.templateKey, summary, reviewId } : null;
    if (review) {
      reviews.push(review);
      batch.push({...change,key:automaticKey(date,origin,row.id)});
    }
    messages.push({
      ...row,
      ...(!acknowledged && origins.get(row.id)?.held && {timingHeld:true}),
      ...(external && row.periods.length && date >= singapore(now) ? {needsPrivateLink:true} : {}),
      ...(summary ? { summary } : {}),
      ...(review ? { review } : {}),
      ...(reviewId ? {reviewId} : {}),
      ...(previousRecipient && {previousRecipient}),
      recipient,
      status,
      problem,
      acknowledged,
      canSend,
    });
    if (body.operation !== 'dailySend' || body.staff !== row.id) continue;
    if (!uuid(body.requestId) || body.publication !== publication)
      throw new Problem('Refresh this publication first.', 409);
    if (manual)
      throw new Problem(
        'This teacher has already been sent a manual notice for these duties.',
        409,
      );
    if (!canSend || body.reviewId !== reviewId || body.recipient !== masked(job.recipient.mobile) || body.status !== status)
      throw new Problem('The message has changed or is unavailable. Review before sending.', 409);
    school.ctx.storage.transactionSync(() => enqueue(sql, [{ ...job, key }], data, user.email));
    await school.scheduleExpiry();
    return { queued: true };
  }
  if (body.operation === 'dailySend')
    throw new Problem('This assignment is no longer current.', 409);
  if (body.operation === 'dailyBatch') {
    // No await between reading the authorised snapshot and committing the batch.
    // Reuse the automatic job keys. A lost reply cannot create a second send.
    if (!uuid(body.requestId) || !batch.length || publication !== body.publication ||
        !Array.isArray(body.reviews) || JSON.stringify(body.reviews) !== JSON.stringify(reviews))
      throw new Problem('The release, recipients or delivery status changed. Review WhatsApp status again.',409);
    school.ctx.storage.transactionSync(() => enqueue(sql, batch, data, user.email));
    await school.scheduleExpiry();
    return { queued:batch.length };
  }
  return { messages, enabled, publication, knownRelease:priorRows !== undefined,
    ...(audience.legacyAccount && {legacyAccount:true}) };
}
