import { morningReview } from './wa-morning.mjs';
import { dutyAudience, uniqueAccounts } from './roster-duty-accounts.mjs';
import { exchangeEvents } from './roster-exchange.mjs';
// A release review is private to this Durable Object. The server chooses all
// destinations and content. A restart, stale preview or intervening edit requires
// a fresh review. Only the released snapshot and its mode enter Roster history.
import { display } from '../public/suite-roster-policy.js';
import { Problem } from './classes.mjs';
import { changedHours, duties, lastVisible, publishedRules } from './suite-roster-ack.mjs';
import { dutyStarts, publicationTimes, publishedTimes } from './roster-duty-times.mjs';
import { templateFor } from './wa-catalog.mjs';
import { directionNotices, rosterNotices } from './wa-roster.mjs';

const reviews = new WeakMap();
const stale = () => new Problem('The publication or WhatsApp review changed. Review the recipients again.',409);
export const automaticKey = (date,id,staff) =>
  ['roster',date,'publication:' + id,staff].map(encodeURIComponent).join(':');

// A newer publication can replace the origin for a changed duty. It cannot
// resolve an in flight or uncertain submission to this teacher on this date.
export function heldDutyNotices(sql,date,recipients) {
  const held=new Map();
  // A retry gets a separate provider receipt. Recover its original duty
  // key before testing the date, even after the payload was cleared.
  for (const row of sql.exec(`SELECT * FROM (
      SELECT coalesce(l.original,j.id) AS id,j.status,j.recipient,j.rowid AS position
      FROM wa_jobs j LEFT JOIN wa_retry_attempts l ON l.attempt=j.id
      WHERE j.status IN ('sending','uncertain')) h
    WHERE id GLOB ? OR id GLOB ? OR (id GLOB 'manual:*' AND EXISTS
        (SELECT 1 FROM roster_visible_prior WHERE day=? AND publication=
          substr(h.id,8,instr(substr(h.id,8),':')-1)))
    ORDER BY position`,'roster:'+date+':publication%3A*','roster:'+date+':directions%3A*',date)) {
    let staff;
    if (row.id.startsWith('manual:')) {
      staff=row.id.slice(row.id.indexOf(':',7)+1);
    } else {
      staff=row.id.split(':')[3];
      if (!staff) continue;
      try { staff=decodeURIComponent(staff); }
      catch { /* An older key can already be plain text. */ }
    }
    held.set(staff,row.status);
    recipients?.set(staff,row.recipient);
  }
  return held;
}

// Keep both attempts for audit. The result of a retry supersedes its
// rejection only for that exact notice, never for a separate instruction.
export function currentAttempt(sql,...keys) {
  const [row]=sql.exec(`SELECT coalesce(a.status,j.status) AS status,
      coalesce(a.recipient,j.recipient) AS recipient
    FROM wa_jobs j LEFT JOIN wa_retry_attempts l ON l.original=j.id
    LEFT JOIN wa_jobs a ON a.id=l.attempt
    WHERE j.id IN (${keys.map(()=>'?').join(',')})
    ORDER BY coalesce(a.status,j.status) IN ('uncertain','sending','queued','rejected') DESC,
      coalesce(a.at,j.at) DESC,coalesce(a.rowid,j.rowid) DESC LIMIT 1`,...keys);
  return row;
}

export function dutyReceipt(sql,date,id,staff,publication=id,previous) {
  // An assignment and a separate instruction can both have receipts. An
  // accepted message must never cover up a pending or uncertain submission.
  const row = currentAttempt(sql,
    'manual:' + id + ':' + staff, automaticKey(date,id,staff),
    ['roster',date,'directions:' + id,staff].map(encodeURIComponent).join(':'),
    'manual:' + publication + ':' + staff,
  );
  if (!row && previous) {
    const old = dutyReceipt(sql,date,previous.id,staff,previous.publication);
    if (['sending','uncertain'].includes(old?.status)) return old;
  }
  return row;
}

export function noticeSummary(job) {
  const fields = job?.fields;
  return fields && (fields.change_details || fields.changed_or_cancelled_duties ||
    fields.lessons_periods_venues || fields.lesson_period_start_venue ||
    (fields.conditional_instruction && 'Lesson instructions · ' + fields.class + ' · ' + fields.period_and_time));
}

export function lessonEventNotices(options,event) {
  const jobs = rosterNotices({ ...options, mode:'event', date:event.date, event });
  for (const job of jobs) {
    job.exchangeId = event.noteId || event.id;
    job.rowIds = event.rowIds;
    job.requesterId = event.requesterId || event.absentStaffId;
    if (event.publicationId) job.publication=event.publicationId;
  }
  return jobs;
}

// Duties alone cannot identify a suspended timetable. Even a change
// affecting only a teacher without cover must invalidate the review.
function appliedReview(sql,day,contacts) {
  if (!day?.staplerDate || day.staplerDate!==day.date) return;
  const [table]=sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_applied'");
  const [saved]=table ? sql.exec('SELECT MAX(version) AS version FROM stapler_applied WHERE day=?',day.date) : [];
  const staff=new Set(day.staff.map(p=>p.id));
  const links=[...uniqueAccounts(contacts)].filter(([,id])=>staff.has(id)).sort(([a],[b])=>a.localeCompare(b));
  return [day.date,saved?.version,links,day.absences.map(a=>[a.staff,a.periods])];
}

function plan(sql,previous,record,actor,now,{prefs,contacts,catalog,masked}) {
  const {id,date,rows,noticeMode} = record;
  const prior = lastVisible(sql,previous,date);
  const audience = dutyAudience(sql,contacts,undefined,prior.id);
  prior.rows = audience.priorRows(prior.rows,rows);
  const rules = (previous.customInstructions || []).filter(r=>r.enabled);
  const earlier = publishedRules(sql,prior.id);
  const before = duties(prior.rows,earlier), after = duties(rows,rules);
  const priorTimes = publishedTimes(sql,prior.id), nextTimes = publicationTimes(sql,previous,record,now);
  const timingChanges = changedHours(prior.rows,rows,priorTimes,nextTimes);
  // A changed instruction already has its own alert. Do not manufacture a
  // second assignment notice when the teacher's cover itself is unchanged.
  const includeUnchanged = new Set();
  const acknowledged = new Set(prior.id
    ? [...sql.exec('SELECT staff FROM wa_ack WHERE publication=?',prior.id)].map(r=>r.staff) : []);
  const pending = new Map();
  for (const [staff,signature] of after) {
    const same = before.get(staff) === signature && !timingChanges.has(staff);
    if (same && noticeMode === 'all') includeUnchanged.add(staff);
    const origin = prior.origins.get(staff);
    if (origin?.held && !acknowledged.has(staff) && (!same || noticeMode === 'all')) pending.set(staff,origin);
  }
  const reviewedTimes = pending.size
    ? changedHours(prior.rows,rows,priorTimes,nextTimes,pending) : timingChanges;
  const names = new Map([...prior.rows,...rows].map(r=>[r.coverStaffId,r.cover]));
  const morning=morningReview(sql,previous.days[date],record,prior,contacts,nextTimes,rules,acknowledged,
    (staff,origin)=>dutyReceipt(sql,date,origin.id,staff,prior.id,origin.previous),now,prefs.enabled.includes('stapler_timetable'));
  for (const p of previous.days[date].staff) names.set(p.id,p.name);
  for (const staff of morning.notices.keys()) {
    const old=prior.origins.get(staff)?.morning;
    if (!old?.active || old.material.signature!==morning.entries.get(staff).material.signature)
      includeUnchanged.delete(staff);
  }
  const messages = [], skipped = [], jobs = [], templates = [];
  const options = {
    ...prefs.timing, periodStarts:dutyStarts(nextTimes), now, date, contacts, audience, timingChanges:reviewedTimes, priorStarts:dutyStarts(priorTimes),
    data:{days:previous.days,published:{[date]:rows},archive:[record],visibility:{[date]:true}},
    previous:{published:{[date]:prior.rows}},
    onBlocked: ({id,reason,privateDuty}) => skipped.push({name:names.get(id) || 'Lesson instruction',reason:privateDuty ? reason : 'Check contact or shared number'}),
  };
  // Only the intended cover sees the note text. The publisher reviews its
  // recipient, lesson and time, with the same count that will enter the queue.
  const notes=previous.exchange?.notes?.filter(note=>note.date===date) || [];
  const events=exchangeEvents({...options.data,exchange:{notes}},
    {...options.previous,exchange:{notes},visibility:{[date]:!!prior.id}},options.periodStarts,now);
  const candidates = [
    ...rosterNotices({...options,mode:'publish',includeUnchanged,timetableNotices:morning.notices}),
    ...[...directionNotices(options,rules,earlier),...events.flatMap(event=>lessonEventNotices(options,event))]
      .filter(job=>!morning.notices.has(job.recipient.id)),
  ];
  const held=heldDutyNotices(sql,date);
  for (const job of candidates) {
    const {recipient,fields,templateKey,ruleKey} = job;
    const {name,id:staff} = recipient;
    // A quiet publication can leave unchanged duties without any receipt.
    // Give their first bulk notice the original duty key so another release
    // cannot lose track of a pending or uncertain provider response.
    let reason;
    if (!prefs.enabled.includes(ruleKey || templateKey)) reason = 'Category off';
    else if (held.has(staff)) reason = 'Earlier notice · '+held.get(staff)+'. Check delivery before sending again.';
    else if (includeUnchanged.has(staff) || (job.timingUpdate && before.get(staff)===after.get(staff))) {
      const basis = prior.origins.get(staff);
      const origin = basis?.id || prior.id;
      const priorJob = dutyReceipt(sql,date,origin,staff,prior.id,basis?.previous);
      if (includeUnchanged.has(staff)) {
        if (acknowledged.has(staff)) reason = 'Acknowledged';
        else if (priorJob) reason = 'Earlier notice · ' + priorJob.status;
        else job.key = automaticKey(date,origin,staff);
      } else if (['sending','uncertain'].includes(priorJob?.status)) {
        reason = 'Earlier notice · ' + priorJob.status + '. Check delivery before sending again.';
      }
    }
    if (!reason) {
      try { templates.push(templateFor(templateKey,fields,catalog)); }
      catch (error) { reason = error.message; }
    }
    if (reason) {
      skipped.push({name,reason});
      continue;
    }
    const summary = noticeSummary(job);
    messages.push({name,recipient:masked(recipient.mobile),summary,template:ruleKey || templateKey});
    jobs.push(job);
  }
  // Keep the original relief delivery evidence first when an account
  // also has a separate reason to withhold its timetable notification.
  skipped.push(...morning.skipped);
  const [connection] = sql.exec('SELECT generation FROM wa_connection WHERE id=1');
  const identity = JSON.stringify([
    actor,date,noticeMode,connection?.generation,prior.id,previous.visibility?.[date],rows,rules,prefs.revision,templates,skipped,
    priorTimes,nextTimes,[...morning.entries],appliedReview(sql,previous.days[date],contacts),
    jobs.map(job=>[job.key,job.recipient,job.templateKey,job.fields,job.ruleKey,job.expiresAt]),
  ]);
  return {jobs,identity,messages,skipped,morning:morning.entries};
}

export function previewPublication(sql,previous,date,mode,actor,now,settings) {
  if (!['all','changed'].includes(mode)) throw new Problem('Choose a publication audience.');
  const day = previous.days?.[date];
  if (!day) throw new Problem('Save this day before reviewing WhatsApp notices.',409);
  const release = {id:crypto.randomUUID(),noticeMode:mode};
  const record = {...release,date,rows:display(day)};
  const {identity,messages,skipped} = plan(sql,previous,record,actor,now,settings);
  let saved = reviews.get(sql);
  if (!saved) reviews.set(sql,saved=new Map());
  let size = identity.length;
  for (const [key,entry] of saved) {
    if (now >= entry.until) saved.delete(key);
    else size += entry.identity.length;
  }
  while (saved.size && (size > 4000000 || saved.size >= 64)) {
    const [key,entry] = saved.entries().next().value;
    size -= entry.identity.length;
    saved.delete(key);
  }
  saved.set(release.id,{identity,until:now+300000});
  return {release,messages,skipped};
}

// Called synchronously inside the source save transaction, before advancing
// acknowledgement origins. Never trust a submitted phone, job or recipient list.
export function reviewedPublication(sql,previous,record,actor,now,settings) {
  if (record.noticeMode === 'quiet') {
    const {date}=record,day=previous.days?.[date];
    if (!day?.staplerDate) return {jobs:[]};
    const prior=lastVisible(sql,previous,date);
    const ack=new Set(prior.id?[...sql.exec('SELECT staff FROM wa_ack WHERE publication=?',prior.id)].map(r=>r.staff):[]);
    const morning=morningReview(sql,day,record,prior,settings.contacts,publicationTimes(sql,previous,record,now),
      (previous.customInstructions || []).filter(r=>r.enabled),ack,
      (staff,origin)=>dutyReceipt(sql,date,origin.id,staff,prior.id,origin.previous),now,settings.prefs.enabled.includes('stapler_timetable'));
    return {jobs:[],morning:morning.entries};
  }
  const review = reviews.get(sql)?.get(record.id);
  if (!review || now >= review.until || !settings) throw stale();
  const {identity,jobs,morning} = plan(sql,previous,record,actor,now,settings);
  if (identity !== review.identity) throw stale();
  return {jobs,morning};
}

// Cancellation has to happen on hide. Dequeue validation alone misses a
// hide followed by a quick reveal. Preserve in-flight and uncertain receipts.
export function cancelHiddenNotices(sql,previous,data) {
  for (const date of Object.keys(previous.visibility || {})) {
    if (previous.visibility[date] !== true || data.visibility?.[date] === true) continue;
    // The private link table is created on first use. Invalidate the grant
    // even if no one opens it during the hidden interval. Retain wa_ack.
    if ([...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_external_links'")].length)
      sql.exec('DELETE FROM roster_external_links WHERE date=?',date);
    sql.exec("UPDATE wa_jobs SET status='cancelled', detail='Roster hidden.', payload=NULL " +
      "WHERE status='queued' AND json_extract(payload,'$.date')=? AND json_extract(payload,'$.publication') IS NOT NULL",date);
    sql.exec("DELETE FROM wa_retry WHERE json_extract(payload,'$.date')=? AND json_extract(payload,'$.publication') IS NOT NULL",date);
  }
}
