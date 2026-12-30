import { classRows, rowName } from '../public/ip-policy.js';
import { canDeploy, shortName } from '../public/teacher-policy.js';
import { days, timeRange } from '../public/safety-policy.js';
import { listKeys, placementRoles, programLists } from '../public/program-lists.js';

// Publish display values only. Never serialize staff records, editor notes or planning settings.
export function readerState(user, plan) {
  if (!plan) return { user, plans: [], published: null };
  const { id, name, revision, publishedAt } = plan;
  const published = { id, name, revision, publishedAt };
  const teachers = new Map((plan.teachers ?? []).filter(canDeploy).map((t) => [t.id, t.ttbName]));
  const names = (ids = []) => ids.map((key) => teachers.get(key)).filter(Boolean).join(', ');
  const subjects = plan.subjects ?? [];
  const rows = new Map([...classRows(plan), ...(plan.ip?.rows ?? [])].map((r) => [r.id, r]));
  // Effective assignments include PAL teachers derived from form classes.
  const byClass = new Map();
  const byTeacher = new Map();
  function add(index, key, subject, value) {
    if (!index.has(key)) index.set(key, new Map());
    const cells = index.get(key);
    if (!cells.has(subject)) cells.set(subject, []);
    cells.get(subject).push(value);
  }
  for (const a of plan.ip?.assignments ?? []) {
    if (!rows.has(a.rowId) || !teachers.has(a.teacherId)) continue;
    add(byClass, a.rowId, a.subjectId, teachers.get(a.teacherId));
    add(byTeacher, a.teacherId, a.subjectId, rowName(plan, rows.get(a.rowId)));
  }
  function timetable(title, label, entries, index) {
    return {
      title,
      headers: [label, ...subjects.map(shortName)],
      rows: entries.map(([key, text]) => [
        text, ...subjects.map((s) => index.get(key)?.get(s.id)?.join(', ') || ''),
      ]),
    };
  }
  const reports = [
    timetable('Teachers', 'TTb Name', [...teachers], byTeacher),
    timetable('IP', 'Class / TG', [...rows].map(([key, row]) => [key, rowName(plan, row)]), byClass),
    ...listKeys.map((kind) => {
      const roles = placementRoles(kind);
      return {
        title: programLists[kind],
        headers: ['Group', ...Object.values(roles)],
        rows: (plan[kind] ?? []).filter((group) => group.name.trim()).map((group) => [
          group.name, ...Object.keys(roles).map((role) => names(plan.placements?.[kind]?.[group.id]?.[role])),
        ]),
      };
    }),
    {
      title: 'Safety Duties',
      headers: ['Duty', 'Time', ...days],
      rows: (plan.safety ?? []).map((d) => [
        d.name, timeRange(d), ...days.map((_, day) => d.days.includes(day) ? teachers.get(d.teachers[day]) || '' : 'N/A'),
      ]),
    },
  ];
  return { user, plans: [{ ...published, reports }], published };
}
