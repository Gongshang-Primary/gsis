export const exclusionLevels = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
export const exclusionFields = {
  teacherId: 'Teacher',
  ...Object.fromEntries(exclusionLevels.map((k) => [k, k])),
  notes: 'Notes',
};
export const emptyExclusion = {
  teacherId: '',
  ...Object.fromEntries(exclusionLevels.map((k) => [k, false])),
  notes: '',
};

export function teacherOptions(plan) {
  return (plan.teachers ?? [])
    .map((t) => ({ id: t.id, label: t.ttbName || t.name }))
    .filter((t) => t.id && t.label);
}
export function exclusionErrors(rows, plan) {
  const ids = new Set(teacherOptions(plan).map((t) => t.id));
  const seen = new Map(),
    errors = [];
  rows.forEach(({ id, teacherId, notes }, i) => {
    const issue = (key, message) => errors.push({ id, key, label: 'Row ' + (i + 1) + ' · ' + message });
    if (!ids.has(teacherId)) issue('teacherId', 'Choose a teacher from this Plan.');
    else if (seen.has(teacherId))
      issue('teacherId', 'Teacher already selected in row ' + seen.get(teacherId) + '.');
    else seen.set(teacherId, i + 1);
    if (notes.length > 4000 || notes.includes('\0')) issue('notes', 'Enter up to 4000 characters for Notes.');
  });
  return errors;
}

// Status is derived and never accepted as a saved field.
export function exclusionStatus(row, plan) {
  if (!row.teacherId || !exclusionLevels.some((k) => row[k])) return '';
  const assignments = plan.ip?.assignments;
  if (!Array.isArray(assignments)) return 'Deployment info unavailable';
  // A shared TG is one assignment, even when more than one marked level matches.
  const matches = [];
  for (const a of assignments) {
    if (a.teacherId !== row.teacherId || !a.subjectId) continue;
    const levels = (a.levels ?? [a.level]).filter((level) => exclusionLevels.includes(level) && row[level]);
    if (levels.length) matches.push({ subjectId: a.subjectId, levels });
  }
  if (!matches.length) return '';
  const details = matches.map((a) => {
    const subject = plan.subjects?.find((s) => s.id === a.subjectId);
    return a.levels.join('/') + ' ' + (subject?.short || subject?.name || 'subject');
  });
  return (
    '⚠ ' +
    matches.length +
    ' assignment' +
    (matches.length === 1 ? '' : 's') +
    ' · ' +
    [...new Set(details)].join(', ')
  );
}
export function importExclusions(matrix, rows, plan, other) {
  const teachers = teacherOptions(plan);
  const next = structuredClone(rows),
    seen = new Set();
  for (const [name, ...values] of matrix) {
    const matches = teachers.filter((t) => t.label.trim().toLowerCase() === name.trim().toLowerCase());
    if (matches.length !== 1) throw Error('Unknown or ambiguous teacher: ' + name);
    const teacherId = matches[0].id;
    if (seen.has(teacherId)) throw Error('Repeated teacher: ' + name);
    seen.add(teacherId);
    const incoming = { teacherId, notes: values[6] };
    exclusionLevels.forEach((level, i) => {
      const mark = values[i].toLowerCase();
      if (!['x', '×', '✕', 'yes', 'no', ''].includes(mark))
        throw Error(name + ' · ' + level + ' · Enter X or leave blank.');
      incoming[level] = mark !== '' && mark !== 'no';
    });
    const existing = next.find((r) => r.teacherId === teacherId);
    if (existing) {
      for (const key of Object.keys(incoming))
        if (incoming[key] !== existing[key] && other(existing.id, key))
          throw Error(name + ' · This cell is in use.');
      Object.assign(existing, incoming);
    } else next.push({ id: crypto.randomUUID(), ...incoming });
  }
  if (next.length > 500) throw Error('Maximum of 500 rows.');
  const [error] = exclusionErrors(next, plan);
  if (error) throw Error(error.label);
  return next;
}

// Never move another planner's edits to a different teacher.
export function exclusionConflict(before, draft, current) {
  const fields = Object.keys(exclusionFields);
  if (!fields.some((k) => before[k] !== draft[k])) return false;
  return (
    current.teacherId !== before.teacherId ||
    (draft.teacherId !== before.teacherId && fields.some((k) => before[k] !== current[k]))
  );
}
