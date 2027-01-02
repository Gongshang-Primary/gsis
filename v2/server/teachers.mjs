import { fieldConflict } from '../public/edit-conflict.js';
import { safetyField } from '../public/safety-policy.js';
import { saveIP } from './ip.mjs';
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
function clearAssignments(plan, leaving, checkLock, user) {
  const changes = [];
  for (const [kind, grid] of Object.entries(plan.placements ?? {})) {
    for (const [group, roles] of Object.entries(grid)) {
      for (const [role, teachers] of Object.entries(roles)) {
        const remove = teachers.filter((t) => leaving.has(t));
        if (!remove.length) continue;
        checkLock(group, role);
        changes.push(
          [
            kind,
            plan[kind]?.find((g) => g.id === group)?.name,
            role,
            'Removed ' + remove.map((t) => leaving.get(t)).join(', '),
          ].join(' · '),
        );
        roles[role] = teachers.filter((t) => !leaving.has(t));
        if (!roles[role].length) delete roles[role];
      }
      if (!Object.keys(roles).length) delete grid[group];
    }
  }
  for (const slot of plan.safety ?? []) {
    for (const [day, t] of Object.entries(slot.teachers))
      if (leaving.has(t)) {
        checkLock(slot.id, 'safetyEdit');
        checkLock(slot.id, safetyField(day));
        delete slot.teachers[day];
        changes.push('Removed ' + leaving.get(t) + ' from ' + slot.name + ' on weekday ' + (+day + 1));
      }
  }
  if (plan.ip?.rows && plan.ip.assignments.some((a) => leaving.has(a.teacherId))) {
    const rows = structuredClone(plan.ip.rows);
    for (const row of rows)
      for (const [subject, teachers] of Object.entries(row.teachers)) {
        row.teachers[subject] = teachers.filter((t) => !leaving.has(t));
        if (!row.teachers[subject].length) delete row.teachers[subject];
      }
    changes.push(...saveIP(plan, rows, user, checkLock));
  }
  return changes;
}

export function mergeTeachers(plan, edits, checkLock, clearAssignmentsRevision, user, sameRevision = true) {
  const leaving = new Map();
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
    const before = row.ttbName,
      previousStatus = row.status;
    const fields = [];
    let assignmentChanged = false;
    for (const [key, raw] of Object.entries(edit.values)) {
      if (!Object.hasOwn(teacherFields, key)) throw new Problem('Unknown teacher field.');
      if (key === 'acting' && typeof raw !== 'boolean') throw new Problem('Invalid acting flag.');
      const value =
        key === 'acting'
          ? raw
          : string(
              raw,
              key.endsWith('Ids') || key === 'appointmentId' ? 20000 : key === 'notes' ? 4000 : 160,
            );
      if (row[key] === value) continue;
      if (edit.added !== true && (!sameRevision || edit.original !== undefined) &&
          fieldConflict(row, key, value, edit.original))
        throw new Problem('This teacher changed. Review the saved value before saving.', 409);
      checkLock(row.id, key.startsWith('acting') ? 'appointmentId' : key);
      fields.push(teacherFields[key] + ' ' + JSON.stringify(row[key] ?? '') + ' → ' + JSON.stringify(value));
      if (['appointmentId', 'actingIds', 'acting', 'employmentIds'].includes(key)) assignmentChanged = true;
      row[key] = value;
    }
    if (assignmentChanged && row.manualOffload === '' && !Object.hasOwn(edit.values, 'manualOffload')) {
      checkLock(row.id, 'manualOffload');
      row.manualOffload = 'auto';
      fields.push('Offload % returned to automatic');
    }
    if (!edit.added && previousStatus === 'Deploy' && row.status !== 'Deploy') leaving.set(row.id, before);
    if (fields.length || edit.added)
      changes.push(
        (before || 'New teacher') + ' → ' + teacherName(row, plan).ttbName + ' · ' + fields.join(', '),
      );
  }
  if (leaving.size && clearAssignmentsRevision !== undefined) {
    if (plan.revision !== clearAssignmentsRevision)
      throw new Problem('Plan changed. Check current assignments before confirming removal.', 409);
    changes.push(...clearAssignments(plan, leaving, checkLock, user));
  }
  if (plan.teachers.length > 500) throw new Problem('Maximum of 500 teachers.');
  return changes;
}
