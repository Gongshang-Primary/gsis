import { normalLoad } from './load-policy.js';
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
  return c ? row.level.slice(1) + (c.short || c.name) : row.name || '';
}
// Deploy Info and Roster use the same order within each level.
export function orderedTeachingGroups(rows) {
  return [...rows].filter(row=>!row.classId)
    .sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
}
// A shared TG teaches one weekly load. Blank is distinct from a planned zero.
export function tgLoad(plan, levels, subjectId, referenceLevel) {
  if (referenceLevel && levels.includes(referenceLevel)) levels = [referenceLevel];
  const values = new Set(
    levels.map((level) => normalLoad(plan.loads.find((r) => r.level === level)?.[subjectId] ?? '')),
  );
  return values.size === 1 ? [...values][0] : null;
}

export function allowed(plan, row, s) {
  return (
    (!ftSubject(s) || !!row.classId) &&
    permitsSubject(plan, s.id, row.classId ? 'class' : 'tg') &&
    (!row.subjectId || row.subjectId === s.id) &&
    (row.levels ?? [row.level]).every((level) => plan.loads.find((l) => l.level === level)?.[s.id] !== 'n/a')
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

// Store an explicit opt out per subject. No marker means the existing automatic
// behaviour, including on plans created before overrides were introduced.
export function canOverridePal(row, subject) {
  return !!row.classId && ['P1', 'P2'].includes(row.level) && palSubject(subject);
}
export function overridesPal(row, key) {
  return row?.palOverrides?.includes(key) === true;
}
// Only list inherited teachers that the cell does not already assign manually.
export function inheritedPalTeachers(plan, row, subject) {
  if (!plan.palFormTeachers || !canOverridePal(row, subject) ||
      overridesPal(row, subject.id) || !allowed(plan, row, subject)) return [];
  const manual = row.teachers[subject.id] ?? [];
  const form = plan.subjects.filter(ftSubject).flatMap(ft => row.teachers[ft.id] ?? []);
  return [...new Set(form)].filter(id => !manual.includes(id));
}
export function setPalOverride(row, key, enabled) {
  const keys = new Set(row.palOverrides);
  if (enabled) keys.add(key);
  else keys.delete(key);
  if (keys.size) row.palOverrides = [...keys].sort();
  else delete row.palOverrides;
}

// Compare only manual PAL selections and PAL group scope. Changing a form
// teacher, a room, another subject or row sorting is a separate permission.
export function manualPal(plan,rows=plan.ip?.rows || []) {
  const ids = plan.subjects.filter(palSubject).map(s=>s.id).sort();
  const result=[];
  for (const row of rows) {
    const manual=ids.filter(id=>row.teachers[id]?.length).map(id=>[id,row.teachers[id]]);
    if (!manual.length && !row.palOverrides?.length && !ids.includes(row.subjectId)) continue;
    result.push([row.id,manual,row.palOverrides,row.level,row.classIds,row.levels,row.classKeys,row.subjectId,
      row.allClasses,row.weeklyPeriods,row.referenceLevel]);
  }
  return JSON.stringify(result.sort(([a],[b])=>a.localeCompare(b)));
}
