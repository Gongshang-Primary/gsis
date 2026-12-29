export const splitFields = {
  enabled: 'Fortnight',
  wt: 'Weekly Triple',
  wd: 'Weekly Double',
  ws: 'Weekly Single',
  ft: 'Fortnight Triple',
  fd: 'Fortnight Double',
  fs: 'Fortnight Single',
  remarks: 'Comments / Remarks',
};
export const emptySplit = { enabled: false, wt: '', wd: '', ws: '', ft: '', fd: '', fs: '', remarks: '' };

export function splitRows(plan) {
  return plan.loads.flatMap(({ level, ...loads }) =>
    plan.subjects.map((s, i) => {
      const id = level + ':' + s.id;
      const target = loads[s.id] ?? '';
      return {
        id,
        label: level + ' ' + (s.short || s.name || 'Subject ' + (i + 1)),
        target,
        ...emptySplit,
        ...plan.splits?.[id],
      };
    }),
  );
}
export function splitError(key, value) {
  if (key === 'enabled') return typeof value === 'boolean' ? '' : 'Choose On or Off.';
  if (key === 'remarks')
    return typeof value === 'string' && value.length <= 4000 && !value.includes('\0')
      ? ''
      : 'Use up to 4000 characters.';
  if (key.startsWith('f'))
    return typeof value === 'string' && (value === '' || (/^\d+$/.test(value) && Number(value) <= 200))
      ? ''
      : 'Enter a whole number from 0 to 200 or leave blank.';
  if (
    typeof value === 'string' &&
    (value === '' || (/^(?:\d+(?:\.0*)?|\d*\.50*)$/.test(value) && Number(value) <= 200))
  )
    return '';
  return 'Enter whole or half blocks from 0 to 200 or leave blank.';
}
export function splitErrors(rows) {
  const issues = [];
  for (const row of rows)
    for (const [key, name] of Object.entries(splitFields)) {
      const reason = splitError(key, row[key]);
      if (reason) issues.push({ id: row.id, key, label: row.label + ' · ' + name + ' · ' + reason });
    }
  return issues;
}
export function targetFor(row, weekly) {
  if (!weekly && !row.enabled) return 'Weekly repeat';
  if (weekly || row.target === '' || row.target === 'n/a') return row.target;
  return String(2 * Number(row.target));
}
export function mismatch(row, weekly) {
  const target = targetFor(row, weekly);
  const values = (weekly ? ['wt', 'wd', 'ws'] : ['ft', 'fd', 'fs']).map((k) => row[k]);
  if (!values.some((v) => v !== '') || target === '' || !Number.isFinite(Number(target))) return '';
  const sum = values.reduce((total, v, i) => total + (3 - i) * Number(v), 0);
  return Number.isFinite(sum) && sum !== Number(target)
    ? 'Split totals ' + sum + '. Subject Load target ' + target + '.'
    : '';
}
