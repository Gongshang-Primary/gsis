import seed from './venue-seed.json' with { type: 'json' };
import { Problem, uuid, string } from './classes.mjs';
import { fieldConflict } from '../public/edit-conflict.js';
import { venueFields, venueValues, venueErrors, unitKey } from '../public/venue-fields.js';

// Seed snapshot from spreadsheet 1rea9YQxeEHqCORQz-lzaS8puIr6Dt24fsu6CkyyeHwc, Venues!A2:H144.
// Existing uninitialised Plans need the same row identifiers across reads and sessions.
export function defaultVenues() {
  return seed.map((values, i) => ({
    id: 'da7a0000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    ...venueValues(values),
  }));
}
export function initialise(plan) {
  plan.palFormTeachers ??= false;
  if (plan.venueSchema === 1) return;
  plan.venues = plan.venues?.length
    ? plan.venues.map((row, i) => {
        const value = typeof row === 'string' ? { name: row } : row;
        return {
          ...venueValues([]),
          ...value,
          unit: value.unit || value.id || value.name,
          id: uuid(value.id) ? value.id : 'da7a0001-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
        };
      })
    : defaultVenues();
  plan.venueSchema = 1;
}
function validate(rows) {
  if (rows.length > 500) throw new Problem('Too many venues.');
  const [issue] = venueErrors(rows);
  if (issue) throw new Problem(issue.label);
  return rows;
}
// Seed only the first inventory. An intentionally empty published list
// must not revive rooms from the original workbook.
export function publishedVenues(published) {
  if (!Array.isArray(published?.venues)) return defaultVenues();
  const plan={venues:structuredClone(published.venues)};
  if (plan.venues.length) initialise(plan);
  return plan.venues;
}
export function refreshVenues(current,published) {
  const existing = new Set(current.map((v) => unitKey(v.unit)));
  const ids = new Set(current.map((v) => v.id));
  return validate([
    ...current,
    ...publishedVenues(published).filter((v) => !existing.has(unitKey(v.unit)) && !ids.has(v.id)),
  ]);
}
export function mergeVenues(current, edits, checkLock, sameRevision=false) {
  if (!Array.isArray(edits) || edits.length > 500) throw new Problem('Invalid venue changes.');
  const rows = structuredClone(current);
  const byId = new Map(rows.map((r) => [r.id, r])),
    seen = new Set(),
    changes = [];
  for (const edit of edits) {
    if (
      !uuid(edit?.id) ||
      seen.has(edit.id) ||
      !edit.values ||
      typeof edit.values !== 'object' ||
      Array.isArray(edit.values)
    )
      throw new Problem('Invalid venue edit.');
    const { id, added, values } = edit;
    seen.add(id);
    let row = byId.get(id);
    if (added) {
      if (row) throw new Problem('Venue already exists.', 409);
      row = { id, ...venueValues([]) };
      rows.push(row);
    }
    if (!row) throw new Problem('Venue no longer exists.', 409);
    const previous = row.unit || 'New venue';
    for (const [field, raw] of Object.entries(values)) {
      if (!venueFields.includes(field)) throw new Problem('Unknown venue field.');
      const value = string(raw, field === 'notes' ? 2000 : 200);
      if (value === row[field]) continue;
      if (!added && (!sameRevision || edit.original!==undefined) &&
          fieldConflict(row,field,value,edit.original))
        throw new Problem('This room changed. Refresh and review the saved venue fields before saving.',409);
      checkLock(id, field);
      changes.push(previous + ' ' + field + ' ' + JSON.stringify(row[field]) + ' → ' + JSON.stringify(value));
      row[field] = value;
    }
  }
  return { rows: validate(rows), changes };
}
// Adding a room creates a physical identity. Restoring an existing one
// belongs to the reviewed draft or the published directory refresh.
export function checkNewVenues(sql,edits,prior,plans) {
  if (!Array.isArray(edits) || !edits.some(edit=>edit?.added)) return;
  const ids=new Set(edits.filter(edit=>edit?.added).map(edit=>edit.id));
  const reject=()=>{throw new Problem('Use a new ID for a new venue. Edit an existing room on its own row.',409);};
  if (prior.some(row=>ids.has(row.id)) ||
      plans.some(plan=>plan.venues.some(row=>ids.has(row.id)))) reject();
  const keys=JSON.stringify([...ids]);
  // Match every proposed ID in one pass, including a retired room no
  // longer listed in a draft. Historic publications may omit venues.
  const [published]=sql.exec(`SELECT 1 FROM publications p,json_each(p.data,'$.venues') v
    WHERE v.type='object' AND json_extract(v.value,'$.id') IN (SELECT value FROM json_each(?)) LIMIT 1`,keys);
  if (published) reject();
  const [suite]=sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_documents'");
  if (!suite) return;
  const [legacy]=sql.exec(`SELECT 1 FROM suite_documents d,json_each(d.data,'$.rooms') r
    WHERE d.module='venues' AND json_extract(r.value,'$.id') IN (SELECT value FROM json_each(?)) LIMIT 1`,keys);
  if (legacy) reject();
}
