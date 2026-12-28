export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const uuid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const fields = ['name', 'short', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
export function string(value, limit = 200) {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
    throw new Problem('Enter text up to ' + limit + ' characters.');
  }
  return value.trim();
}

function parseRows(rows) {
  if (!Array.isArray(rows) || rows.length > 500) throw new Problem('Invalid class list.');
  const seen = new Set();
  return rows.map((row) => {
    if (!uuid(row?.id) || seen.has(row.id)) throw new Problem('Invalid or repeated class ID.');
    seen.add(row.id);
    if (
      !Array.isArray(row.levels) ||
      row.levels.length !== 6 ||
      !row.levels.every((v) => [null, '', 'HA', 'MA', 'LA'].includes(v))
    ) {
      throw new Problem('Each class needs six valid levels.');
    }
    return { id: row.id, name: string(row.name), short: string(row.short), levels: [...row.levels] };
  });
}

function unique(rows, property, label) {
  const seen = new Set();
  for (const row of rows) {
    const key = row[property].toLowerCase();
    if (key && seen.has(key)) throw new Problem('Duplicate class ' + label + '.');
    if (key) seen.add(key);
  }
}

const get = (row, field) => (field.startsWith('p') ? row.levels[Number(field[1]) - 1] : row[field]);
const put = (row, field, value) => {
  if (field.startsWith('p')) row.levels[Number(field[1]) - 1] = value;
  else row[field] = value;
};

// Compare each submitted field to the editor's base. A stale untouched field
// must never replace a later save. Concurrent new rows append in save order.
export function mergeClasses(current, body, checkLock) {
  const base = parseRows(body.base);
  const draft = parseRows(body.classes);
  const merged = structuredClone(current);
  const byId = new Map(merged.map((row) => [row.id, row]));
  const changes = [];
  if (draft.length < base.length || base.some((r, i) => draft[i].id !== r.id)) {
    throw new Problem('Class order must be preserved.');
  }
  draft.forEach((row, i) => {
    const before = base[i];
    let target = byId.get(row.id);
    if (!before) {
      if (target) throw new Problem('Class already exists. Refresh and try again.', 409);
      target = { id: row.id, name: '', short: '', levels: Array(6).fill(null) };
      merged.push(target);
      changes.push('Added row ' + merged.length);
    }
    if (!target) throw new Problem('Class no longer exists. Refresh and try again.', 409);
    for (const field of fields) {
      const value = get(row, field);
      if (before && value === get(before, field)) continue;
      checkLock(row.id, field);
      const previous = get(target, field);
      if (previous === value) continue;
      changes.push(
        'Row ' +
          (merged.indexOf(target) + 1) +
          ' ' +
          field +
          ' ' +
          JSON.stringify(previous) +
          ' → ' +
          JSON.stringify(value),
      );
      put(target, field, value);
    }
  });
  if (merged.length > 500) throw new Problem('Too many classes.');
  unique(merged, 'name', 'name');
  unique(merged, 'short', 'short name');
  return { rows: merged, changes };
}
