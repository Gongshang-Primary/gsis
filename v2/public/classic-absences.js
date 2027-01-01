import {planTiming} from './stapler-times.js';

// V2 sends school periods, not the original coverage intervals. Never move
// these markers onto a custom clock, even if it uses the same period numbers.
export function schoolDay(data, plan) {
  const starts=data.schoolPeriodStarts;
  if (!Array.isArray(starts) || starts.length!==17 || !Array.isArray(plan.periods)) return false;
  try {
    const school=planTiming({starts});
    const saved=planTiming({starts:data.starts ?? starts,ends:data.ends,endOfDayMinutes:data.endOfDayMinutes});
    if (JSON.stringify(saved)!==JSON.stringify(school)) return false;
    return plan.endOfDayMinutes===school.endOfDayMinutes && plan.periods.length===school.periods.length &&
      school.periods.every(({period,startMinutes,endMinutes})=>{
        const p=plan.periods[period];
        return p?.period===period && p.startMinutes===startMinutes && p.endMinutes===endMinutes;
      });
  } catch {
    return false;
  }
}

const validRevision=n=>Number.isSafeInteger(n) && n>=0;

// Keep this separate from the plan, recovery JSON and undo history. Only the
// server can bind an absence to a planning alias. An unknown check clears
// previous markers in Classic. A verified empty day returns records: [].
export function classicAbsences(data,plan,previous) {
  const unavailable={currentAbsences:null};
  const snapshot=data?.currentAbsences;
  if (!snapshot || data.canApply!==true || data.canViewPast || data.viewMode==='confirmed' ||
      !plan || data.date!==plan.date || snapshot.date!==plan.date || !/^20\d\d-\d\d-\d\d$/.test(plan.date) ||
      !Number.isFinite(Date.parse(plan.date)) || new Date(plan.date).toISOString().slice(0,10)!==plan.date ||
      (plan.v2Version!==undefined && plan.v2Version!==data.version) ||
      !validRevision(data.version) || snapshot.version!==data.version || !validRevision(data.revision) ||
      !validRevision(snapshot.revision) || snapshot.revision<data.revision ||
      typeof snapshot.checkedAt!=='string' || !Number.isFinite(Date.parse(snapshot.checkedAt)) ||
      !Array.isArray(snapshot.records) || !Array.isArray(data.staff) || !Array.isArray(plan.teachers) ||
      !schoolDay(data,plan)) return unavailable;
  const {date,revision,checkedAt}=snapshot;
  if (previous?.date===date && (revision<previous.revision ||
      (revision===previous.revision && Date.parse(checkedAt)<Date.parse(previous.checkedAt)))) return unavailable;
  const aliases=new Map(data.staff.map(p=>[p?.id,p]));
  const teachers=new Map(plan.teachers.map(t=>[t?.staffId,t]));
  if (aliases.size!==data.staff.length || teachers.size!==plan.teachers.length) return unavailable;
  for (const [id,member] of aliases)
    if (typeof id!=='string' || !id || typeof member.name!=='string' || !member.name.trim() ||
        teachers.get(id)?.name!==member.name.trim()) return unavailable;
  const seen=new Set(), records=[];
  for (const row of snapshot.records) {
    const staffId=row?.staffId, member=aliases.get(staffId), teacher=teachers.get(staffId);
    if (!member || member.guest || seen.has(staffId) ||
        !Array.isArray(row.periods) || !row.periods.length) return unavailable;
    seen.add(staffId);
    const periods=[...row.periods];
    if (periods.some(p=>!Number.isInteger(p) || p<0 || p>=plan.periods.length) ||
        new Set(periods).size!==periods.length) return unavailable;
    records.push({staffId,name:teacher.name,periods:periods.sort((a,b)=>a-b)});
  }
  return {currentAbsences:{date,revision,checkedAt,records}};
}
