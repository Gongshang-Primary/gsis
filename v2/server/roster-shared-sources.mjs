import { periods, schedule } from '../public/suite-roster-policy.js';

// The browser receives class labels, never an array of absent staff IDs.
const participants = new WeakMap();
export function recordSharedStaff(view, demands) {
  const byPeriod = new Map();
  for (const d of demands)
    if (d.sharedKey && d.absentStaffIds.length > 1)
      byPeriod.set(d.period, d.absentStaffIds);
  if (byPeriod.size) participants.set(view, byPeriod);
  return view;
}
export const sharedStaff = (view, period) => participants.get(view)?.get(period);

// Called only as confirmRelief appends a dated absence. A shared lesson first
// needs cover when its last teacher leaves. Retain only unambiguous prior
// absences at the same period. The caller must still verify each report.
export function newSharedSources(day, staffId) {
  const added = day.absences.at(-1);
  if (!added || added.staff !== staffId || day.absences.length < 2) return [];
  const selected = new Set(periods(added.periods));
  const prior = new Map();
  for (const a of day.absences.slice(0,-1)) {
    for (const period of periods(a.periods)) {
      if (!selected.has(period)) continue;
      const key = a.staff + ':' + period;
      prior.set(key, prior.has(key) ? null : a.id);
    }
  }
  if (!prior.size) return [];
  const result = [];
  for (const d of schedule(day).demands) {
    if (!d.sharedKey || d.retainedOnly || !selected.has(d.period) || !d.absentStaffIds.includes(staffId) ||
        prior.has(staffId + ':' + d.period)) continue;
    for (const id of d.absentStaffIds) {
      if (id === staffId) continue;
      const absenceId = prior.get(id + ':' + d.period);
      if (absenceId) result.push({absenceId, staffId:id, period:d.period, demandId:d.id});
    }
  }
  return result;
}
