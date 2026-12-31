import { specificFields, specificDefaults, specificError, specificRows } from '../public/specific-policy.js';
import { Problem } from './classes.mjs';
import { splitFields, emptySplit, splitError, splitRows } from '../public/split-policy.js';

export function mergeSplits(plan, edits, checkLock) {
  return mergeSettings(plan.splits, edits, checkLock, splitRows(plan), splitFields, emptySplit, splitError);
}
export function mergeSpecifics(plan, edits, checkLock) {
  const result = mergeSettings(
    plan.specifics,
    edits,
    checkLock,
    specificRows(plan),
    specificFields,
    row => specificDefaults(plan.subjects[row.order - 1]),
    specificError,
  );
  if (specificRows({ ...plan, specifics: result.rows }).some((row) => row.staffDevt && row.teaching !== false))
    throw new Problem('Staff Devt requires Teaching Subj to be No.');
  return result;
}
function mergeSettings(savedRows, edits, checkLock, source, fields, defaults, validate) {
  if (!Array.isArray(edits) || edits.length > source.length) throw new Problem('Check the subject rows.');
  const known = new Map(source.map((r) => [r.id, r]));
  const rows = { ...savedRows },
    changes = [];
  for (const edit of edits) {
    const row = known.get(edit?.id);
    if (!row || edit.added || !edit.values || typeof edit.values !== 'object' || Array.isArray(edit.values))
      throw new Problem('Use each existing subject row only once.');
    known.delete(row.id);
    const saved = { ...rows[row.id] };
    const initial = typeof defaults === 'function' ? defaults(row) : defaults;
    for (const [field, value] of Object.entries(edit.values)) {
      if (!Object.hasOwn(fields, field)) throw new Problem('Unknown setting.');
      const error = validate(field, value);
      if (error) throw new Problem(row.label + ' · ' + error);
      checkLock(row.id, field);
      if (row[field] === value) continue;
      changes.push(
        row.label + ' · ' + fields[field] + ' ' + JSON.stringify(row[field]) + ' → ' + JSON.stringify(value),
      );
      if (value === initial[field]) delete saved[field];
      else saved[field] = value;
    }
    if (Object.keys(saved).length) rows[row.id] = saved;
    else delete rows[row.id];
  }
  return { rows, changes };
}
