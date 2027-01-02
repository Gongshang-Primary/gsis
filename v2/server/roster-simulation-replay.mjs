import {Problem} from './classes.mjs';
import {planScheduledDraft} from './suite-roster-scheduler.mjs';
import {draftWindow} from '../public/roster-draft-time.js';
import {schedule,freezeStarted,inspectCapacity,periods} from '../public/suite-roster-policy.js';
import {lockStarts} from '../public/roster-issued-hours.js';
import {reliefPeriods} from '../public/roster-periods.js';

const singapore=now=>new Date(now+8*3600000).toISOString().slice(0,16);
const invalid=()=>new Problem('Check the teacher, periods and order of simulation steps.');

function changeAbsence(day,id,selected) {
  if (!id || !Array.isArray(selected) || selected.some(p=>!Number.isInteger(p) || p<0 || p>16) ||
      selected.length!==new Set(selected).size) throw invalid();
  const existing=day.absences.find(row=>row.staff===id);
  const old=periods(existing?.periods || '');
  if (periods(day.started).some(p=>old.includes(p)!==selected.includes(p)))
    throw new Problem('That period has started. Undo the clock step before changing it.');
  const absences=day.absences.filter(row=>row.staff!==id);
  if (selected.length) absences.push({id:'away'+day.staff.findIndex(p=>p.id===id),staff:id,periods:selected.join(',')});
  const next={...day,absences,assignments:[]};
  const outcome=!selected.length?'absence cancelled':existing?'absence updated':'absence added';
  if (!day.assignments.length) return {next,removed:0,outcome};
  const open=new Map(schedule(next).demands.map(d=>[d.id,d]));
  next.assignments=day.assignments.filter(a=>{
    const row=open.get(a.demandId);
    return row && !(a.staffId===id && selected.includes(row.period));
  });
  const removed=day.assignments.length-next.assignments.length;
  return {next,removed,outcome};
}

// The only public references are positions in this exact snapshot. Preserve
// real keys inside the engine so its priority and tie decisions stay intact.
export function replay(input,events) {
  const {starts,issued}=input;
  let day=input.day,settled;
  const date=day.date;
  const keys=new Map(day.staff.map(({id},i)=>[id,'T'+(i+1)]));
  const ids=new Map([...keys].map(([id,key])=>[key,id]));
  const log=[],slots=new Set(),runs=[],reasons=new Map();
  const zero=Date.parse(date+'T00:00:00+08:00');
  let now=zero-9*3600000,rules='';
  for (const event of events) {
    if (event?.type==='absence') {
      const {next,removed,outcome}=changeAbsence(day,ids.get(event.teacher),event.periods);
      day=next;
      log.push({outcome,at:singapore(now),teacher:event.teacher,periods:event.periods,removed});
      const retained=new Set(day.assignments.map(a=>a.demandId));
      for (const key of reasons.keys()) if (!retained.has(key)) reasons.delete(key);
      continue;
    }
    if (event?.type!=='check' || typeof event.time!=='string') throw invalid();
    const instant=Date.parse(event.time+':00+08:00');
    if (!Number.isFinite(instant) || instant<now || instant>=zero+86400000 || singapore(instant)!==event.time)
      throw invalid();
    now=instant;
    day=freezeStarted(day,lockStarts(date,starts,issued),now);
    const window=draftWindow(now);
    const at=singapore(now);
    if (window?.date!==date) { log.push({at,outcome:'outside schedule'}); continue; }
    if (slots.has(window.start)) { log.push({at,outcome:'slot already checked'}); continue; }
    slots.add(window.start);
    // Once a fill-only check makes no change, the same day cannot
    // allocate more until an edit or a start changes it. The final slot
    // always runs. Timed peer holds must be evaluated at each wake.
    if (settled?.day===day && window.label!=='06:29') {
      log.push({...settled.entry,at,slot:window.label});
      continue;
    }
    const result=planScheduledDraft({data:{days:{[date]:day},runs},window,now,
      id:'simulation'+log.length,starts,issued,project:d=>d,limit:d=>({day:d,withheld:input.evidence.withheld})});
    const {outcome,report}=result;
    if (report) {
      runs.push({date,at:report.at});
      day={...day,...result.draft};
      if (report.review) rules=report.review.rules;
      for (const row of report.review?.rows || []) if (!reasons.has(row.id)) reasons.set(row.id,row.text);
      for (const pick of report.selections || []) reasons.set(pick.demandId,pick.why);
    }
    log.push({at,outcome,slot:window.label,assigned:report?.selections?.length || 0,total:day.assignments.length});
    settled=outcome==='no gaps' || (outcome==='draft' && !report.selections?.length)
      ? {day,entry:log.at(-1)} : undefined;
  }
  const state=schedule(day);
  const window=reliefPeriods(day.policy);
  const capacity=inspectCapacity(state,day.policy,window);
  const balances=new Map(capacity.balances.map(p=>[p.staffId,p]));
  const profiles=new Map(state.staff.map(p=>[p.staffId,p]));
  const assignments=new Map(state.assignments.map(a=>[a.demandId,a]));
  const staff=day.staff.map(person=>{
    const id=person.id,p=profiles.get(id),balance=balances.get(id);
    return {key:keys.get(id),name:person.name,group:person.group,available:p.available,
      absent:periods(day.absences.find(row=>row.staff===id)?.periods || ''),
      opening:p.weekly?.remaining ?? null,remaining:balance?.remainingR ?? null,priority:balance?.layer ?? null,
      active:p.active,adHoc:p.dailyAdhoc,support:!!person.contactSupport,
      cap:p.actualWeeklyCap ?? null,occupied:p.actualWeeklyOccupied ?? null};
  });
  const demands=state.demands.map((d,i)=>{
    const a=assignments.get(d.id);
    return {key:'D'+(i+1),period:d.period,subject:d.subject,className:d.classId,venue:d.venueId,
      away:d.absentStaffIds.map(id=>keys.get(id)),cover:keys.get(a?.staffId) || null,origin:a?.origin,
      why:reasons.get(d.id) || (d.subjectRule?.reliefRequired===false?'No relief required':'')};
  });
  const lessons=day.lessons.filter(row=>!row.suspended).map(row=>({subject:row.subject,className:row.className,
    venue:row.venue,teachers:row.teachers.map(id=>keys.get(id)),periods:periods(row.periods)}));
  return {at:singapore(now),staff,lessons,demands,log,window,rules,
    capacity:capacity.periods.map(row=>({period:row.period,eligible:row.green.map(id=>keys.get(id)),exclusions:row.exclusions}))};
}
