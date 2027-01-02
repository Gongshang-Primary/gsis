import { Problem } from './classes.mjs';
import { draftReference } from './roster-arrangements.mjs';
import { confirmationDay } from './suite-roster-storage.mjs';
import { reportAccounts } from './roster-report-identity.mjs';
import { absenceDirectory } from './roster-availability.mjs';
import { contacts } from './wa-directory.mjs';
import { preferences } from './wa-settings.mjs';
import { absenceOverlap, periodEnd } from '../public/absence-periods.js';
import { periods } from '../public/suite-roster-policy.js';

const bells=Array.from({length:17},(_,i)=>i);
const slots=(rows,starts)=>bells.filter(p=>rows.some(r=>absenceOverlap(r,{periods:[p]},starts)));
const sameDetails=(a,b)=>a.typeId===b.typeId && (a.otherReason || '')===(b.otherReason || '') &&
  (a.reliefRequired!==false)===(b.reliefRequired!==false) && !!a.leaveSchoolEarly===!!b.leaveSchoolEarly;
const spans=(r,starts)=>r.periods ? r.periods.map(p=>[starts[p],periodEnd(p,starts)]) :
  [[r.start || '00:00',r.end || '24:00']];

// A single minute touching a period blocks availability. It does not mean
// the entire period has already been reported. Preserve genuine clock gaps.
function contains(rows,request,starts) {
  const intervals=rows.flatMap(row=>spans(row,starts)).sort(([a],[b])=>a.localeCompare(b));
  return spans(request,starts).every(([start,end])=>{
    let cursor=start;
    for (const [from,to] of intervals) {
      if (from>cursor) break;
      if (to>cursor) cursor=to;
      if (cursor>=end) return true;
    }
    return false;
  });
}

function covered(rows,row,starts) {
  const matching=rows.filter(other=>sameDetails(other,row) &&
    (!row.generalNote || row.generalNote===other.generalNote) &&
    (!row.instructionsNA || other.instructionsNA));
  if (!contains(matching,row,starts)) return false;
  return (row.plan || []).every(item=>matching.some(other=>
    other.plan?.some(prior=>JSON.stringify(item)===JSON.stringify(prior))));
}

function reportDetails(r) {
  return {id:r.id,start:r.start,end:r.end,periods:r.periods,typeLabel:r.typeLabel,
    otherReason:r.otherReason,reliefRequired:r.reliefRequired!==false,
    hasInstructions:!!(r.generalNote || r.plan?.length)};
}

function impact(data,staffId,date,affected) {
  const day=data?.days?.[date];
  if (!day || !staffId) return {confirmed:[],lessons:[],source:'unlinked'};
  const confirmed=new Set(day.absences.filter(a=>a.staff===staffId).flatMap(a=>periods(a.periods)));
  const lessons=new Set(day.lessons.filter(l=>!l.suspended && l.teachers.includes(staffId)).flatMap(l=>periods(l.periods)));
  return {confirmed:affected.filter(p=>confirmed.has(p)),lessons:affected.filter(p=>lessons.has(p)),
    source:day.staplerDate===date ? 'STAPLER' : 'timetable'};
}

// Every saved contribution owns its own ID, hours, author and optional
// lesson proposals. Never splice notes, retire another author's row or touch
// a timetable here. Confirmation and the release of duties are separate.
export function reconcileReports(sql,user,input,previous,data,before,preview,review) {
  const old=previous.absenceCalendar || [];
  const prior=Array.isArray(before) ? before : before ? [before] : [];
  const added=input.cancel ? [] : input.id ? data.absenceCalendar.filter(r=>r.id===input.id) :
    data.absenceCalendar.slice(old.length);
  const accounts=reportAccounts(sql,user);
  const person=r=>r.reportedStaffId || accounts.get(r.email);
  const key=r=>JSON.stringify([r.date,person(r) || null,person(r) ? '' : r.email]);
  for (const row of added) {
    const saved=prior.find(r=>r.id===row.id && r.email===row.email);
    const id=accounts.get(row.email);
    if (saved?.reportedStaffId && id!==saved.reportedStaffId)
      throw new Problem('The Contacts identity changed. Review this report again.',409);
    if (id) row.reportedStaffId=id;
  }
  const starts=preferences(sql).timing.periodStarts;
  if (!preview && review===undefined) {
    for (const row of added) {
      if (row.reportedStaffId && old.some(r=>r.reportedStaffId===row.reportedStaffId &&
          r.email!==row.email && r.date===row.date && absenceOverlap(r,row,starts)))
        throw new Problem('A report for this staff identity already covers that time. Review both reports.',409);
    }
    return data;
  }
  const keys=new Map();
  for (const row of prior) keys.set(key(row),{date:row.date,email:row.email,staffId:person(row),rows:[]});
  for (const row of added) {
    const target=keys.get(key(row)) || {date:row.date,email:row.email,staffId:person(row),rows:[]};
    if (target.request) throw new Problem('Select each teacher only once.');
    target.request=row;
    keys.set(key(row),target);
  }
  for (const row of old) keys.get(key(row))?.rows.push(row);
  const retired=new Set(prior.map(r=>r.id));
  const skip=new Set(), changes=[], evidence=[];
  let currentDate, source, profiles, directory;
  for (const target of [...keys.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    const {rows,date,email,request,staffId}=target;
    const kept=rows.filter(r=>!retired.has(r.id));
    const overlap=request ? kept.filter(r=>absenceOverlap(r,request,starts)) : [];
    const unchanged=!!request && !input.id && covered(kept,request,starts);
    if (unchanged) skip.add(request.id);
    const next=request && !unchanged ? [...kept,request] : kept;
    const existing=slots(rows,starts), effective=slots(next,starts);
    const removed=existing.filter(p=>!effective.includes(p));
    const extra=effective.filter(p=>!existing.includes(p));
    if (currentDate!==date) {
      currentDate=date;
      source=confirmationDay(sql,date)?.data;
      directory=undefined;
    }
    const day=source?.days?.[date];
    let timetableId=staffId;
    if (staffId && day?.staplerDate===date && !day.staff.some(p=>p.id===staffId)) {
      profiles ??= contacts(sql);
      directory ??= absenceDirectory(sql,profiles,[day]);
      const account=profiles.find(p=>p.id===staffId)?.email?.trim().toLowerCase();
      timetableId=account && accounts.get(account)===staffId ?
        directory.find(p=>p.email===account)?.staplerByDate?.[date] : undefined;
    }
    const affected=slots([...rows,...next],starts);
    const operation=impact(source,timetableId,date,affected);
    const different=overlap.some(r=>!sameDetails(r,request) ||
      (request.generalNote && request.generalNote!==r.generalNote) ||
      (request.instructionsNA && !r.instructionsNA) ||
      request.plan?.some(item=>!r.plan?.some(old=>JSON.stringify(item)===JSON.stringify(old))));
    const accessible=rows.filter(r=>r.email===email || user.role!=='user' || previous.onDuty?.[date]?.includes(user.email));
    changes.push({date,email,existing,effective,added:extra,removed,unchanged,different,
      overlap:!!overlap.length,reports:accessible.map(reportDetails),
      ...(request && {proposed:reportDetails(request)}),...operation});
    // The reference stays private to this school instance. Expiry causes
    // another review. A committed receipt is checked before rebuilding it.
    evidence.push([date,email,staffId,timetableId,rows,operation,day?.lessons
      .filter(l=>l.teachers.includes(timetableId)),source?.published?.[date]?.map(r=>r.id)]);
  }
  const token=draftReference(sql,['absence review',user.email,user.role,input,starts,evidence]);
  const unchanged=added.length>0 && skip.size===added.length;
  if (preview) return {changes,unchanged,review:token};
  if (review!==token) throw new Problem('The reports, teacher or timetable changed. Review the combined absence again.',409);
  if (unchanged) throw new Problem('Already covered. Review the existing reports. Nothing was saved twice.',409);
  return skip.size ? {...data,absenceCalendar:data.absenceCalendar.filter(r=>!skip.has(r.id))} : data;
}
