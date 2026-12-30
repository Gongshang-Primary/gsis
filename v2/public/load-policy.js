// Blank, zero and not offered have distinct meanings. Invalid drafts stay in the editor.
export function normalLoad(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim().toLowerCase();
  if (text === '' || text === 'n/a') return text;
  if (!/^(?:\d+(?:\.0*)?|\d*\.50*)$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n * 2) ? String(n) : null;
}
export const loadLabels = (subjects) =>
  Object.fromEntries(subjects.map(({ id, short, name }, i) => [id, short || name || 'Subject ' + (i + 1)]));
export const loadColour = (value) => (normalLoad(value) === 'n/a' ? 'Grey' : 'No colour');
export function loadErrors(rows, labels) {
  const issues = [];
  for (const row of rows)
    for (const [key, label] of Object.entries(labels)) {
      if (normalLoad(row[key]) === null)
        issues.push({
          id: row.id,
          key,
          label: row.level + ' · ' + label + ' · Enter a whole number, half period, n/a or blank.',
        });
    }
  return issues;
}
