import {recessSnapshot} from '../public/recess-snapshot.js';
import { baselineRows } from '../public/roster-import.js';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';

// Fresh local identifiers. No names are matched to school accounts, other
// dates or a Deploy record. An unreviewed teacher cannot get relief.
export function ascDay(model, date, week, policy) {
  const rows = baselineRows(model,date,week);
  const result = emptyDay(date);
  if (policy) result.policy = structuredClone(policy);
  result.staff = model[week].blocks.map((b,i)=>({
    id:'t'+date+'_'+i, name:b.name, group:'EO', available:'', quota:'',
  }));
  result.lessons = rows.map(({id,subject,className,groupOnly,venue,periods,source})=>({
    id, subject, className, ...(groupOnly ? {groupOnly:true} : {}), venue, periods, teachers:[result.staff[source].id],
  }));
  schedule(result);
  return result;
}

// Read the actual saved decisions, including zero-charge combined lessons,
// hard caps, manual gaps, pending peer requests and recess supervision.
export function standaloneDay(day) {
  const { date, policy, staff, lessons, started, absences, assignments } = day;
  if ((day.reliefExclusions!==undefined && (!Array.isArray(day.reliefExclusions) ||
      day.reliefExclusions.some(id=>typeof id!=='string'))) ||
      staff.some(p=>p.active!==undefined && typeof p.active!=='boolean'))
    throw Error('Check staff eligibility in this backup.');
  const blocked=new Set(day.reliefExclusions);
  const reliefExclusions=staff.filter(p=>blocked.has(p.id)).map(p=>p.id);
  const pick = keys => row =>
    Object.fromEntries(keys.filter(k => Object.hasOwn(row,k)).map(k => [k,row[k]]));
  const result = {
    date, policy, started,
    ...(reliefExclusions.length ? {reliefExclusions} : {}),
    staff: staff.map(pick(['id','name','group','available','quota','given','entitlement','active',
      'annual','baseline','rotation','employmentCapRequired','actualWeeklyCap','actualWeeklyOccupied'])),
    lessons: lessons.map(pick(['id','teachers','className','groupOnly','periods','subject','venue','suspended'])),
    absences: absences.map(pick(['id','staff','periods','note'])),
    assignments: assignments.map(pick(['demandId','staffId','origin','protected','charge','overrideReason'])),
    ...pick(['manualNoCover','noCoverReasons','schoolDay'])(day),
    ...(typeof day.verified === 'boolean' ? { verified: day.verified } : {}),
    ...(day.reportedAway?.length ? {reportedAway:day.reportedAway.map(pick(['staffId','periods']))} : {}),
    ...(day.staplerDate === date ? {staplerDate:date} : {}),
    ...recessSnapshot(day),
    ...(day.recess ? {recess:{
      baseName:day.recess.baseName,
      activations:day.recess.activations.filter(r=>r.from<=date && date<=r.to)
        .map(r=>({...pick(['id','levels','periodsByLevel','followLevels'])(r),from:date,to:date})),
    }} : {}),
    ...(day.formClasses ? {formClasses:day.formClasses.map(pick(['name','className','level','venue','suffix']))} : {}),
    ...(day.peerReservations ? {peerReservations:day.peerReservations.map(pick(['staffId','periods','status']))} : {}),
  };
  schedule(result);
  return structuredClone(result);
}
