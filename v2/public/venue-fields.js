export const venueLabels = {
  unit: 'Unit number',
  name: 'Venue name',
  short: 'Short name',
  block: 'Block',
  level: 'Level',
  capacity: 'Capacity',
  basis: 'Capacity basis',
  notes: 'Notes',
};
export const venueFields = Object.keys(venueLabels);
export const unitKey = (value) => value.toUpperCase().replace(/\s+/g, '');
export const venueValues = (values) =>
  Object.fromEntries(venueFields.map((key, i) => [key, values[i] ?? '']));

// A concurrent edit to another field is safe. Editing the same field
// requires a review unless both planners arrived at the same value.
export function venueConflict(row,field,value,original) {
  return value!==row[field] && (!original || !Object.hasOwn(original,field) ||
    original[field]!==row[field]);
}

export function venueErrors(rows) {
  const issues = [],
    units = new Map();
  rows.forEach((row, index) => {
    const flag = (key, reason) =>
      issues.push({ id: row.id, key, label: 'Row ' + (index + 1) + ' · ' + reason });
    for (const key of venueFields) {
      const limit = key === 'notes' ? 2000 : 200;
      if (typeof row[key] !== 'string' || row[key].includes('\0') || row[key].length > limit)
        flag(key, venueLabels[key] + ' must be text up to ' + limit + ' characters');
    }
    const unit = unitKey(row.unit);
    if (!unit) flag('unit', 'Enter a unit number');
    else {
      if (!units.has(unit)) units.set(unit, []);
      units.get(unit).push(flag);
    }
    if (!row.name.trim()) flag('name', 'Enter a venue name');
    if (row.capacity.trim() && !/^\d+$/.test(row.capacity.trim()))
      flag('capacity', 'Enter a whole number or leave blank');
  });
  for (const group of units.values())
    if (group.length > 1) for (const flag of group) flag('unit', 'Duplicate unit number');
  return issues;
}
