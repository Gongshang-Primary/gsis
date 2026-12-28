import { permitsSubject } from './type-policy.js';
const special = (s, n, code) =>
  s.id === 'da7a0002-0000-4000-8000-' + String(n).padStart(12, '0') || s.short?.trim().toUpperCase() === code;
export const ftSubject = (s) => special(s, 1, 'FT');
export const palSubject = (s) => special(s, 27, 'PAL');
export function classRows(plan) {
  const rows = [];
  for (let i = 0; i < 6; i++)
    for (const c of plan.classes) {
      if (c.levels[i] === null) continue;
      const level = 'P' + (i + 1);
      rows.push({
        id: level + ':' + c.id,
        level,
        classId: c.id,
        name: '',
        venueId: '',
        classIds: [],
        teachers: {},
      });
    }
  return rows;
}
export function rowName(plan, row) {
  const c = plan.classes.find((c) => c.id === row.classId);
  return row.name || (c ? row.level.slice(1) + (c.short || c.name) : '');
}
export function allowed(plan, row, s) {
  return (
    (!ftSubject(s) || !!row.classId) &&
    permitsSubject(plan, s.id, row.classId ? 'class' : 'tg') &&
    plan.loads.find((l) => l.level === row.level)?.[s.id] !== 'n/a'
  );
}
export function duplicateFT(rows, subjects) {
  const seen = new Map(),
    issues = new Set();
  const ft = subjects.filter(ftSubject);
  for (const row of rows)
    if (row.classId)
      for (const subject of ft)
        for (const id of row.teachers[subject.id] ?? []) {
          if (seen.has(id) && seen.get(id) !== row.id) {
            issues.add(seen.get(id));
            issues.add(row.id);
          }
          seen.set(id, row.id);
        }
  return issues;
}
