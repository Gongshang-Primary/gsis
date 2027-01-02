import {periods} from './suite-roster-policy.js';

// Only a manager sees this result. Compare against the verified start and operational day on
// this date. A copy from a different date cannot establish a prior duty.
// Existing absences still need to create relief for the original teaching slot.
export function placementIssue(rows, operational, staff, current, starting=[]) {
  if (!current) return 'Current absences are unavailable. Refresh the plan before applying.';
  if (!current.records.length) return '';
  const away=new Map(current.records.map(r=>[r.staffId,new Set(r.periods)]));
  const names=new Map(staff.map(p=>[p.id,p.name]));
  const scheduled=new Map();
  for (const grid of [operational,starting]) for (const row of grid) {
    if (row.suspended || row.pit || row.mat || row.recess) continue;
    for (const id of row.teachers) if (away.has(id))
      for (const p of periods(row.periods,false)) {
        const slot=id+':'+p;
        if (!scheduled.has(slot)) scheduled.set(slot,[]);
        scheduled.get(slot).push(row);
      }
  }
  const conflicts=[];
  for (const row of rows) {
    if (row.suspended || row.pit || row.mat || row.recess) continue;
    for (const [index,id] of row.teachers.entries()) {
      if (!away.has(id)) continue;
      for (const p of periods(row.periods,false)) {
        if (!away.get(id).has(p)) continue;
        const previous=scheduled.get(id+':'+p);
        // Replacing someone is a new commitment even if the replacement
        // already taught another lesson in this period.
        const covering=row.coverFor && row.coverFor[index]!==id;
        const sameSlot=previous?.some(old=>old.subject===row.subject && old.className===row.className &&
          !!old.groupOnly===!!row.groupOnly);
        if (!covering && sameSlot) continue;
        conflicts.push(names.get(id)+' · P'+p);
      }
    }
  }
  if (!conflicts.length) return '';
  return 'Reassign new lessons for absent teachers. '+conflicts.slice(0,8).join(', ')+
    (conflicts.length>8 ? ' and '+(conflicts.length-8)+' more' : '')+
    '. Reassign or park these lessons before applying.';
}
