import { Problem } from './classes.mjs';
import { issuedClock } from './roster-duty-times.mjs';
import { publishedTimetable } from './roster-public-timetable.mjs';
import { classBreaks, recordedClasses } from '../public/roster-timetable-cells.js';
import { schoolInterval } from '../public/roster-period-time.js';
import { lockStarts } from '../public/roster-issued-hours.js';
import { display, freezeStarted, periods } from '../public/suite-roster-policy.js';

const stop=p=>{throw new Problem('P'+p+' has started. Keep its timetable and relief unchanged.',409);};
const today=now=>new Date(now+8*3600000).toISOString().slice(0,10);

// A long card can change its later periods. Compare the actual occupants
// of each earlier period, including periods empty on only one side.
function cells(day,locked) {
  const result=new Map();
  const names=new Map(day.staff.map(p=>[p.id,p.name]));
  for (const row of day.lessons) for (const p of periods(row.periods)) {
    if (!locked.has(p)) continue;
    if (!result.has(p)) result.set(p,[]);
    result.get(p).push(JSON.stringify([row.className,!!row.groupOnly,row.subject,row.venue || '',
      !!row.suspended,[...row.teachers].sort().map(id=>[id,names.get(id)])]));
  }
  for (const row of classBreaks(day,recordedClasses(day))) for (const p of row.periods) {
    if (!locked.has(p)) continue;
    if (!result.has(p)) result.set(p,[]);
    result.get(p).push(JSON.stringify(['Recess',row.className]));
  }
  return result;
}

export function fixedPeriods(sql,data,before,proposed,starts,now) {
  const {date}=before;
  const issued=issuedClock(sql,data,date);
  if (issued) {
    if (!issued.times?.length) throw new Problem('Verify the recorded duty times before applying this timetable.',409);
    for (const row of data.published[date]) if (row.coverStaffId &&
        issued.times[row.period]!==schoolInterval(starts,row.period))
      throw new Problem('P'+row.period+' has different published duty times. Review the school clock before applying.',409);
  }
  let times=lockStarts(date,starts,issued);
  let applied;
  if (before.staplerDate===date && date===today(now)) {
    applied=publishedTimetable(sql,date).periodTimes;
    if (!applied?.length) throw new Problem('Verify the earlier applied school clock before changing today’s timetable.',409);
    times=lockStarts(date,times,{date,times:applied,periods:applied.map((_,p)=>p)});
  }
  const locked=new Set(periods(freezeStarted(before,times,now).started));
  if (!locked.size) return locked;
  const a=cells(before,locked), b=cells(proposed,locked);
  for (const p of locked) {
    if (applied && applied[p]!==schoolInterval(starts,p)) stop(p);
    if (JSON.stringify(a.get(p)?.sort())!==JSON.stringify(b.get(p)?.sort())) stop(p);
  }
  return locked;
}

// The issued receipt stays in force until Daily Notify. A changed draft
// never replaces that evidence, including a hidden publication.
export function checkReliefHistory(data,before,day,locked,impact) {
  const published=data.published?.[day.date];
  if (!locked.size && !published) return;
  const rows=display(day);
  if (locked.size) {
    const earlier=display(before);
    const fixed=list=>new Map(list.filter(r=>locked.has(r.period)).map(row=>[row.id,row]));
    const a=fixed(earlier), b=fixed(rows);
    for (const [id,row] of a) if (JSON.stringify(row)!==JSON.stringify(b.get(id))) stop(row.period);
    for (const row of b.values()) if (!a.has(row.id)) stop(row.period);
  }
  if (published) {
    const current=new Map(rows.map(row=>[row.id,row]));
    impact.releasedChanges=published.filter(row=>row.coverStaffId &&
      JSON.stringify(row)!==JSON.stringify(current.get(row.id))).length;
  }
}
