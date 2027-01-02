import { periods, schedule, requireThat, timetableTeacher } from './suite-roster-policy.js';
import { el } from './ui.js';
import { absenceOverlap } from './absence-periods.js';
import { availabilityPeriods } from './roster-periods.js';

export const timetableName = name => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

// Only an applied independent timetable may need an older local teacher ID.
// An exact, unique Contacts name can recover it. Never guess from an alias
// or redirect a known ID, even when another row has the expected name.
function linkedTeacher(day, contact, directory) {
  const linked = day.staff.filter(p => p.id === contact.id);
  if (linked.length) return linked.length === 1 ? linked[0] : undefined;
  if (day.staplerDate !== day.date) return;
  const name = timetableName(contact.name);
  if (!name || directory.filter(p => timetableName(p.name) === name).length !== 1) return;
  const rows = day.staff.filter(p => timetableName(p.name) === name);
  if (rows.length !== 1 || directory.some(p => p.id === rows[0].id)) return;
  // Never use a local ID approved for a different day.
  if (contact.staplerByDate && contact.staplerByDate[day.date] !== rows[0].id) return;
  return rows[0];
}

// The report picker remains P0 to P16. A longer timetable, free slot or
// archived duty can also make a colleague eligible for relief through P39.
const schoolPeriods = Array.from({length:17},(_,p)=>p);
const validClock = time => typeof time==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);

function clockConflict(row, period, starts) {
  if (period<=16) return absenceOverlap(row,{periods:[period]},starts);
  // Never infer a bell for an older period. A known start can establish
  // that the report ended first. Otherwise require a known end as well.
  const clock = p => starts[p] ?? starts['P'+p];
  const start = clock(period), end = clock(period+1);
  if (!validClock(start)) return true;
  if (start>=row.end) return false;
  return !validClock(end) || end<=start || end>row.start;
}

// A reported free period is not a lesson to cover. It still makes the
// reporter unavailable to cover someone else's lesson. Derive only IDs and
// periods. Never turn this projection into confirmed timetable absences.
export function reportedAway(day, reports = [], directory = [], starts, released = [], onContribution) {
  if (!day?.staff?.length || !reports?.length || !directory?.length) return [];
  const byEmail = new Map(), byId=new Map(), periodsByStaff = new Map();
  let all;
  for (const contact of directory) {
    if (contact.id) byId.set(contact.id,contact);
    const key = contact.email?.trim().toLowerCase();
    if (key) byEmail.set(key, byEmail.has(key) ? null : contact);
  }
  for (const row of reports) {
    if (row.date !== day.date) continue;
    const current = byEmail.get(row.email?.trim().toLowerCase());
    const contact = !row.reportedStaffId ? current : byId.get(row.reportedStaffId) ||
      (!current?.id && current?.staplerByDate?.[day.date] ? current : undefined);
    const teacher = contact && linkedTeacher(day, contact, directory);
    if (!teacher) continue;
    // Earlier reports may cover a clock interval or a whole day. Use the
    // same boundaries as the report form, including a short partial overlap.
    // These periods limit availability only. Confirmation still requires
    // a report with explicit periods and an active lesson.
    let unavailable = row.periods;
    if (!unavailable) {
      all ??= availabilityPeriods(day,starts,released);
      if (row.start) requireThat(row.end && schoolPeriods.every(p=>starts?.[p]),
        'Check school timings before assigning cover.');
      unavailable = row.start ? all.filter(p=>clockConflict(row,p,starts)) : all;
    }
    if (!unavailable.length) continue;
    onContribution?.(row,teacher.id,unavailable);
    if (!periodsByStaff.has(teacher.id)) periodsByStaff.set(teacher.id, new Set());
    for (const n of unavailable) periodsByStaff.get(teacher.id).add(n);
  }
  return Array.from(periodsByStaff, ([staffId, values]) => ({
    staffId, periods: [...values].sort((a,b) => a-b),
  }));
}

// A retained baseline teacher, a free period or a suspended lesson alone
// cannot put a name in Assign Relief. Keep the original calendar report.
export function reliefTeacher(day, staffId, selected) {
  if (!day || !selected?.length) return;
  const rows = day.staff.filter(p => p.id === staffId);
  if (rows.length !== 1 || !timetableTeacher(day, rows[0])) return;
  if (day.lessons.some(l => !l.suspended && l.teachers.includes(staffId) &&
      periods(l.periods).some(p => selected.includes(p)))) return rows[0];
}

export function reliefSelection(report, day, directory, starts, now) {
  requireThat(report?.reliefRequired!==false, 'No relief requested for this report.');
  requireThat(report?.periods?.length, 'Only reports with explicit periods can be confirmed.');
  requireThat(day?.date === report.date && day.schoolDay !== false && day.lessons.some((l) => !l.suspended),
    'No active timetable for this date.');
  const matches = directory.filter(p => report.reportedStaffId ?
    p.id===report.reportedStaffId || (!p.id && p.staplerByDate?.[day.date] && p.email===report.email) :
    p.email?.trim().toLowerCase() === report.email);
  requireThat(matches.length === 1, 'Check the school account in Contacts. One active record is required.');
  requireThat(matches[0].email?.trim().toLowerCase()===report.email,
    'The teacher account changed. Check Contacts before confirming relief.');
  const staff = linkedTeacher(day, matches[0], directory);
  requireThat(staff && timetableTeacher(day, staff),
    'No linked timetable teacher. Check Staff or the applied STAPLER plan.');
  const prior = new Set(day.absences.filter((r) => r.staff === staff.id).flatMap((r) => periods(r.periods)));
  const started = new Set(periods(day.started));
  const selected = report.periods.filter((p) => {
    const time = Date.parse(day.date + 'T' + starts?.[p] + ':00+08:00');
    return time > now && !started.has(p) && !prior.has(p);
  });
  requireThat(selected.length, 'No new unstarted periods. Check existing timetable absences and timings.');
  requireThat(reliefTeacher(day, staff.id, selected), 'No active lessons in the remaining periods.');
  return { staff, selected };
}

// The school calendar may list many reports. Do not run a full allocation
// snapshot for each row. Recheck the saved day at preview and on confirmation.
export function eligibleRelief(report, day, directory, starts, now = Date.now()) {
  try { return !!reliefSelection(report, day, directory, starts, now); }
  catch { return false; }
}

export function previewRelief(report, day, directory, starts, now = Date.now()) {
  const { staff, selected } = reliefSelection(report, day, directory, starts, now);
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

// Compare the report and the actual lesson decisions shown for this teacher.
// An unrelated confirmation may append other absences on the same date.
export function confirmationReview(report, day, starts, {staff,selected,lessons}) {
  return {
    report, starts, teacher:[staff.id,staff.name], selected, lessons,
    existing:day.absences.filter(a => a.staff === staff.id),
    reservations:day.peerReservations || [],
  };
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
