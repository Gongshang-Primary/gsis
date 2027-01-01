import { periods } from './roster-periods.js';
import { schoolInterval } from './roster-period-time.js';
import { membership } from './roster-membership.js';

const blank = () => ['', '', '', ''];
const combine = (left, right) => left.map((text,i)=>[text,right[i]].filter(Boolean).join(' + '));

// Classic compares four fields. A class called "TG Blue" and the teaching
// group "Blue" have the same compact label but occupy different fields.
function details(row) {
  const [classes,group]=(row.members || [row])
    .map(({className,classId,groupOnly})=>membership({className:className ?? classId,groupOnly}))
    .reduce(combine,['','']);
  return [row.subject || '',classes,row.venue || '',group || row.groupName || ''];
}

// Match Classic dailyTimetable, including replacement rather than a third
// row. Only the authenticated teacher's already released data belongs here.
export function personalDay({date,name,day,duties=[],periodTimes,starts,lastPeriod}) {
  const linked = day?.date===date;
  const baseline = linked && Array.isArray(day.baseline);
  const original = new Map(), modified = new Map();
  function lessons(grid,list) {
    for (const row of list || []) {
      if (row.suspended) continue;
      for (const p of periods(row.periods)) {
        const existing=grid.get(p);
        grid.set(p,existing ? combine(existing,details(row)) : details(row));
      }
    }
  }
  if (linked) {
    if (baseline) lessons(original,day.baseline);
    lessons(modified,day.lessons);
    for (const p of day.absent || []) modified.set(p,['Absent','','','']);
    for (const duty of duties) {
      const p=duty.period;
      if (!Number.isInteger(p) || p<0 || p>39) continue;
      const next=details(duty);
      modified.set(p,duty.combined || duty.charge===0 ? combine(modified.get(p) || blank(),next) : next);
    }
  }
  const end=linked && Number.isInteger(lastPeriod) && lastPeriod<40 ? lastPeriod : 16;
  const last=Math.max(16,end,...original.keys(),...modified.keys());
  const columns=Array.from({length:last+1},(_,period)=>{
    const time=periodTimes ? periodTimes[period] : schoolInterval(starts,period);
    const [start='',end='']=(time || '').split(' to ');
    return {period,start,end};
  });
  // The same P number may now be a different lesson. Classic aligns
  // both endpoints of the issued interval before showing a difference.
  const unmatchedPeriods=[];
  const cells=grid=>columns.map(({period})=>{
    let index=period;
    if (grid===original && baseline && day.baselineTimes) {
      const issued=periodTimes?.[period];
      index=issued ? day.baselineTimes.indexOf(issued) : -1;
      if (index<0 || index!==day.baselineTimes.lastIndexOf(issued)) {
        unmatchedPeriods.push(period);
        return blank();
      }
    }
    return grid.get(index) || blank();
  });
  return {date,name:name || '',periods:columns,baseline:{cells:cells(original)},modified:{cells:cells(modified)},
    ...(baseline && ['working','upload'].includes(day.baselineSource) && {baselineSource:day.baselineSource}),
    ...(unmatchedPeriods.length && {unmatchedPeriods}),linked,baselineKnown:baseline,clock:periodTimes?'published':'reference'};
}
