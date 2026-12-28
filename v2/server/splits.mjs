import { Problem } from './classes.mjs';
import { splitFields, emptySplit, splitError, splitRows } from '../public/split-policy.js';

export function mergeSplits(plan, edits, checkLock) {
  if (!Array.isArray(edits) || edits.length > 6 * plan.subjects.length)
    throw new Problem('Check the fortnight rows.');
  const known = new Map(splitRows(plan).map((r) => [r.id, r]));
  const rows = { ...plan.splits },
    changes = [];
  for (const edit of edits) {
    const row = known.get(edit?.id);
    if (!row || edit.added || !edit.values || typeof edit.values !== 'object' || Array.isArray(edit.values))
      throw new Problem('Use each existing level and subject only once.');
    known.delete(row.id);
    const saved = { ...rows[row.id] };
    for (const [field, value] of Object.entries(edit.values)) {
      if (!Object.hasOwn(splitFields, field)) throw new Problem('Unknown split field.');
      const error = splitError(field, value);
      if (error) throw new Problem(row.label + ' · ' + error);
      checkLock(row.id, field);
      if (row[field] === value) continue;
      changes.push(
        row.label +
          ' · ' +
          splitFields[field] +
          ' ' +
          JSON.stringify(row[field]) +
          ' → ' +
          JSON.stringify(value),
      );
      if (value === emptySplit[field]) delete saved[field];
      else saved[field] = value;
    }
    if (Object.keys(saved).length) rows[row.id] = saved;
    else delete rows[row.id];
  }
  return { rows, changes };
}
