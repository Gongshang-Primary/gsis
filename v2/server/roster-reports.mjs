import {arrangementPreview,checkPlan} from './roster-arrangements.mjs';
import {contacts} from './wa.mjs';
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
  if (payload.length > (Array.isArray(input.ids) || input.plan || input.aliases || input.generalNotes || before?.plan ? 524288 : 4096)) throw new Problem('Invalid absence request.');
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
    data = prepareReports(sql,user,input,previous);
  } catch (e) {
    if(e instanceof Problem) throw e;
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

function prepareReports(sql,user,input,previous) {
  const {aliases=[input.alias], plan=[], generalNote='', generalNotes=[], otherReason='', reliefRequired=true, ...base}=input;
  const editing=Object.hasOwn(input,'id') || Object.hasOwn(input,'ids');
  if(editing && ['aliases','plan','generalNote','generalNotes','otherReason','reliefRequired'].some(k=>Object.hasOwn(input,k)))
    throw new Problem('Review this report separately before editing.');
  if(!Array.isArray(aliases) || !aliases.length || aliases.length>366 ||
      (input.aliases && aliases[0]!==input.alias) || typeof reliefRequired!=='boolean' ||
      typeof generalNote!=='string' || generalNote.length>1000 || typeof otherReason!=='string' ||
      otherReason.length>250 || !Array.isArray(plan) || plan.length>6222 || (!reliefRequired && plan.length))
    throw new Problem('Check the report details.');
  const starts=preferences(sql).timing.periodStarts;
  let data=previous;
  const offset=previous.absenceCalendar?.length || 0;
  for(const alias of aliases){
    data=apply({absenceEntry:input.aliases?{...base,alias}:base},data,user,starts);
    if(data.absenceCalendar.length-offset>366) throw new Problem('Submit up to 366 teacher dates at a time.');
  }
  if(editing) return data;
  const rows=data.absenceCalendar.slice(offset);
  const notes=new Map();
  if(!Array.isArray(generalNotes) || generalNotes.length>rows.length) throw new Problem('Check the general notes.');
  for(const note of generalNotes){
    const row=rows.find(r=>r.email===note?.email && r.date===note?.date);
    if(!row || notes.has(row) || typeof note.text!=='string' || !note.text.trim() || note.text.length>1000)
      throw new Problem('Check the teachers and dates in the general notes.');
    notes.set(row,note.text.trim());
  }
  const requests=new Set(), absent=new Set();
  const requestedDates=new Set(plan.filter(i=>i?.staffId).map(i=>i.date));
  if(requestedDates.size && aliases.length>1) {
    const batch=new Set(rows.map(r=>r.email));
    for(const p of contacts(sql)) if(batch.has(p.email?.trim().toLowerCase()))
      for(const date of requestedDates) absent.add(JSON.stringify([date,p.id]));
  }
  let used=0;
  for(const row of rows){
    const text=notes.get(row) || generalNote.trim();
    if(text) row.generalNote=text;
    if(otherReason.trim()) row.otherReason=otherReason.trim();
    if(!reliefRequired) row.reliefRequired=false;
    const items=plan.filter(i=>i?.email===row.email && i.date===row.date);
    if(!items.length && !(requestedDates.has(row.date) && aliases.length>1)) continue;
    const view=arrangementPreview(sql,user,row);
    if(view.staffId) absent.add(JSON.stringify([row.date,view.staffId]));
    if(!items.length) continue;
    if(new Set(items.map(i=>i.period)).size!==items.length) throw new Problem('Choose one request per period.');
    row.plan=items.map(({period,lessonId,text='',staffId,combine=false})=>{
      if(!row.periods?.includes(period) || typeof lessonId!=='string' || typeof text!=='string' ||
         text.length>500 || typeof combine!=='boolean' || (staffId!==undefined && typeof staffId!=='string') ||
         (!text.trim() && !staffId) || (combine && !staffId)) throw new Problem('Check the lesson instructions.');
      if(staffId){
        const key=JSON.stringify([row.date,staffId,period]);
        if(requests.has(key)) throw new Problem('Choose different colleagues for simultaneous lessons.');
        requests.add(key);
      }
      return {period,lessonId,
        ...(text.trim()?{text:text.trim()}:{}),...(staffId?{staffId,combine}:{})};
    });
    // Retain the teaching context for the later duty review. Combination details
    // are checked at submission only. A combination still needs an SMC decision.
    const verified=checkPlan(view,items);
    for(const item of row.plan) item.lessonDetails=verified.get(item.period);
    used+=items.length;
  }
  if(used!==plan.length) throw new Problem('Check the teachers and dates in your instructions.');
  for(const key of requests){
    const [date,id]=JSON.parse(key);
    if(absent.has(JSON.stringify([date,id]))) throw new Problem('A colleague in this report cannot provide cover.');
  }
  return data;
}
