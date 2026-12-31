import { normalLoad } from '../public/load-policy.js';
import {
  tgLoad,
  allowed,
  classRows,
  duplicateFT,
  ftSubject,
  palSubject,
  canOverridePal,
  overridesPal,
  setPalOverride,
  rowName,
} from '../public/ip-policy.js';
import { canDeploy, normal } from '../public/teacher-policy.js';
import { Problem, string, uuid } from './classes.mjs';
import { palTeachers, requirePalAdmin } from './pal.mjs';

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const scopeKeys = ['levels', 'allClasses', 'classKeys', 'subjectId', 'weeklyPeriods', 'referenceLevel'];

function teachingScope(raw, formed, previous) {
  const { levels, allClasses, classKeys, subjectId } = raw;
  if (
    !Array.isArray(levels) ||
    levels[0] !== raw.level ||
    new Set(levels).size !== levels.length ||
    levels.some((level) => typeof level !== 'string' || !/^P[1-6]$/.test(level))
  )
    throw new Problem('Choose distinct levels from P1 to P6.');
  if (
    raw.classId ||
    raw.classIds.length ||
    typeof allClasses !== 'boolean' ||
    !Array.isArray(classKeys) ||
    new Set(classKeys).size !== classKeys.length
  )
    throw new Problem('Choose all classes or distinct individual classes for this TG.');
  const selected = new Set(classKeys.map((key) => formed.get(key)?.level));
  if (
    allClasses
      ? classKeys.length
      : selected.size !== levels.length || levels.some((level) => !selected.has(level))
  )
    throw new Problem('Check the selected classes. Each TG level needs its own formed classes.');
  const weeklyPeriods = normalLoad(raw.weeklyPeriods);
  if (typeof raw.weeklyPeriods !== 'string' || weeklyPeriods === null || weeklyPeriods === 'n/a')
    throw new Problem('Enter whole or half weekly periods, or leave blank to inherit.');
  if (!subjectId && weeklyPeriods) throw new Problem('Choose a TG subject before setting weekly periods.');
  const referenceLevel = raw.referenceLevel;
  if (referenceLevel !== undefined && (!subjectId || !levels.includes(referenceLevel)))
    throw new Problem('Choose a selected level as the TG reference.');
  // Keep a previously saved manual override until its owner applies the TG editor.
  if (
    weeklyPeriods &&
    (!previous ||
      previous.weeklyPeriods !== weeklyPeriods ||
      referenceLevel ||
      !same(previous.levels, levels) ||
      previous.subjectId !== subjectId)
  )
    throw new Problem('Use Subject Load instead of manually setting TG periods.');
  return {
    levels,
    allClasses,
    classKeys,
    subjectId,
    weeklyPeriods,
    ...(referenceLevel ? { referenceLevel } : {}),
  };
}

function checkLoad(plan, row, subjectId) {
  if (row.weeklyPeriods === '' && tgLoad(plan, row.levels, subjectId, row.referenceLevel) === null)
    throw new Problem(row.name + ' has different subject loads. Choose its reference level in IP first.');
}

function validateRows(plan, input) {
  if (!Array.isArray(input)) throw new Problem('Expected IP rows.');
  const formed = byId(classRows(plan));
  const subjects = byId(plan.subjects);
  const staff = byId(plan.teachers.filter(canDeploy));
  const venues = byId(plan.venues);
  const existing = byId(plan.ip?.rows ?? []);
  const seen = new Set(),
    names = new Set();
  const rows = input.map((raw) => {
    if (!raw || seen.has(raw.id)) throw new Problem('Invalid or repeated IP row.');
    const { id, level, classId, classIds, venueId } = raw;
    seen.add(id);
    const name = string(raw.name ?? '');
    if (classId && name && name !== existing.get(id)?.name)
      throw new Problem('Change class names in Settings › Program › Classes.');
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
    const row = { id, level, classId, classIds, name: classId ? '' : name, venueId, teachers: {} };
    const previous = existing.get(id);
    if (scopeKeys.some((key) => Object.hasOwn(raw, key))) {
      Object.assign(row, teachingScope(raw, formed, previous));
      if (row.subjectId !== '') {
        const subject = subjects.get(row.subjectId);
        if (!subject || !allowed(plan, row, subject))
          throw new Problem('Choose a TG subject offered at every selected level.');
        checkLoad(plan, row, row.subjectId);
      }
    } else if (previous?.levels) throw new Problem('Reload IP to preserve the saved TG settings.', 409);
    if (raw.palOverrides !== undefined) {
      const keys = raw.palOverrides;
      if (!Array.isArray(keys) || new Set(keys).size !== keys.length)
        throw new Problem('Choose distinct PAL cells to override.');
      for (const key of keys) {
        const subject = subjects.get(key);
        if (!subject || !canOverridePal(row, subject) || !allowed(plan, row, subject))
          throw new Problem('Only P1 and P2 PAL cells can override automatic form teachers.');
        setPalOverride(row, key, true);
      }
    }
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
      if (row.levels && !row.subjectId) checkLoad(plan, row, key);
      row.teachers[key] = ids;
    }
    if (
      row.levels &&
      !row.subjectId &&
      (!previous || previous.subjectId) &&
      Object.keys(row.teachers).length < 2 &&
      plan.subjects.some((s) => allowed(plan, row, s))
    )
      throw new Problem('Choose a subject for this teaching group.');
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
        if (allowed(plan, row, subject) && !overridesPal(row, subject.id))
          effective[subject.id] = palTeachers(plan, level, form, effective[subject.id]);
    }
    for (const [subjectId, ids] of Object.entries(effective)) {
      for (const teacherId of ids)
        assignments.push({
          rowId: id,
          level,
          classId,
          ...(!classId && {
            levels: row.levels ?? [level],
            weeklyPeriods:
              row.weeklyPeriods || tgLoad(plan, row.levels ?? [level], subjectId, row.referenceLevel),
          }),
          subjectId,
          teacherId,
          formTeacher: ftSubject(subjects.get(subjectId)),
        });
    }
  }
  return { rows, assignments, venues };
}

function describe(row, source) {
  if (!row) return 'None';
  const labels = [rowName(source, row), ...(row.levels ?? [row.level])];
  if (row.allClasses) labels.push('All classes');
  else {
    const keys = row.classKeys ?? row.classIds.map((id) => row.level + ':' + id);
    for (const key of keys) {
      const [level, classId] = key.split(':');
      labels.push(rowName(source, { level, classId }));
    }
  }
  if (row.levels) {
    const subject = source.subjects.find((s) => s.id === row.subjectId);
    labels.push(
      subject?.short || subject?.name || 'No selected subject',
      row.weeklyPeriods || row.referenceLevel || 'Inherited load',
    );
  }
  return labels.join(' ');
}

export function saveIP(plan, input, user, checkLock, prior = plan, palEditor = false) {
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
    const groupChanged = ['level', 'classIds', ...scopeKeys].some(
      (key) => !same(before?.[key], after?.[key]),
    );
    if (
      groupChanged &&
      before &&
      after &&
      Object.keys(before.teachers).length &&
      !Object.keys(after.teachers).length
    )
      throw new Problem('Remove and save existing teachers before changing the TG settings.', 409);
    if (!before || !after || groupChanged || before.name !== after.name) {
      checkLock(id, 'name');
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
    const affected = new Set([...Object.keys(old), ...Object.keys(current),
      ...(before?.palOverrides ?? []), ...(after?.palOverrides ?? [])]);
    if (groupChanged) for (const key of [before?.subjectId, after?.subjectId]) if (key) affected.add(key);
    for (const key of affected) {
      const subject = subjects.get(key) || prior.subjects.find(s => s.id === key);
      const modeChanged = overridesPal(before, key) !== overridesPal(after, key);
      const changed = modeChanged || !same(old[key], current[key]);
      if ((changed || groupChanged) && palSubject(subject)) requirePalAdmin(user,!groupChanged && palEditor);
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
            names(current[key]) +
            (modeChanged ? (overridesPal(after, key) ? ' · Manual only' : ' · Use FT setting') : ''),
        );
    }
  }
  plan.ip = project(plan, rows);
  return changes;
}

// Reconcile the same revision as the Settings write. Settings may not silently
// discard a staffed subject or turn an existing assignment into a PAL/FT one.
export function reconcileIP(plan, user, checkLock, prior, clearUnavailable = false, palEditor = false) {
  const priorSubjects = byId(prior.subjects);
  const defaults = classRows(plan);
  const formed = byId(defaults);
  const subjects = byId(plan.subjects);
  const staff = byId(plan.teachers.filter(canDeploy));
  const venues = byId(plan.venues);
  const saved = byId(plan.ip.rows);
  const unavailable = (row, key) =>
    clearUnavailable &&
    (row.levels ?? [row.level]).some((level) => plan.loads.find((l) => l.level === level)?.[key] === 'n/a');
  const retained = structuredClone(
    plan.ip.rows.filter(
      (row) => (!row.classId || formed.has(row.id)) && !(row.subjectId && unavailable(row, row.subjectId)),
    ),
  );
  const target = byId(retained);
  for (const row of retained) {
    for (const key of row.palOverrides ?? []) {
      const subject = subjects.get(key);
      if (unavailable(row, key)) setPalOverride(row, key, false);
      else if (!subject || !canOverridePal(row, subject) || !allowed(plan, row, subject))
        throw new Problem('Reset the PAL override in ' + rowName(plan, row) + ' first.', 409);
    }
    if (row.classKeys?.some((key) => !formed.has(key)))
      throw new Problem(
        'Change the selected classes for ' + row.name + ' in IP before unforming a linked class.',
        409,
      );
    if (row.subjectId && (!subjects.has(row.subjectId) || !allowed(plan, row, subjects.get(row.subjectId))))
      throw new Problem(
        'Update the TG subject for ' + row.name + ' in IP before changing these settings.',
        409,
      );
  }
  for (const { rowId, subjectId, teacherId } of plan.ip.assignments) {
    const row = saved.get(rowId);
    if (!target.has(rowId)) continue;
    if (unavailable(row, subjectId)) {
      delete target.get(rowId).teachers[subjectId];
      continue;
    }
    const subject = subjects.get(subjectId);
    const previous = priorSubjects.get(subjectId);
    if (!plan.palFormTeachers && row.classId && subject && palSubject(subject)) {
      const ids = (target.get(rowId).teachers[subjectId] ??= []);
      if (!ids.includes(teacherId)) ids.push(teacherId);
    }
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
  return saveIP(plan, rows, user, checkLock, prior, palEditor);
}
