import { periods, schedule, requireThat } from './suite-roster-policy.js';

// This preview runs again on the server using its clock, Contacts and saved day.
// Do not infer identity from a timetable name. Keep free periods unavailable too.
export function previewRelief(report, day, directory, starts, now = Date.now()) {
  requireThat(report?.periods?.length, 'Only reports with explicit periods can be confirmed.');
  requireThat(day?.date === report.date && day.schoolDay !== false && day.lessons.some((l) => !l.suspended),
    'No active timetable for this date.');
  const matches = directory.filter((p) => p.email?.trim().toLowerCase() === report.email);
  requireThat(matches.length === 1, 'Check the school account in Contacts. One active record is required.');
  const staff = day.staff.find((row) => row.id === matches[0].id);
  requireThat(staff && staff.group !== 'Daily ad hoc' && staff.baseline !== false,
    'No linked timetable teacher. Check Staff and the published Deploy ID.');
  const prior = new Set(day.absences.filter((r) => r.staff === staff.id).flatMap((r) => periods(r.periods)));
  const started = new Set(periods(day.started));
  const selected = report.periods.filter((p) => {
    const time = Date.parse(day.date + 'T' + starts?.[p] + ':00+08:00');
    return time > now && !started.has(p) && !prior.has(p);
  });
  requireThat(selected.length, 'No new unstarted periods. Check existing timetable absences and timings.');
  requireThat(day.lessons.some((l) => !l.suspended && l.teachers.includes(staff.id) &&
    periods(l.periods).some((p) => selected.includes(p))), 'No active lessons in the remaining periods.');
  const absence = { id: crypto.randomUUID(), staff: staff.id, periods: selected.join(',') };
  const draft = { ...day, absences: [...day.absences, absence] };
  const lessons = schedule(draft).demands.filter((d) =>
    selected.includes(d.period) && d.absentStaffIds.includes(staff.id));
  return { staff, selected, lessons, draft };
}
