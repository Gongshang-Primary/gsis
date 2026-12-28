import { Problem, uuid, string } from './classes.mjs';
import {
  teacherFields,
  emptyTeacher,
  teacherName,
  teacherCatalog,
  teacherErrors,
} from '../public/teacher-policy.js';

export function refreshTeachers(plan, validate = false) {
  plan.teachers ??= [];
  if (!plan.teachers.length) return;
  if (validate) {
    const [problem] = teacherErrors(plan.teachers, plan);
    if (problem) throw new Problem('Teachers · ' + problem.label);
  }
  const catalog = teacherCatalog(plan);
  for (const row of plan.teachers) row.ttbName = teacherName(row, plan, catalog).ttbName;
}
export function mergeTeachers(plan, edits, checkLock) {
  if (!Array.isArray(edits) || edits.length > 500) throw new Problem('Invalid teacher edits.');
  const current = new Map(plan.teachers.map((r) => [r.id, r])),
    seen = new Set(),
    changes = [];
  for (const edit of edits) {
    if (
      !uuid(edit?.id) ||
      seen.has(edit.id) ||
      !edit.values ||
      typeof edit.values !== 'object' ||
      Array.isArray(edit.values)
    )
      throw new Problem('Invalid teacher edit.');
    seen.add(edit.id);
    let row = current.get(edit.id);
    if (edit.added === true) {
      if (row) throw new Problem('Teacher already exists.', 409);
      row = { ...emptyTeacher, id: crypto.randomUUID(), staffId: crypto.randomUUID() };
      plan.teachers.push(row);
    } else if (!row) throw new Problem('Teacher no longer exists. Reload Teachers.', 409);
    const before = row.ttbName;
    const fields = [];
    for (const [key, raw] of Object.entries(edit.values)) {
      if (!Object.hasOwn(teacherFields, key)) throw new Problem('Unknown teacher field.');
      if (key === 'acting' && typeof raw !== 'boolean') throw new Problem('Invalid acting flag.');
      const value =
        key === 'acting' ? raw : string(raw, key.endsWith('Ids') ? 20000 : key === 'notes' ? 4000 : 160);
      if (row[key] === value) continue;
      checkLock(row.id, key === 'acting' ? 'appointmentId' : key);
      fields.push(teacherFields[key]);
      row[key] = value;
    }
    if (fields.length || edit.added)
      changes.push(
        (before || 'New teacher') + ' → ' + teacherName(row, plan).ttbName + ' · ' + fields.join(', '),
      );
  }
  if (plan.teachers.length > 500) throw new Problem('Maximum of 500 teachers.');
  return changes;
}
