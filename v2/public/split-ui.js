import { splitFields, splitErrors, targetFor, mismatch } from './split-policy.js';

export function splitColumns(editor) {
  const columns = [
    { key: 'label', label: 'Level / Subject', pin: true, value: (r) => r.label },
    {
      key: 'enabled',
      label: 'Fortnight',
      pin: true,
      value: (r) => (r.enabled ? 'On' : 'Off'),
      render: (r) => editor(r, 'enabled'),
    },
  ];
  for (const weekly of [true, false]) {
    const group = weekly ? 'Count per week (no odd/even)' : 'Count per fortnight';
    const prefix = weekly ? 'w' : 'f';
    for (const suffix of ['t', 'd', 's']) {
      const key = prefix + suffix;
      columns.push({
        key,
        group,
        label: splitFields[key],
        heading: splitFields[key].split(' ')[1],
        value: (r) => r[key],
        excel: (r) => (r[key] === '' || !/^\d*\.?\d+$/.test(r[key]) ? r[key] : Number(r[key])),
        render: (r) => editor(r, key),
      });
    }
    columns.push({
      key: prefix + 'Total',
      group,
      label: (weekly ? 'Weekly' : 'Fortnight') + ' Total',
      heading: 'Total',
      value: (r) => targetFor(r, weekly),
      colour: (r) => (mismatch(r, weekly) ? 'Amber' : 'No colour'),
    });
  }
  columns.push({
    key: 'remarks',
    label: splitFields.remarks,
    value: (r) => r.remarks,
    render: (r) => editor(r, 'remarks'),
  });
  return columns;
}

export function paintSplit(tr, row) {
  const cells = tr.cells;
  cells[0].textContent = row.label;
  for (const weekly of [true, false]) {
    const total = cells[weekly ? 5 : 9];
    const warning = mismatch(row, weekly);
    total.textContent = targetFor(row, weekly) + (warning ? ' ⚠' : '');
    total.title = warning || 'From Subject Load';
    total.classList.toggle('split-warning', !!warning);
    total.dataset.color = warning ? 'Amber' : 'No colour';
  }
  tr.classList.toggle('weekly-repeat', !row.enabled);
}

export function importSplits(matrix, rows, columns, other) {
  const labels = new Map(rows.map((row) => [row.label, row]));
  if (labels.size !== rows.length) throw Error('Give each subject a unique short name before importing.');
  const next = new Map();
  for (const cells of matrix) {
    const row = labels.get(cells[0]);
    if (!row || next.has(row.id))
      throw Error('Use each existing Level / Subject once. Check ' + cells[0] + '.');
    const mode = cells[1].toLowerCase();
    if (!['', 'on', 'off'].includes(mode)) throw Error(row.label + ' · Enter On or Off.');
    const result = { ...row, enabled: mode === 'on' };
    for (const [i, col] of columns.entries()) {
      if (col.key !== 'enabled' && Object.hasOwn(splitFields, col.key)) result[col.key] = cells[i];
      if (Object.hasOwn(splitFields, col.key) && result[col.key] !== row[col.key] && other(row.id, col.key))
        throw Error(row.label + ' is being edited.');
    }
    for (const i of [5, 9]) {
      const value = cells[i];
      if (value !== '' && value !== columns[i].value(row) && value !== columns[i].value(result))
        throw Error(row.label + ' · Leave calculated totals blank or use Subject Load.');
    }
    const [issue] = splitErrors([result]);
    if (issue) throw Error(issue.label);
    next.set(row.id, result);
  }
  return rows.map((row) => next.get(row.id) ?? row);
}
