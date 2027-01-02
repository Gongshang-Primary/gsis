import { reportedAway, timetableName } from '../public/roster-confirm.js';
import {reliefExclusions} from './roster-eligibility.mjs';
import {regularDefaults} from './roster-regular.mjs';
import {withReliefExclusions} from '../public/suite-roster-policy.js';
import { contacts } from './wa.mjs';
import { preferences } from './wa-settings.mjs';
import { defaultPeriodStarts } from './wa-roster.mjs';
import { datedReports } from './suite-roster-storage.mjs';
import { capReader } from './roster-caps.mjs';

export function absenceDirectory(sql, profiles, days, publishedTeachers = []) {
  // Only return timetable IDs an editor already sees. Other managers use
  // names and school addresses for the absence picker.
  const rosterIds = new Set(days.flatMap(day => day.staff.map(p => p.id)));
  const applied = days.filter(day => day.staplerDate === day.date);
  const matches = new Map();
  if (applied.length) {
    // Do not let an omitted email, or an inactive record that still owns
    // the plan ID, turn into a misleading name match in the scoped picker.
    const known = new Set([...sql.exec('SELECT staff FROM contact_profiles')].map(p => p.staff));
    for (const teacher of publishedTeachers) {
      known.add(teacher.id);
      known.add(teacher.staffId);
    }
    for (const p of profiles) {
      const name = timetableName(p.name);
      matches.set(name, matches.has(name) ? null : {});
    }
    const local = new Set();
    for (const day of applied) for (const p of day.staff) {
      const byDate = matches.get(timetableName(p.name));
      if (!byDate || known.has(p.id)) continue;
      byDate[day.date] = p.id;
      local.add(p.id);
    }
    // Earlier publications can own an ID after its Contacts record disappears.
    // Check only potential local matches, including editions before staffId.
    // Only matched IDs leave SQLite. No timetable reads on the report path.
    if (local.size) {
      for (const {rowId,staffId} of sql.exec(`
        WITH candidates(id) AS (SELECT value FROM json_each(?))
        SELECT DISTINCT json_extract(t.value,'$.id') AS rowId,
                        json_extract(t.value,'$.staffId') AS staffId
        FROM publications p CROSS JOIN json_each(p.data,'$.teachers') t
        WHERE json_extract(t.value,'$.id') IN (SELECT id FROM candidates)
           OR json_extract(t.value,'$.staffId') IN (SELECT id FROM candidates)`, JSON.stringify([...local]))) {
        local.delete(rowId);
        local.delete(staffId);
      }
      for (const byDate of matches.values()) for (const [date,id] of Object.entries(byDate || {}))
        if (!local.has(id)) delete byDate[date];
    }
  }
  return profiles
    .map((p) => ({ ...p, email: p.email?.trim().toLowerCase() }))
    .filter(({ email }) => /^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/.test(email))
    .map(({ id, name, email }) => ({ name, email, ...(rosterIds.has(id) ? { id } : {}),
      ...(applied.length ? { staplerByDate: matches.get(timetableName(name)) || {} } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Private to one synchronous request. A scoped state or scheduled run needs
// a date lookup, never the user's restricted view of other people's reports.
// A full save already owns the canonical calendar in the same transaction.
export function providerAvailability(sql, reports, profiles, proposed) {
  const projected = new WeakMap();
  const defaults=regularDefaults(sql,{profiles,proposed});
  let lookup, starts, excluded;
  function rowsFor(date) {
    if (!lookup && reports) {
      const dates = new Map();
      for (const row of reports) {
        if (!dates.has(row.date)) dates.set(row.date, []);
        dates.get(row.date).push(row);
      }
      lookup = date => dates.get(date) || [];
    }
    lookup ??= datedReports(sql);
    return lookup(date);
  }
  function absences(day,released,issuedStarts) {
    const rows = rowsFor(day.date);
    let result = day;
    if (rows.length && day.staff?.length) {
      if (!starts && rows.some(row=>!row.periods))
        starts = [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wa_preferences'")].length
          ? preferences(sql).timing.periodStarts : defaultPeriodStarts;
      const directory = absenceDirectory(sql, profiles ??= contacts(sql), [day]);
      const away = reportedAway(day, rows, directory, issuedStarts ?? starts, released);
      if (away.length) result = {...day, reportedAway:away};
    }
    return result;
  }
  function project(day,released,issuedStarts) {
    if (!released && projected.has(day)) return projected.get(day);
    let result=absences(day,released,issuedStarts);
    if (day.staff?.length) {
      excluded ??= reliefExclusions(sql);
      result=withReliefExclusions(result,{...excluded,defaults:defaults(day,excluded.blocked)});
    }
    if (!released) projected.set(day,result);
    return result;
  }
  // Peer views and scheduled drafts omit the original reporter's private
  // calendar. Keep this lookup inside the transaction and off the day object.
  // STAPLER checks existing teaching commitments independently of
  // who may take a new relief duty. Frozen days need no candidate list.
  project.absences = absences;
  const peers=new WeakMap();
  let caps;
  project.peer=day=>{
    if (!peers.has(day)) {
      caps ??= capReader(sql,true);
      peers.set(day,caps(project(day)).day);
    }
    return peers.get(day);
  };
  project.profiles = () => profiles ??= contacts(sql);
  project.reportFor = (date, id) => rowsFor(date).find(row => row.id === id);
  return project;
}
