import { manualLoad } from './suite-roster-engine.js';
import { combinableLesson,combineBase,excludedFromRelief,requireThat } from './suite-roster-policy.js';

export function cellValue(day,demandId) {
  return day.assignments.find(a=>a.demandId===demandId) ??
    (day.manualNoCover?.includes(demandId) ? {origin:'No relief'} :
      day.manualBlank?.includes(demandId) ? {origin:'Manual blank'} : null);
}

// The server supplies the snapshot, including effective timetable, reports,
// reservations, exclusions and clock. The planner can preview the same checks.
export function manualAvailability(day,state,d,p,combine=false) {
  const {period}=d;
  if (!p?.active || !p.eo || (!p.hasBaseline && !p.dailyAdhoc) ||
      !p.available.includes(period) || excludedFromRelief(day,p.staffId,period))
    return 'Teacher unavailable for this period. Check the timetable and employment hours.';
  if (state.absences.some(a=>a.staffId===p.staffId && a.periods.includes(period)))
    return 'Teacher absent or reported unavailable for this period.';
  if (state.peerReservations.some(a=>a.staffId===p.staffId && a.periods.includes(period)))
    return 'A colleague request is pending for this period.';
  if (state.assignments.some(a=>a.staffId===p.staffId && a.period===period && a.demandId!==d.id))
    return 'Teacher already booked for another relief duty.';
  const occupied=p.occupied.some(o=>o.period===period && o.occupied);
  if (combine) {
    if (!occupied || !combinableLesson(combineBase(day,p.staffId,period)))
      return 'Combine requires an active lesson in this period.';
  } else if (occupied) return 'Teacher already booked. Check whether these lessons can combine.';
  return '';
}

export function cellChange(day,state,d,action,staffId) {
  const before=cellValue(day,d.id);
  const replacing=action==='replacePeer';
  if (replacing) requireThat(before?.origin==='peer' && before.staffId!==staffId,
    'Choose a different teacher for an accepted peer duty.');
  requireThat((!d.retainedOnly || action==='resume') && !before?.protected && (replacing || before?.origin!=='peer'),
    'This commitment is protected. Review the timetable or colleague arrangement first.');
  requireThat(!state.startedPeriods.includes(d.period),'This period has started.');
  const skip=before?.origin==='No relief';
  const combine=action==='combine';
  let after=null;
  if (action==='assign' || replacing || combine) {
    if (before?.staffId===staffId && !!staffId && (before.charge===0)===combine) return null;
    const blocked=manualAvailability(day,state,d,state.staff.find(p=>p.staffId===staffId),combine);
    requireThat(!blocked,blocked);
    after={demandId:d.id,staffId,origin:'smc',overrideReason:combine?'Combined lessons':'',
      ...(combine && {charge:0})};
    if (before?.staffId && !combine) action='reassign';
  } else if (action==='skip') {
    if (skip) return null;
    after={origin:'No relief'};
  } else if (action==='clear') {
    if (before?.origin==='Manual blank') return null;
    after={origin:'Manual blank'};
  } else {
    requireThat(action==='resume','Check the manual decision.');
    if (!before || before.origin==='automatic') return null;
  }
  const related=new Set([before?.staffId,after?.staffId].filter(Boolean));
  const kept=state.assignments.filter(a=>a.demandId!==d.id);
  if (after?.staffId) kept.push({...after,period:d.period});
  const accounting=[...related].map(staffId=>{
    const p=state.staff.find(p=>p.staffId===staffId);
    const was=manualLoad(p,state.assignments,day.policy);
    const next=manualLoad(p,kept,day.policy);
    return {staffId,before:was,after:next,warnings:next.warnings};
  });
  return {demandId:d.id,before,after,action,accounting};
}

export function applyCell(day,{demandId,after}) {
  const assignments=day.assignments.filter(a=>a.demandId!==demandId);
  const next={...day,assignments};
  if (after?.staffId) assignments.push(after);
  if (day.manualBlank?.includes(demandId) || after?.origin==='Manual blank') {
    next.manualBlank=(day.manualBlank || []).filter(id=>id!==demandId);
    if (after?.origin==='Manual blank') next.manualBlank.push(demandId);
  }
  if (day.manualNoCover?.includes(demandId) || after?.origin==='No relief') {
    next.manualNoCover=(day.manualNoCover || []).filter(id=>id!==demandId);
    next.noCoverReasons={...day.noCoverReasons};
    delete next.noCoverReasons[demandId];
    if (after?.origin==='No relief') {
      next.manualNoCover.push(demandId);
      next.noCoverReasons[demandId]='No relief required';
    }
  }
  return next;
}
