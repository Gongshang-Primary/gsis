import { allowed, classRows, duplicateFT, ftSubject, palSubject, rowName } from '../public/ip-policy.js';
import { canDeploy, normal } from '../public/teacher-policy.js';
import { Problem, string, uuid } from './classes.mjs';
import { palTeachers, requirePalAdmin } from './pal.mjs';

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function validateRows(plan, input) {
  if (!Array.isArray(input)) throw new Problem('Expected IP rows.');
  const formed = byId(classRows(plan));
  const subjects = byId(plan.subjects);
  const staff = byId(plan.teachers.filter(canDeploy));
  const venues = byId(plan.venues);
  const seen = new Set(),
    names = new Set();
  const rows = input.map((raw) => {
    if (!raw || seen.has(raw.id)) throw new Problem('Invalid or repeated IP row.');
    const { id, level, classId, classIds, venueId } = raw;
    seen.add(id);
    const name = string(raw.name ?? '');
    if (typeof level !== 'string' || !/^P[1-6]$/.test(level)) throw new Problem('Choose P1 through P6.');
    if (!Array.isArray(classIds) || new Set(classIds).size !== classIds.length)
      throw new Problem('Choose distinct source classes.');
    if (classId === '') {
      if (!uuid(id) || !name) throw new Problem('Enter a teaching group name and valid ID.');
      if (classIds.some((key) => !uuid(key) || !formed.has(level + ':' + key)))
        throw new Problem('Choose formed classes from this teaching group’s level.');
    } else {
      const source = formed.get(id);
      if (!source || source.classId !== classId || source.level !== level || classIds.length)
        throw new Problem('The class and level must match Settings.');
    }
    if (venueId !== '' && !venues.has(venueId)) throw new Problem('Choose a venue from this Plan.');
    if (!raw.teachers || typeof raw.teachers !== 'object' || Array.isArray(raw.teachers))
      throw new Problem('Expected teachers by subject.');
    const row = { id, level, classId, classIds, name, venueId, teachers: {} };
    const label = normal(rowName(plan, row));
    if (names.has(label)) throw new Problem('Choose distinct class and teaching group names.');
    names.add(label);
    for (const [key, ids] of Object.entries(raw.teachers)) {
      const subject = subjects.get(key);
      if (!subject || !Array.isArray(ids)) throw new Problem('Choose a saved subject and teacher list.');
      if (!ids.length) continue;
      if (!allowed(plan, row, subject)) throw new Problem('Subject not available for this row.');
      if (new Set(ids).size !== ids.length || ids.some((teacher) => !staff.has(teacher)))
        throw new Problem('Choose distinct teachers with Deploy status from this Plan.');
      row.teachers[key] = ids;
    }
    return row;
  });
  if ([...formed.keys()].some((id) => !seen.has(id))) throw new Problem('Include every formed class.');
  if (duplicateFT(rows, plan.subjects).size)
    throw new Problem('A form teacher may serve only one class. Review the highlighted assignments.');
  return rows;
}

// Only manual selections live in rows. Rebuild derived PAL and room occupancy
// together, so a change cannot leave stale information in Exclusions or Layout.
function project(plan, rows) {
  const venues = {},
    assignments = [];
  const subjects = byId(plan.subjects);
  const formSubjects = plan.subjects.filter(ftSubject);
  const pal = plan.subjects.filter(palSubject);
  for (const row of rows) {
    const { id, level, classId, venueId } = row;
    if (venueId) {
      const room = (venues[venueId] ??= { form: '', groups: [], level: Number(level[1]) });
      if (classId) {
        if (!room.form) room.level = Number(level[1]);
        room.form = [room.form, rowName(plan, row)].filter(Boolean).join(', ');
      } else room.groups.push(rowName(plan, row));
    }
    const effective = { ...row.teachers };
    if (classId && plan.palFormTeachers) {
      const form = formSubjects.flatMap((s) => row.teachers[s.id] ?? []);
      for (const subject of pal)
        if (allowed(plan, row, subject))
          effective[subject.id] = palTeachers(plan, level, form, effective[subject.id]);
    }
    for (const [subjectId, ids] of Object.entries(effective)) {
      for (const teacherId of ids)
        assignments.push({
          rowId: id,
          level,
          classId,
          subjectId,
          teacherId,
          formTeacher: ftSubject(subjects.get(subjectId)),
        });
    }
  }
  return { rows, assignments, venues };
}

export function saveIP(plan, input, user, checkLock, prior = plan) {
  const rows = validateRows(plan, input);
  const previous = byId(plan.ip?.rows ?? classRows(plan));
  const next = byId(rows);
  const staff = byId(plan.teachers);
  const subjects = byId(plan.subjects);
  const venues = byId(prior.venues);
  const changes = [];
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const before = previous.get(id),
      after = next.get(id);
    if (!after) for (const subject of plan.subjects) checkLock(id, subject.id);
    const label = after ? rowName(plan, after) : rowName(prior, before);
    const groupChanged = before?.level !== after?.level || !same(before?.classIds, after?.classIds);
    if (!before || !after || groupChanged || before.name !== after.name) {
      checkLock(id, 'name');
      const describe = (r, source) =>
        r
          ? [
              rowName(source, r),
              r.level,
              ...r.classIds.map((key) => rowName(source, { classId: key, level: r.level })),
            ].join(' ')
          : 'None';
      changes.push(describe(before, prior) + ' → ' + describe(after, plan));
    }
    if (before?.venueId !== after?.venueId) {
      checkLock(id, 'venueId');
      const unit = (r) => venues.get(r?.venueId)?.unit ?? 'None';
      if (before?.venueId || after?.venueId)
        changes.push(label + ' · Venue ' + unit(before) + ' → ' + unit(after));
    }
    const old = before?.teachers ?? {},
      current = after?.teachers ?? {};
    for (const key of new Set([...Object.keys(old), ...Object.keys(current)])) {
      const subject = subjects.get(key);
      const changed = !same(old[key], current[key]);
      if ((changed || groupChanged) && palSubject(subject)) requirePalAdmin(user);
      if (!changed && !groupChanged) continue;
      checkLock(id, key);
      const names = (ids) => ids?.map((t) => staff.get(t).ttbName).join(', ') || 'None';
      if (changed)
        changes.push(
          label +
            ' · ' +
            (subject.short || subject.name) +
            ' · ' +
            names(old[key]) +
            ' → ' +
            names(current[key]),
        );
    }
  }
  plan.ip = project(plan, rows);
  return changes;
}

// Reconcile the same revision as the Settings write. Settings may not silently
// discard a staffed subject or turn an existing assignment into a PAL/FT one.
export function reconcileIP(plan, user, checkLock, prior) {
  const priorSubjects = byId(prior.subjects);
  const defaults = classRows(plan);
  const formed = byId(defaults);
  const subjects = byId(plan.subjects);
  const staff = byId(plan.teachers.filter(canDeploy));
  const venues = byId(plan.venues);
  const saved = byId(plan.ip.rows);
  const retained = plan.ip.rows.filter((row) => !row.classId || formed.has(row.id));
  for (const { rowId, subjectId, teacherId } of plan.ip.assignments) {
    const row = saved.get(rowId);
    if (row.classId && !formed.has(rowId)) continue;
    const subject = subjects.get(subjectId);
    const previous = priorSubjects.get(subjectId);
    if (
      !subject ||
      !allowed(plan, row, subject) ||
      ftSubject(previous) !== ftSubject(subject) ||
      palSubject(previous) !== palSubject(subject)
    )
      throw new Problem(
        'Remove IP assignments for ' +
          (previous.short || previous.name) +
          ' in ' +
          rowName(plan, row) +
          ' before changing these settings.',
        409,
      );
    if (!staff.has(teacherId))
      throw new Problem('Remove IP assignments before changing the teacher’s Deploy status.', 409);
  }
  const rows = [...retained, ...defaults.filter((row) => !saved.has(row.id))].map((row) => ({
    ...row,
    venueId: venues.has(row.venueId) ? row.venueId : '',
    classIds: row.classIds.filter((id) => formed.has(row.level + ':' + id)),
  }));
  return saveIP(plan, rows, user, checkLock, prior);
}
