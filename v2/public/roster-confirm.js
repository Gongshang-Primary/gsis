import { periods, schedule, requireThat } from './suite-roster-policy.js';
import { el } from './ui.js';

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
  // The server takes this decision from the saved report. Never copy the
  // original reason, reporter or email into timetable data.
  if (report.leaveSchoolEarly === true) {
    absence.typeId = 'lse';
    absence.lseReportId = report.id;
  }
  const draft = { ...day, absences: [...day.absences, absence] };
  const lessons = schedule(draft).demands.filter((d) =>
    selected.includes(d.period) && d.absentStaffIds.includes(staff.id));
  return { staff, selected, lessons, draft };
}

// Full day edits cannot create or move the marker. Only a server confirmation
// adds one. Shorten or cancel runs separately against the saved absence.
export function protectLse(previous, next) {
  for (const date of new Set([...Object.keys(previous.days || {}), ...Object.keys(next.days || {})])) {
    const prior = previous.days?.[date], day = next.days?.[date];
    if (prior === day) continue;
    const marked = row => row.typeId === 'lse' || Object.hasOwn(row, 'lseReportId');
    const saved = new Map((prior?.absences || []).filter(marked).map(row => [row.id, row]));
    const message = 'Confirm Leave School Early from the saved report. Use Shorten or cancel to release cover.';
    for (const row of day?.absences || []) {
      if (!marked(row)) continue;
      const old = saved.get(row.id);
      requireThat(old && old.staff === row.staff && old.periods === row.periods &&
        old.typeId === row.typeId && old.lseReportId === row.lseReportId, message);
      saved.delete(row.id);
    }
    requireThat(saved.size === 0, message);
  }
}

// The duty panel lists reports even when there is no timetable to confirm.
// A saved report alone is never evidence that WhatsApp was delivered.
export function lseNotices(ctx, day) {
  const { user, data, absenceContacts = [] } = ctx;
  const duty = data.onDuty?.[day.date] || [];
  if (user.role !== 'admin' && !(['user','power'].includes(user.role) && duty.includes(user.email))) return null;
  const names = new Map();
  for (const row of data.absenceCalendar || []) {
    if (row.date !== day.date || row.leaveSchoolEarly !== true) continue;
    const matches = absenceContacts.filter(p => p.email === row.email);
    const contact = matches.length === 1 && matches[0];
    names.set(contact?.id || row.email, contact?.name || 'Check the teacher in Contacts');
  }
  for (const row of day.absences || []) {
    if (row.typeId !== 'lse' || row.lseReportId) continue;
    const staff = day.staff.find(p => p.id === row.staff);
    if (staff) names.set(row.staff, staff.name);
  }
  if (!names.size) return null;
  const panel = el('section');
  panel.setAttribute('data-lse-notices', '');
  panel.append(el('h3', 'Leave School Early notices'), el('p', [...names.values()].join(' · ')),
    el('small', duty.length ? 'For information only. Check WhatsApp for delivery status.' :
      'No duty SMC scheduled for this date.', 'hint'));
  return panel;
}
