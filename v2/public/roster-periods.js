// Shared parser for dated lessons, scheduling and recess conflict checks.
export function periods(raw, blank = true) {
  const all = new Set();
  const value = String(raw ?? '').trim();
  if (!value && blank) return [];
  for (const item of value.split(',')) {
    const m = item.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/);
    if (!m || +m[1] > +(m[2] ?? m[1]) || +(m[2] ?? m[1]) >= 40)
      throw Error('Use periods 0 to 39, for example 1-3,6.');
    for (let i = +m[1]; i <= +(m[2] ?? m[1]); i++) all.add(i);
  }
  return [...all].sort((a, b) => a - b);
}

// Capacity, relief checks and archived publication reviews use the same
// whole day. Include free periods before and after the last taught lesson.
export function availabilityPeriods(day, starts, released = []) {
  let last = 16;
  for (const key of Object.keys(starts || {})) {
    const p = Number(key.replace(/^P/,''));
    if (p < 40 && Number.isInteger(p)) last = Math.max(last,p);
  }
  for (const lesson of day.lessons || []) last = Math.max(last,periods(lesson.periods).at(-1) ?? 0);
  for (const person of day.staff) last = Math.max(last,periods(person.available).at(-1) ?? 0);
  for (const row of released) if (row.coverStaffId && Number.isInteger(row.period) && row.period < 40)
    last = Math.max(last,row.period);
  return Array.from({length:last+1},(_,p)=>p);
}

// The relief window is a policy choice. Grid width and meeting time do
// not depend on relief eligibility. An explicitly empty selection is valid.
const standardRelief=Object.freeze(Array.from({length:13},(_,p)=>p));
export const reliefPeriods=policy=>policy.reliefPeriods ?? standardRelief;

export function settingsPeriods(day,starts,sourceLast) {
  let last=Number.isInteger(sourceLast) && sourceLast>=0 && sourceLast<40 ? sourceLast : -1;
  for(const [key,value] of Object.entries(starts || {})) {
    const p=Number(key.replace(/^P/,''));
    if(Number.isInteger(p) && p>=0 && p<40 && value) last=Math.max(last,p);
  }
  for(const l of day.lessons || []) last=Math.max(last,periods(l.periods).at(-1) ?? -1);
  return Array.from({length:1+(last<0 ? 16 : last)},(_,p)=>p);
}
