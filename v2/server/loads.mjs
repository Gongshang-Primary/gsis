import { Problem } from './classes.mjs';
import { normalLoad, loadLabels } from '../public/load-policy.js';

// Build columns by stable subject ID. Changing a label must never move a load.
export function loadRows(subjects, saved = []) {
  return Array.from({ length: 6 }, (_, i) => {
    const level = 'P' + (i + 1);
    const id = 'da7a0003-0000-4000-8000-' + String(i + 1).padStart(12, '0');
    const prior = saved.find((row) => row.id === id);
    const row = { id, level };
    for (const subject of subjects) row[subject.id] = prior?.[subject.id] ?? '';
    return row;
  });
}
export function mergeLoads(plan, edits, checkLock) {
  if (!Array.isArray(edits) || edits.length > 6) throw new Problem('Expected changes to P1 through P6.');
  const rows = loadRows(plan.subjects, plan.loads);
  const labels = loadLabels(plan.subjects);
  const seen = new Set(),
    changes = [];
  for (const edit of edits) {
    const row = rows.find((r) => r.id === edit?.id);
    if (
      !row ||
      seen.has(row.id) ||
      edit.added ||
      !edit.values ||
      typeof edit.values !== 'object' ||
      Array.isArray(edit.values)
    )
      throw new Problem('Invalid subject load row.');
    seen.add(row.id);
    for (const [key, raw] of Object.entries(edit.values)) {
      if (!Object.hasOwn(labels, key)) throw new Problem('Unknown subject. Reload Subject Load.', 409);
      const value = normalLoad(raw);
      const label = row.level + ' · ' + labels[key];
      if (value === null) throw new Problem(label + ' · Enter a whole number, half period, n/a or blank.');
      checkLock(row.id, key);
      if (row[key] === value) continue;
      changes.push(label + ' ' + JSON.stringify(row[key]) + ' → ' + JSON.stringify(value));
      row[key] = value;
    }
  }
  return { rows, changes };
}
