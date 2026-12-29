import { exclusionConflict, exclusionLevels, exclusionFields, emptyExclusion } from '../public/exclusions.js';
import { emptyFactor, offloadFields } from '../public/offloads.js';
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

export const groupFields = ['name', 'short', 'employment', 'notes'];

function parseRows(rows, kind) {
  if (!Array.isArray(rows) || rows.length > 500) throw new Problem('Invalid ' + kind + ' list.');
  const seen = new Set();
  return rows.map((row) => {
    if (!uuid(row?.id) || seen.has(row.id)) throw new Problem('Invalid or repeated ' + kind + ' ID.');
    seen.add(row.id);
    if (kind === 'factor')
      return {
        id: row.id,
        ...Object.fromEntries(
          Object.keys(offloadFields).map((key) => [key, string(row[key], key === 'notes' ? 4000 : 200)]),
        ),
      };
    if (kind === 'exclusion') {
      if (!uuid(row.teacherId) || exclusionLevels.some((level) => typeof row[level] !== 'boolean'))
        throw new Problem('Choose a teacher and valid exclusion levels.');
      return {
        id: row.id,
        teacherId: row.teacherId,
        notes: string(row.notes, 4000),
        ...Object.fromEntries(exclusionLevels.map((level) => [level, row[level]])),
      };
    }
    if (kind === 'team') {
      if (row.imp !== undefined && typeof row.imp !== 'boolean') throw new Problem('Choose PLT or IMP.');
      const name = string(row.name);
      if (row.imp && !name) throw new Problem('Enter a unique IMP name.');
      return { id: row.id, name, imp: row.imp ?? false };
    }
    if (kind === 'entry') return { id: row.id, name: string(row.name) };
    if (kind === 'group') {
      if (typeof row.employment !== 'boolean') throw new Problem('Choose Yes or No for employment tag.');
      return {
        id: row.id,
        name: string(row.name),
        short: string(row.short),
        employment: row.employment,
        notes: string(row.notes, 4000),
      };
    }
    if (kind === 'subject' || kind === 'appointment')
      return { id: row.id, name: string(row.name), short: string(row.short) };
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

function unique(rows, property, label, kind) {
  const seen = new Set();
  for (const row of rows) {
    const key = row[property].toLowerCase();
    if (key && seen.has(key)) throw new Problem('Duplicate ' + kind + ' ' + label + '.');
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
export function mergeOrderedRows(current, body, checkLock, action) {
  const kind =
    {
      offloads: 'factor',
      exclusions: 'exclusion',
      subjects: 'subject',
      appointments: 'appointment',
      groups: 'group',
      plts: 'team',
      classes: 'class',
    }[action] ?? 'entry';
  const title = kind[0].toUpperCase() + kind.slice(1);
  const keys = {
    exclusion: Object.keys(exclusionFields),
    factor: Object.keys(offloadFields),
    group: groupFields,
    entry: ['name'],
    team: ['name', 'imp'],
    class: fields,
  }[kind] ?? ['name', 'short'];
  const base = parseRows(body.base, kind);
  const draft = parseRows(body[action], kind);
  const merged = structuredClone(current);
  const byId = new Map(merged.map((row) => [row.id, row]));
  const changes = [];
  if (draft.length < base.length || base.some((r, i) => draft[i].id !== r.id)) {
    throw new Problem(title + ' order must be preserved.');
  }
  draft.forEach((row, i) => {
    const before = base[i];
    let target = byId.get(row.id);
    if (!before) {
      if (target) throw new Problem(title + ' already exists. Refresh and try again.', 409);
      target =
        kind === 'exclusion'
          ? { id: row.id, ...emptyExclusion }
          : kind === 'factor'
            ? { id: row.id, ...emptyFactor }
            : { id: row.id, name: '' };
      if (!['factor', 'exclusion', 'entry', 'team'].includes(kind)) target.short = '';
      if (kind === 'group') Object.assign(target, { employment: false, notes: '' });
      if (kind === 'class') target.levels = Array(6).fill(null);
      merged.push(target);
      changes.push('Added row ' + merged.length);
    }
    if (!target) throw new Problem(title + ' no longer exists. Refresh and try again.', 409);
    if (kind === 'exclusion' && before && exclusionConflict(before, row, target))
      throw new Problem('This exclusion changed. Review the teacher and levels before saving.', 409);
    for (const field of keys) {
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
  if (merged.length > 500) throw new Problem('Too many ' + action + '.');
  if (kind === 'factor' || kind === 'exclusion') return { rows: merged, changes };
  if (kind !== 'appointment') unique(merged, 'name', kind === 'subject' ? 'long name' : 'name', kind);
  if (kind !== 'entry' && kind !== 'team') unique(merged, 'short', 'short name', kind);
  return { rows: merged, changes };
}
