const label = (item, i) => item.short || item.name || 'Row ' + (i + 1);
export const groupLabels = (plan) => Object.fromEntries(plan.groups.map((g, i) => [g.id, label(g, i)]));
export function membershipRows(plan) {
  return plan.appointments.map((item, i) => {
    const selected = new Set(plan.memberships?.[item.id]);
    const row = { id: item.id, label: label(item, i) };
    for (const group of plan.groups) row[group.id] = selected.has(group.id);
    return row;
  });
}

export function importMemberships(matrix, rows, fields, other) {
  const next = structuredClone(rows);
  const byLabel = new Map(next.map((row) => [row.label.toLowerCase(), row]));
  if (byLabel.size !== rows.length) throw Error('Give each appointment a distinct short name first.');
  for (const [short, ...values] of matrix) {
    const key = short.toLowerCase();
    const row = byLabel.get(key);
    if (!row) throw Error('Unknown or repeated appointment: ' + short);
    byLabel.delete(key);
    fields.forEach((field, i) => {
      const value = values[i].toLowerCase();
      if (!['yes', 'no', 'true', 'false', ''].includes(value))
        throw Error(short + ' · Use Yes, No or blank.');
      const checked = value === 'yes' || value === 'true';
      if (row[field] !== checked && other(row.id, field))
        throw Error(short + ' · This cell is being edited.');
      row[field] = checked;
    });
  }
  return next;
}
