import { Problem, uuid } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { apply, view } from './suite-roster.mjs';
import { preferences } from './wa-settings.mjs';
import { changeNotices } from './wa.mjs';

// Internal notification targets must never be serialized into the HTTP response.
export const reportAudience = Symbol('report audience');

export function reportsOnly(sql,base,revision) {
  if (!Number.isSafeInteger(base) || base < 0 || base >= revision) return false;
  const [row]=sql.exec("SELECT count(*) AS n FROM suite_history WHERE module='roster' AND revision>? AND revision<=? AND action IN ('Report absence','Edit report','Cancel report')",base,revision);
  return row.n===revision-base;
}

export function reportChanges(sql,user,revision) {
  const data=reportIndex(sql,user).data;
  return {user,revision,reportRows:view(data,user).absenceCalendar || []};
}

// Suite checks the live role, session and actor before entering this synchronous
// transaction. Only calendar reports may use this path, never timetable edits.
export function reportAbsence(sql, user, body, revision) {
  const { requestId, absenceEntry: input, before, revision: base } = body;
  if (!uuid(requestId) || !input || typeof input !== 'object' ||
      !Number.isSafeInteger(base) || base < 0 || base > revision)
    throw new Problem('Reload your absence form.', 409);
  const index = reportIndex(sql,user);
  const previous = index.data;
  const visibleRows = data => view(data, user).absenceCalendar || [];
  const payload = JSON.stringify([base, input, before]);
  if (payload.length > (Array.isArray(input.ids) ? 524288 : 4096)) throw new Problem('Invalid absence request.');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER, PRIMARY KEY(actor, request))');
  const [prior] = sql.exec('SELECT payload,revision FROM roster_report_receipts WHERE actor=? AND request=?',user.email,requestId);
  if (prior) {
    const saved=JSON.parse(prior.payload);
    const original=Array.isArray(saved) ? prior.payload : saved.payload;
    if (original !== payload) throw new Problem('That receipt is for a different report.',409);
    const rows=visibleRows(previous);
    const current=new Map(rows.map(row=>[row.id,row]));
    if (saved.expected?.some(row=>JSON.stringify(current.get(row.id))!==JSON.stringify(row)))
      throw new Problem('The earlier save succeeded, but a report has since changed or been cancelled. Refresh to review.',409);
    return { revision, applied: prior.revision, rows };
  }
  // Independent requests can share a base revision. An edit must still match
  // the exact authorised record that the user reviewed, including its date.
  if (Object.hasOwn(input,'ids')) {
    const ids=input.ids;
    const current=new Map(visibleRows(previous).map(row=>[row.id,row]));
    if (!Array.isArray(ids) || !Array.isArray(before) || before.length!==ids.length ||
        ids.some((id,i)=>!current.has(id) || JSON.stringify(current.get(id))!==JSON.stringify(before[i])))
      throw new Problem('A selected absence changed. Nothing was deleted. Refresh and review the selection.',409);
  } else if (Object.hasOwn(input,'id')) {
    const row = visibleRows(previous).find(r => r.id === input.id);
    if (!row || JSON.stringify(row) !== JSON.stringify(before))
      throw new Problem('This absence changed. Refresh and check the new times.',409);
  }
  if (!Object.hasOwn(input,'id') && !Object.hasOwn(input,'ids') && before != null)
    throw new Problem('Refresh the report form.',409);
  let data;
  try {
    data = apply({absenceEntry: input},previous,user,preferences(sql).timing.periodStarts);
  } catch (e) {
    throw new Problem(e.message);
  }
  const priorCount=previous.absenceCalendar?.length || 0;
  index.save(data.absenceCalendar);
  sql.exec("INSERT OR REPLACE INTO suite_documents VALUES ('roster',?,'{}')",revision+1);
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)",revision+1,user.email,Date.now(),
    input.cancel ? 'Cancel report' : input.id ? 'Edit report' : 'Report absence');
  // Store the result of this command only, never the actor's whole calendar.
  const expected = input.cancel ? [] : input.id
    ? data.absenceCalendar.filter(row=>row.id===input.id)
    : data.absenceCalendar.slice(priorCount);
  // Only first reports marked by the saved rule enter the WhatsApp outbox.
  // Keep the fast path independent of timetable reads and external services.
  if (!input.id && expected.some(row => row.leaveSchoolEarly === true))
    changeNotices(sql,'roster',{onDuty:data.onDuty,absenceCalendar:expected},{},user.email,revision+1);
  sql.exec('INSERT INTO roster_report_receipts VALUES(?,?,?,?)',user.email,requestId,
    JSON.stringify({payload,expected}),revision+1);
  const audience=new Set([user.email]);
  for (const row of [...expected,...(Array.isArray(before) ? before : before ? [before] : [])]) {
    audience.add(row.email);
    for (const email of data.onDuty?.[row.date] || []) audience.add(email);
  }
  return { revision: revision+1, applied: revision+1, rows: visibleRows(data), [reportAudience]:audience };
}

// Only return evidence of the signed in actor's own writes. The report can
// since have changed, and the actor may no longer have access to its contents.
export function reportReceipts(sql, user, {pending}) {
  if (pending != null && !uuid(pending)) throw new Problem('Invalid receipt reference.');
  const [exists]=sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_report_receipts'");
  if (!exists) return {recent:[],matched:null};
  const [match]=pending
    ? sql.exec('SELECT revision FROM roster_report_receipts WHERE actor=? AND request=?',user.email,pending)
    : [];
  const recent=Array.from(sql.exec(`SELECT h.revision,h.at,h.action
    FROM roster_report_receipts r JOIN suite_history h
      ON h.module='roster' AND h.revision=r.revision AND h.actor=r.actor
    WHERE r.actor=? AND h.action IN ('Report absence','Edit report','Cancel report')
    ORDER BY h.revision DESC LIMIT 20`,user.email));
  return {recent,matched:match?.revision ?? null};
}
