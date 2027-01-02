import { confirmationDay, noticeRoster } from './suite-roster-storage.mjs';
import { providerAvailability } from './roster-availability.mjs';
import { dutyStarts, publishedTimes } from './roster-duty-times.mjs';
import { preferences } from './wa-settings.mjs';
import { schoolInterval } from '../public/roster-period-time.js';
import { periods } from '../public/suite-roster-policy.js';
import { availabilityPeriods } from '../public/roster-periods.js';

// Snapshot IDs are randomised or local to the visible date. Only the
// original account links can join them to working records, never a name.
function frozenAliases(sql,view,publication) {
  const {appliedVersion,day}=view;
  const table=appliedVersion ? 'stapler_grid_accounts' : 'roster_personal_links';
  if (![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",table)].length ||
      (!appliedVersion && !publication)) return new Map();
  const links=appliedVersion ?
    sql.exec('SELECT staff,detail FROM stapler_grid_accounts WHERE day=? AND version=?',day.date,appliedVersion) :
    sql.exec('SELECT staff,detail FROM roster_personal_links WHERE publication=?',publication);
  const aliases=new Map(),seen=new Set();
  for (const {staff,detail} of links) {
    let alias;
    try { alias=JSON.parse(detail).alias; } catch { return new Map(); }
    if (!alias) continue;
    if (seen.has(alias)) return new Map();
    seen.add(alias);
    aliases.set(staff,alias);
  }
  return aliases;
}

// The same minimal result is returned for all staff. Do not send assignment
// details, report types, working hours, quotas, account IDs or explanations.
export function meetingStatus(sql,view,baselineAliases) {
  const {day}=view;
  const {date}=day;
  const data=confirmationDay(sql,date)?.data ?? noticeRoster(sql,date,date);
  const working=data.days?.[date];
  if (!working || working.date!==date || working.schoolDay===false || working.verified===false) return;
  const publication=data.visibility?.[date] && data.archive?.findLast(row=>row.date===date)?.id;
  const aliases=baselineAliases ?? frozenAliases(sql,view,publication);
  const issued=publication ? publishedTimes(sql,publication) : undefined;
  const clocks=view.periodTimes ?? (baselineAliases ? undefined : issued);
  const liveStarts=preferences(sql).timing.periodStarts;
  const starts=dutyStarts(clocks,liveStarts);
  const periodTimes=Array.from({length:17},(_,p)=>schoolInterval(starts,p));
  const project=providerAvailability(sql,data.absenceCalendar);
  // An unpublished choice must not affect even an anonymous busy signal.
  // Read actual absences separately so this view never needs to construct
  // the operational allocator, its draft cover or proposed arrangements.
  const current=project.absences(working,false,liveStarts);
  const busy=new Map(),taught=new Map();
  const mark=(map,id,list)=>{
    if (!map.has(id)) map.set(id,new Set());
    for(const p of list) map.get(id).add(p);
  };
  for (const l of day.lessons) if (!l.suspended)
    for (const id of l.teachers) mark(taught,id,periods(l.periods));
  const numbers=availabilityPeriods(day,starts);
  function block(id,period,time) {
    mark(busy,id,[period]);
    if (!time || time===periodTimes[period]) return;
    const [from,until]=time.split(' to ');
    for(const p of numbers) {
      const [start,end]=(periodTimes[p] || '').split(' to ');
      if (start && start<until && from<end) mark(busy,id,[p]);
    }
  }
  for (const a of current.absences)
    for (const p of periods(a.periods,false)) block(a.staff,p,schoolInterval(liveStarts,p));
  for (const a of current.reportedAway || [])
    for (const p of a.periods) block(a.staffId,p,schoolInterval(liveStarts,p));
  // Until Daily Notify changes the release, only the last visible duty
  // blocks a meeting. Check frozen bells for an overlap as well.
  if (data.visibility?.[date]) for (const row of data.published?.[date] || []) {
    if (!row.coverStaffId) continue;
    block(row.coverStaffId,row.period,issued?.[row.period]);
  }
  const result={},visible=new Set(day.staff.map(s=>s.id));
  for (const person of current.staff) {
    const alias=aliases.get(person.id);
    if (!visible.has(alias)) continue;
    // Only a dated ad hoc activation describes attendance. Historical
    // regular Staff entries neither prove attendance nor record absence.
    const known=person.group==='Daily ad hoc';
    const hours=known ? new Set(periods(person.available)) : null;
    const status=result[alias]={free:[],busy:[]};
    for(const p of numbers) {
      if (taught.get(alias)?.has(p)) continue;
      if (busy.get(person.id)?.has(p) || person.active===false || (known && !hours.has(p)))
        status.busy.push(p);
      else if (known && periodTimes[p] && periodTimes[p]===schoolInterval(liveStarts,p)) status.free.push(p);
    }
  }
  return {meeting:result,periodTimes};
}
