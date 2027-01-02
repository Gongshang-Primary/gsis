import { planExchange,verifiedPeerRows } from './roster-exchange.mjs';
import { fixedPeriods,checkReliefHistory } from './stapler-started.mjs';
import { lessonOrigins } from '../public/roster-lesson-origin.js';
import { Problem } from './classes.mjs';
import { providerAvailability } from './roster-availability.mjs';
import { dutyIdentities } from './roster-duty-identity.mjs';
import { manualAvailability } from '../public/roster-manual.js';
import { combinableLesson, combineBase, reportedConflict, schedule, snapshot } from '../public/suite-roster-policy.js';

// Preserve the evidence for a combined lesson only while the same teacher
// still has the same base lesson in that period. A room move alone is fine.
function sameBase(before,after,id,period,previousId,nextId) {
  const a=combineBase(before,id,period), b=combineBase(after,id,period);
  return combinableLesson(b) && a && previousId(a.id,period)===nextId(b.id,period) && a.subject===b.subject &&
    a.className===b.className && !!a.groupOnly===!!b.groupOnly;
}

export function reconcileRelief(sql,before,proposed,members,data={},starts,now,locked=new Set()) {
  // A new plan can repair an invalid recess on an unallocated day.
  // Do not require a valid old schedule when it has no decisions to match.
  const related=['requests','proposals','notes'].some(k=>data.exchange?.[k]?.some(r=>r.date===before.date));
  if (!related && !before.assignments.length && !before.manualBlank?.length && !before.manualNoCover?.length) {
    const {demands}=schedule(proposed);
    return {day:proposed,impact:{kept:0,reopened:0,ended:0,removedHolds:0,unfilled:demands.length}};
  }
  const prior=schedule(before);
  const old=dutyIdentities(before,prior);
  // Include previous decision IDs in demand derivation so that a prior
  // shared class or explicit out of window decision keeps its original
  // grouping. Validate actual assignments and holds only after matching.
  const hints=[...before.assignments,...(before.manualNoCover || []).map(demandId=>({demandId})),
    ...(before.manualBlank || []).map(demandId=>({demandId}))];
  const project=providerAvailability(sql,undefined,undefined,{date:before.date,members});
  const verified=verifiedPeerRows(data,before,project);
  const view=before.assignments.length ? project(proposed) : proposed;
  const candidate=snapshot({...view,assignments:hints,manualBlank:[],manualNoCover:[]});
  const next=dutyIdentities(proposed,candidate);
  const matches=id=>next.has(id) && old.get(id)?.work===next.get(id).work;
  const people=new Map(candidate.staff.map(row=>[row.staffId,row]));
  const demands=new Map(candidate.demands.map(d=>[d.id,d]));
  const previousId=lessonOrigins(before),nextId=lessonOrigins(proposed);
  const assignments=before.assignments.filter(a=>{
    const id=a.staffId, person=people.get(id), duty=demands.get(a.demandId), period=duty?.period;
    if (locked.has(period)) return matches(a.demandId);
    if (a.origin==='peer' && !verified.has(a.demandId)) return false;
    if (!matches(a.demandId) || !person?.active || person.employment==='Excluded' ||
        reportedConflict(view,id,period) ||
        candidate.absences.some(r=>r.staffId===id && r.periods.includes(period))) return false;
    // A frozen, out of window duty must stay recorded. Current openings
    // and Auto ranking do not determine whether a prior commitment is valid.
    if (!duty.retainedOnly && manualAvailability(view,candidate,duty,person,a.charge===0)) return false;
    if (a.charge===0) return sameBase(before,proposed,id,period,previousId,nextId);
    return !person.occupied.some(o=>o.period===period);
  });
  const day={...proposed,assignments};
  if (before.manualBlank) day.manualBlank=before.manualBlank.filter(matches);
  if (before.manualNoCover) day.manualNoCover=before.manualNoCover.filter(matches);
  if (before.noCoverReasons) day.noCoverReasons=Object.fromEntries(
    (day.manualNoCover || []).map(id=>[id,before.noCoverReasons[id]]));
  const state=schedule(day);
  const remaining=new Set(state.demands.map(d=>d.id));
  const ended=before.assignments.filter(a=>!remaining.has(a.demandId)).length;
  const removedHolds=hints.length-before.assignments.length-
    (day.manualBlank?.length || 0)-(day.manualNoCover?.length || 0);
  const impact={kept:assignments.length,reopened:before.assignments.length-assignments.length-ended,
    ended,removedHolds,unfilled:remaining.size-assignments.length-(day.manualNoCover?.length || 0)};
  const exchange=related && planExchange(data,before,day,{project,starts,now,old,
    originalProject:providerAvailability(sql),current:dutyIdentities(day,state)});
  return {day,impact,...(exchange && {exchange})};
}

export function reliefReview(sql,before,proposed,members,data,starts,now) {
  try {
    const locked=fixedPeriods(sql,data,before,proposed,starts,now);
    const result=reconcileRelief(sql,before,proposed,members,data,starts,now,locked);
    checkReliefHistory(data,before,result.day,locked,result.impact);
    return result;
  }
  catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('Check existing relief before applying this timetable. '+error.message,409);
  }
}

export function reliefAudit(impact) {
  if (!impact) return '';
  const {kept,reopened,ended,removedHolds,unfilled}=impact;
  return ' · Relief kept '+kept+' · Reopened '+reopened+' · Ended '+ended+
    ' · Holds removed '+removedHolds+' · Unfilled '+unfilled+
    (impact.releasedChanges ? ' · Changed since release '+impact.releasedChanges : '');
}
