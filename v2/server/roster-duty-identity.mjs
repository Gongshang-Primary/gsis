import { lessonOrigins } from '../public/roster-lesson-origin.js';
import { periods } from '../public/suite-roster-policy.js';

// A reusable slot ID does not prove the class or participants. Compare
// both the work and the full lesson including the room for audit history.
export function dutyIdentities(day,state) {
  const source = new Map();
  if (state.demands.some(d => d.sharedKey)) {
    const origin=lessonOrigins(day);
    for (const l of day.lessons) if (!l.suspended) {
      for (const n of periods(l.periods)) for (const id of l.teachers)
        source.set(id + ':' + n, [origin(l.id,n),l.className]);
    }
  }

  return new Map(state.demands.map(d => {
    const teachers = [...(d.releaseStaffIds || d.absentStaffIds)].sort();
    const work = JSON.stringify([
      d.lessonId, d.period, d.subject, d.classId, !!d.groupOnly, d.recessGroup,
      d.members, [...(d.staffIds || [])].sort(), [...d.absentStaffIds].sort(),
      d.sharedKey && teachers.map(id => [id,source.get(id + ':' + d.period)]),
    ]);
    return [d.id,{work,key:JSON.stringify([work,d.venueId])}];
  }));
}
