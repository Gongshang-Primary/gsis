import { Problem } from './classes.mjs';
import { modes } from '../public/type-policy.js';

export function typeRows(subjects, saved = []) {
  const previous = new Map(saved.map((row) => [row.id, row.mode]));
  return subjects.map(({ id }) => ({ id, mode: previous.get(id) ?? 'class' }));
}

export function mergeTypes(plan, edits, checkLock) {
  if (!Array.isArray(edits) || edits.length > plan.subjects.length)
    throw new Problem('Expected subject type edits.');
  const rows = typeRows(plan.subjects, plan.types);
  const seen = new Set(),
    changes = [];
  for (const edit of edits) {
    const index = rows.findIndex((row) => row.id === edit?.id);
    const row = rows[index];
    const mode = edit?.values?.mode;
    if (
      !row ||
      seen.has(row.id) ||
      edit.added ||
      typeof mode !== 'string' ||
      !Object.hasOwn(modes, mode) ||
      Object.keys(edit.values).length !== 1
    )
      throw new Problem('Choose one type per existing subject.');
    seen.add(row.id);
    checkLock(row.id, 'mode');
    if (row.mode === mode) continue;
    const subject = plan.subjects[index];
    changes.push(
      (subject.short || subject.name || 'Row ' + (index + 1)) + ' · ' + modes[row.mode] + ' → ' + modes[mode],
    );
    row.mode = mode;
  }
  return { rows, changes };
}
