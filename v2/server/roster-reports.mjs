import { affectedPeers, peerUpdates, changedPeers } from './roster-peer-refresh.mjs';
import { retainReview, saveArrangementLinks } from './roster-arrangement-links.mjs';
import {validReportNote,editsGeneralNote,reportPayload,reportReceipt,reportSizeWarning} from '../public/roster-report-size.js';
import {arrangementPreview,arrangementBatch,checkPlan,noteReview} from './roster-arrangements.mjs';
import { combinationDetails, canKeepArrangement, sameSavedLesson, sameProposal } from '../public/roster-arrangements.js';
import { Problem, uuid } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { recordAbsence, view, checkReportDate, reportEditor } from './suite-roster.mjs';
import { reconcileReports } from './roster-reconciliation.mjs';
import { selectedHours } from '../public/roster-report-hours.js';
import { preferences } from './wa-settings.mjs';
import { changeNotices } from './wa.mjs';

// Internal notification targets must never be serialized into the HTTP response.
export const reportAudience = Symbol('report audience');

export function reportsOnly(sql,base,revision) {
  if (!Number.isSafeInteger(base) || base < 0 || base >= revision) return false;
  const [row]=sql.exec("SELECT count(*) AS n FROM suite_history WHERE module='roster' AND revision>? AND revision<=? AND action IN ('Report absence','Edit report','Cancel report')",base,revision);
  return row.n===revision-base;
}

export function reportChanges(sql,user,revision,scope={}) {
  const data=reportIndex(sql,user).data;
  return {user,revision,reportRows:view(data,user).absenceCalendar || [],...changedPeers(sql,data,user,scope.revision,revision,scope)};
}

// Suite checks the live role, session and actor before entering this synchronous
// transaction. Only calendar reports may use this path, never timetable edits.
export function reportAbsence(sql, user, body, revision, preview=false) {
  const { requestId, absenceEntry: input, before, revision: base } = body;
  if ((!preview && !uuid(requestId)) || !input || typeof input !== 'object' ||
      !Number.isSafeInteger(base) || base < 0 || base > revision)
    throw new Problem('Reload your absence form.', 409);
  const scope=body.brief ? {brief:true,reviewDate:body.reportReviewDate,reviewUntil:body.reportReviewUntil} : {};
  const index = reportIndex(sql,user);
  const previous = index.data;
  const visibleRows = data => view(data, user).absenceCalendar || [];
  const payload = reportPayload(body);
  if (payload===null) throw new Problem(reportSizeWarning(input),413);
  if (!preview) sql.exec('CREATE TABLE IF NOT EXISTS roster_report_receipts(actor TEXT, request TEXT, payload TEXT, revision INTEGER, PRIMARY KEY(actor, request))');
  const [prior] = preview ? [] : sql.exec('SELECT payload,revision FROM roster_report_receipts WHERE actor=? AND request=?',user.email,requestId);
  if (prior) {
    const saved=JSON.parse(prior.payload);
    const original=Array.isArray(saved) ? prior.payload : saved.payload;
    if (original !== payload) throw new Problem('That receipt is for a different report.',409);
    const rows=visibleRows(previous);
    const current=new Map(rows.map(row=>[row.id,row]));
    if (saved.expected?.some(row=>JSON.stringify(current.get(row.id))!==JSON.stringify(row)))
      throw new Problem('The earlier save succeeded, but a report has since changed or been cancelled. Refresh to review.',409);
    return { revision, applied: prior.revision, rows, ...peerUpdates(sql,previous,user,saved.peerDates,scope) };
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
  const reviewing=preview || Object.hasOwn(input,'reconcile');
  if (reviewing && (input.proposals || input.instructions || editsGeneralNote(input)))
    throw new Problem('Review instructions separately.');
  try {
    if (Object.hasOwn(input,'proposals')) {
      if (base!==revision) throw new Problem('The roster changed. Refresh and review the latest proposals.',409);
      data=editProposals(sql,user,input,previous);
    } else if (editsGeneralNote(input) || Object.hasOwn(input,'instructions')) {
      if (base !== revision) throw new Problem('The roster changed. Review the latest instructions.',409);
      data = editInstructions(sql,user,input,previous);
    } else {
      const {reconcile,...entry}=input;
      data=prepareReports(sql,user,entry,previous,body.reviewedHours,reviewing);
      const result=reconcileReports(sql,user,entry,previous,data,before,preview,reconcile);
      if (preview) return result;
      data=result;
    }
  } catch (e) {
    if(e instanceof Problem) throw e;
    throw new Problem(e.message);
  }
  const priorCount=previous.absenceCalendar?.length || 0;
  // Store the result of this command only, never the actor's whole calendar.
  const expected = input.cancel ? [] : input.id
    ? data.absenceCalendar.filter(row=>row.id===input.id)
    : data.absenceCalendar.slice(priorCount);
  // Replay already committed receipts above. Reject a new oversized batch
  // before writing report rows, private links, history or notifications.
  const changed=[...expected,...(Array.isArray(before) ? before : before ? [before] : [])];
  const audience=new Set([user.email]);
  const peerDates=affectedPeers(sql,data,changed,audience);
  const receipt=reportReceipt(payload,expected,peerDates);
  if (receipt===null) throw new Problem(reportSizeWarning(input),413);
  // Earlier clients can send a lesson ID without its complete details.
  // The verified row can grow past the request limit, trapping a report
  // whose exact before image would no longer fit a single cancellation.
  for (const row of expected) {
    if (!row.plan?.length) continue;
    const cancel=reportPayload({revision:Number.MAX_SAFE_INTEGER,absenceEntry:{id:row.id,cancel:true},before:row});
    if (cancel===null || reportReceipt(cancel,[],[row.date])===null)
      throw new Problem('Report too large. Nothing was saved for any teacher or date. Your entries remain in this form. '+
        'Shorten lesson instructions so this report can still be cancelled later.',413);
  }
  if (input.plan?.length || input.instructions || input.proposals)
    saveArrangementLinks(sql,expected,before,revision+1,input.instructions?.withdraw);
  index.save(data.absenceCalendar);
  sql.exec("INSERT OR REPLACE INTO suite_documents VALUES ('roster',?,'{}')",revision+1);
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)",revision+1,user.email,Date.now(),
    input.cancel ? 'Cancel report' : input.id ? 'Edit report' : 'Report absence');
  // Only first reports marked by the saved rule enter the WhatsApp outbox.
  // Keep the fast path independent of timetable reads and external services.
  if (!input.id && expected.some(row => row.leaveSchoolEarly === true)) {
    const first=expected.filter(row=>row.leaveSchoolEarly && !previous.absenceCalendar?.some(old=>
      old.date===row.date && old.leaveSchoolEarly && (old.reportedStaffId && row.reportedStaffId
        ? old.reportedStaffId===row.reportedStaffId : old.email===row.email)));
    if (first.length) changeNotices(sql,'roster',{onDuty:data.onDuty,absenceCalendar:first},{},user.email,revision+1);
  }
  sql.exec('INSERT INTO roster_report_receipts VALUES(?,?,?,?)',user.email,requestId,
    receipt,revision+1);
  recordInstructionVersions(sql,before,expected,revision+1,user.email);
  for (const row of changed) {
    audience.add(row.email);
    for (const email of data.onDuty?.[row.date] || []) audience.add(email);
  }
  if (data.exchange?.requests?.length || data.exchange?.proposals?.length)
    sql.exec('CREATE INDEX IF NOT EXISTS roster_receipt_revisions ON roster_report_receipts(revision)');
  return { revision: revision+1, applied: revision+1, rows: visibleRows(data), [reportAudience]:audience,
    ...peerUpdates(sql,data,user,peerDates,scope) };
}

// Only return evidence of the signed in actor's own writes. The report can
// since have changed, and the actor may no longer have access to its contents.
export function reportReceipts(sql, user, {pending}) {
  if (pending != null && !uuid(pending)) throw new Problem('Invalid receipt reference.');
  const [exists]=sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_report_receipts'");
  if (!exists) return {recent:[],matched:null};
  const [match]=pending
    ? sql.exec('SELECT revision,payload FROM roster_report_receipts WHERE actor=? AND request=?',user.email,pending)
    : [];
  const recent=Array.from(sql.exec(`SELECT h.revision,h.at,h.action
    FROM roster_report_receipts r JOIN suite_history h
      ON h.module='roster' AND h.revision=r.revision AND h.actor=r.actor
    WHERE r.actor=? AND h.action IN ('Report absence','Edit report','Cancel report')
    ORDER BY h.revision DESC LIMIT 20`,user.email));
  const expected=match && JSON.parse(match.payload).expected;
  if (expected?.length) {
    const visible=view(reportIndex(sql,user).data,user).absenceCalendar || [];
    const current=new Map(visible.map(row=>[row.id,row]));
    if (expected.some(row=>JSON.stringify(current.get(row.id))!==JSON.stringify(row)))
      return {recent,matched:match.revision,changed:true};
  }
  return {recent,matched:match?.revision ?? null};
}

function prepareReports(sql,user,input,previous,reviewedHours,reviewing) {
  const {aliases=[input.alias], plan=[], generalNote='', generalNotes=[], generalTeachers=[],
    reliefRequired=true, instructionsNA, noteReview:review, ...base}=input;
  const editing=Object.hasOwn(input,'id') || Object.hasOwn(input,'ids');
  if(editing && ['aliases','plan','generalNote','generalNotes','generalTeachers','instructionsNA','noteReview'].some(k=>Object.hasOwn(input,k)))
    throw new Problem('Review this report separately before editing.');
  if (editing && Object.hasOwn(input,'reliefRequired')) base.reliefRequired=input.reliefRequired;
  if(!Array.isArray(aliases) || !aliases.length || aliases.length>366 ||
      (input.aliases && aliases[0]!==input.alias) || typeof reliefRequired!=='boolean' ||
      !validReportNote(generalNote) || !Array.isArray(plan) || plan.length>6222 || (!reliefRequired && plan.length))
    throw new Problem('Check the report details.');
  // An omission is explicit. Never keep excluded draft text in the receipt,
  // even when a colleague is proposed for the same lesson.
  const proposalFields=['review','colleagueReview','period','date','email','lessonId','staffId','combine','lessonDetails','combineDetails'];
  if ((instructionsNA!==undefined && typeof instructionsNA!=='boolean') || (instructionsNA &&
      (generalNote!=='' || generalNotes?.length || plan.some(item=>!item ||
        Object.keys(item).some(key=>!proposalFields.includes(key))))))
    throw new Problem('Remove the notes and lesson text before omitting instructions.');
  const starts=preferences(sql).timing.periodStarts;
  // A bell edit does not advance the Roster revision. Compare the picker
  // with current school times after receipt replay and before a new write.
  if (reviewedHours !== undefined &&
      JSON.stringify(reviewedHours) !== JSON.stringify(selectedHours(input.periods,starts)))
    throw new Problem('School bell times changed. Refresh and review the selected periods before saving.',409);
  let data=previous;
  const offset=previous.absenceCalendar?.length || 0;
  const seen=new Set();
  for(const alias of aliases){
    data=recordAbsence(input.aliases?{...base,alias}:base,data,user,starts,reviewing);
    if (!editing) {
      const email=data.absenceCalendar.at(-1).email;
      if (seen.has(email)) throw new Problem('Select each teacher only once.');
      seen.add(email);
    }
    if(data.absenceCalendar.length-offset>366) throw new Problem('Submit up to 366 teacher dates at a time.');
  }
  if(editing) return data;
  const rows=data.absenceCalendar.slice(offset);
  const teachers=new Map();
  if (!Array.isArray(generalTeachers) || generalTeachers.length>rows.length || (generalTeachers.length && !generalNote.trim()))
    throw new Problem('Check the teachers for the general note.');
  for (const person of generalTeachers) {
    const row=rows.find(r=>r.email===person?.email && r.date===person?.date);
    if (!row || teachers.has(row) || typeof person.staffId!=='string' || !person.staffId)
      throw new Problem('Check the teachers for the general note.');
    teachers.set(row,person.staffId);
  }
  const notes=new Map();
  if(!Array.isArray(generalNotes) || generalNotes.length>rows.length) throw new Problem('Check the general notes.');
  for(const note of generalNotes){
    const row=rows.find(r=>r.email===note?.email && r.date===note?.date);
    if(!row || notes.has(row) || !validReportNote(note.text) || !note.text.trim())
      throw new Problem('Check the teachers and dates in the general notes.');
    notes.set(row,note);
  }
  const requests=new Set(), sharedRequests=new Set();
  const batch=[...new Set(rows.map(row=>row.email))];
  if (batch.length>1 && generalNote.trim()) {
    const dates=new Set(rows.map(row=>row.date));
    if (review!==noteReview(sql,user,batch,dates))
      throw new Problem('The teachers or dates for the general note need review. Refresh before submitting.',409);
  } else if (review!==undefined) throw new Problem('Check the general note selection.');
  let used=0, projected, date;
  // Process one date at a time. Do not retain 366 full timetable projections
  // or alter the committed order of the calendar rows.
  for(const row of [...rows].sort((a,b)=>a.date.localeCompare(b.date))){
    const note=notes.get(row);
    const text=note?.text.trim() || generalNote.trim();
    if(text) row.generalNote=text;
    if(instructionsNA) row.instructionsNA=true;
    if(!reliefRequired) row.reliefRequired=false;
    const items=plan.filter(i=>i?.email===row.email && i.date===row.date);
    const reviewedStaff=note?.reviewedStaff || teachers.get(row);
    if(!items.length && !reviewedStaff) continue;
    if(date!==row.date) {
      date=row.date;
      projected=arrangementBatch(sql,user,{date,email:row.email,periods:row.periods,batch});
    }
    const view=projected.review(row.email);
    if (reviewedStaff && reviewedStaff !== view.staffId)
      throw new Problem('The teacher for a note changed. Review that teacher and date again.',409);
    if(!items.length) continue;
    if(new Set(items.map(i=>i.period)).size!==items.length) throw new Problem('Choose one request per period.');
    row.plan=items.map(({period,lessonId,text='',staffId,combine=false})=>{
      if(!row.periods?.includes(period) || typeof lessonId!=='string' || !validReportNote(text) ||
         typeof combine!=='boolean' || (staffId!==undefined && typeof staffId!=='string') ||
         (!text.trim() && !staffId) || (combine && !staffId)) throw new Problem('Check the lesson instructions.');
      if(staffId){
        if(projected.absent.has(staffId)) throw new Problem('A colleague in this report cannot provide cover.');
        if(view.lessons.some(l=>l.period===period && l.shared)){
          const shared=JSON.stringify([row.date,lessonId,period]);
          if(sharedRequests.has(shared)) throw new Problem('Choose just one colleague for a shared lesson.');
          sharedRequests.add(shared);
        }
        const key=JSON.stringify([row.date,staffId,period]);
        if(requests.has(key)) throw new Problem('Choose different colleagues for simultaneous lessons.');
        requests.add(key);
      }
      return {period,lessonId,
        ...(text.trim()?{text:text.trim()}:{}),...(staffId?{staffId,combine}:{})};
    });
    // Keep both server verified lessons for the duty officer's later decision.
    const verified=checkPlan(view,items);
    for (const item of items) {
      const lesson=view.lessons.find(l=>l.period===item.period);
      const colleague=item.staffId && view.colleagues.find(c=>c.id===item.staffId);
      if (!item.review || item.review!==lesson?.review ||
          (item.staffId && (!item.colleagueReview || item.colleagueReview!==colleague?.review)))
        throw new Problem('The teacher, lesson or colleague changed or the review expired. Review the affected periods again.',409);
    }
    retainReview(row,view);
    for(const item of row.plan) {
      item.lessonDetails=verified.get(item.period);
      if (item.combine)
        item.combineDetails=combinationDetails(view.colleagues.find(c=>c.id===item.staffId),item.period);
    }
    used+=items.length;
  }
  if(used!==plan.length) throw new Problem('Check the teachers and dates in your instructions.');
  return data;
}

const only = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj,key));

function editableReport(previous,user,id) {
  const row = view(previous,user).absenceCalendar?.find(r => r.id === id);
  if (!row || !['admin','power','user'].includes(user.role) || !/^[-._a-z0-9]+@gsps\.edu\.sg$/.test(user.email))
    throw new Problem('Cannot edit this report.',403);
  checkReportDate(row.date);
  return row;
}

// Only the reviewed proposal command can replace a recipient. The saved
// row supplies all instructions. Confirmation and peer consent stay separate.
function editProposals(sql,user,input,previous) {
  const invalid=()=>{throw new Problem('Check the changed periods and proposed colleagues.');};
  if (!only(input,['id','proposals']) || !only(input.proposals,['review','changes'])) invalid();
  const {review,changes}=input.proposals;
  if (!uuid(review) || !Array.isArray(changes) || !changes.length || changes.length>17) invalid();
  const row=editableReport(previous,user,input.id);
  const current=arrangementPreview(sql,user,{reportId:row.id,email:row.email,date:row.date,
    periods:row.periods,editProposals:true});
  if (current.review!==review)
    throw new Problem('The review expired or the timetable or school accounts changed. Reopen Edit own arrangements.',409);
  const changed=new Set();
  const plan=new Map((row.plan || []).map(item=>[item.period,item]));
  for (const item of changes) {
    const fields=['period','lessonId','lessonDetails'];
    if (item?.remove===true) fields.push('remove');
    else {
      fields.push('staffId');
      if (typeof item?.staffId!=='string' || !item.staffId) invalid();
      if (item.combine===true) {
        if (!Array.isArray(item.combineDetails)) invalid();
        fields.push('combine','combineDetails');
      }
    }
    if (!only(item,fields) || changed.has(item.period)) invalid();
    if (!sameSavedLesson(current,item)) throw new Problem('The lesson changed. Review the timetable again.',409);
    const prior=plan.get(item.period);
    if (sameProposal(prior,item)) invalid();
    changed.add(item.period);
    const next={period:item.period,lessonId:item.lessonId,lessonDetails:item.lessonDetails};
    if (prior?.text) next.text=prior.text;
    if (!item.remove) {
      next.staffId=item.staffId;
      next.combine=item.combine===true;
      if (next.combine) next.combineDetails=item.combineDetails;
    }
    if (next.staffId || next.text) plan.set(item.period,next);
    else plan.delete(item.period);
  }
  checkPlan(current,changes);
  const updated={...row,...reportEditor(user)};
  if (plan.size) updated.plan=[...plan.values()].sort((a,b)=>a.period-b.period);
  else delete updated.plan;
  retainReview(updated,current,changed);
  return {...previous,absenceCalendar:previous.absenceCalendar.map(r=>r.id===row.id ? updated : r)};
}

// Only the saved report can supply a colleague, combination or absence
// identity. The editor submits reviewed text and explicit withdrawals.
function editInstructions(sql,user,input,previous) {
  const invalid = () => { throw new Problem('Check the report instructions and withdrawals.'); };
  const noteOnly = only(input,['id','generalNote']);
  const status = input.instructions?.instructionsNA;
  const fields = ['staffId','generalNote','lessons','withdraw'];
  if (typeof status==='boolean') fields.push('instructionsNA');
  if (!noteOnly && (!only(input,['id','instructions']) || !only(input.instructions,fields))) invalid();
  const row=editableReport(previous,user,input.id);
  // A private note can be edited without a timetable. This command has no
  // lesson fields and cannot alter confirmed instructions or peer requests.
  const generalNote = noteOnly ? input.generalNote : input.instructions.generalNote;
  if (!validReportNote(generalNote) || (status && generalNote!=='')) invalid();
  const updated = {...row,...reportEditor(user)};
  if (generalNote.trim()) {
    updated.generalNote = generalNote.trim();
    delete updated.instructionsNA;
  } else delete updated.generalNote;
  const result = () => ({...previous,absenceCalendar:previous.absenceCalendar.map(r => r.id===row.id ? updated : r)});
  if (noteOnly) return result();

  const {staffId,lessons,withdraw} = input.instructions;
  const saved = row.plan || [];
  if (!Array.isArray(lessons) || !lessons.length || lessons.length > 17 ||
      !Array.isArray(withdraw) || withdraw.length > saved.length || new Set(withdraw).size !== withdraw.length ||
      withdraw.some(period => !saved.some(i => i.period === period))) invalid();
  const current = arrangementPreview(sql,user,{...row,reportId:row.id});
  if (!current.lessons.length) throw new Problem(current.message,409);
  if (current.staffId !== staffId || lessons.length !== current.lessons.length ||
      new Set(lessons.map(l => l?.period)).size !== lessons.length)
    throw new Problem('The teacher or lessons changed. Review the latest timetable.',409);
  const locked = new Set(current.locked);
  if ((status && locked.size) || withdraw.some(period=>locked.has(period)))
    throw new Problem('A period has started or was confirmed. Review the latest timetable.',409);
  for (const item of saved)
    if (!locked.has(item.period) && !withdraw.includes(item.period) && !canKeepArrangement(current,item))
      throw new Problem('A lesson or proposed colleague changed. Review and withdraw the old arrangement.',409);
  // Preserve earlier instructions and their attribution byte for byte.
  const plan = saved.filter(item=>locked.has(item.period));
  for (const item of lessons) {
    if (!only(item,['period','lessonId','lessonDetails','text']) || !validReportNote(item.text) ||
        (status && item.text!=='')) invalid();
    if (!sameSavedLesson(current,item)) throw new Problem('The lesson changed. Review the latest timetable.',409);
    const prior = saved.find(i => i.period === item.period && !withdraw.includes(i.period));
    const text = item.text.trim();
    if (!text && !prior?.staffId) continue;
    const entry = {period:item.period,lessonId:item.lessonId,lessonDetails:item.lessonDetails};
    if (text) entry.text = text;
    if (prior?.staffId) {
      entry.staffId = prior.staffId;
      entry.combine = prior.combine === true;
      if (entry.combine) entry.combineDetails = prior.combineDetails;
    }
    plan.push(entry);
  }
  if (plan.length) updated.plan = plan.sort((a,b) => a.period - b.period);
  else delete updated.plan;
  if (status) updated.instructionsNA=true;
  else if (status===false || plan.some(item=>item.text)) delete updated.instructionsNA;
  retainReview(updated,current);
  return result();
}

// Link each change to the exact private receipt and suite history revision.
// Neither the editor's account nor a second copy of the text belongs in a plan.
function recordInstructionVersions(sql,before,expected,revision,editor) {
  const prior = Array.isArray(before) ? before : before ? [before] : [];
  const changes = [];
  for (const report of expected.length ? expected : prior) {
    const original = prior.find(row => row.id === report.id);
    const old = new Map((original?.plan || []).filter(i => i.text).map(i => [i.period,i]));
    for (const item of expected.length ? report.plan || [] : []) {
      if (!item.text) continue;
      const last = old.get(item.period);
      old.delete(item.period);
      if (last && last.text === item.text && last.lessonId === item.lessonId &&
          JSON.stringify(last.lessonDetails) === JSON.stringify(item.lessonDetails)) continue;
      changes.push([report.id,item.period,last ? 'revised' : 'added']);
    }
    for (const period of old.keys()) changes.push([report.id,period,'cleared']);
  }
  if (!changes.length) return;
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_instruction_versions(
    report TEXT,period INTEGER,revision INTEGER,editor TEXT,action TEXT,PRIMARY KEY(report,period,revision))`);
  sql.exec(`INSERT INTO roster_instruction_versions(report,period,revision,editor,action)
    SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),?,?,json_extract(value,'$[2]')
    FROM json_each(?)`,revision,editor,JSON.stringify(changes));
}

// Legacy text has no reliable editor. Never infer one from the teacher,
// last person to edit the absence time, or officer confirming relief.
export function instructionSources(sql,report,confirmationRevision) {
  const sources = new Map();
  if (!report?.plan?.some(item => item.text) ||
      ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_instruction_versions'")].length)
    return sources;
  for (const {period,revision,action} of sql.exec(`SELECT period,revision,action FROM roster_instruction_versions
    WHERE report=? AND revision<? ORDER BY period,revision`,report.id,confirmationRevision)) {
    if (action==='cleared') sources.delete(period);
    else sources.set(period,{reportId:report.id,period,instructionRevision:revision,confirmationRevision});
  }
  return sources;
}
