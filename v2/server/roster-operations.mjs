import { buildBaselines } from '../public/roster-import.js';
import { quotaInputs } from '../public/roster-quota.js';
import { Problem } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { draftWindow, nextDraftAlarm } from './suite-roster-scheduler.mjs';

function administrator(user) {
  if (user.role !== 'admin') throw new Problem('Administrator access required.', 403);
}

// Draft revisions restart in each plan. Bind both review and save to the
// append-only publication, including a reissue of a previous plan.
export function rosterPublication(sql) {
  const [publication] = sql.exec('SELECT rowid AS edition, data FROM publications ORDER BY rowid DESC LIMIT 1');
  if (!publication) return {};
  return { plan: JSON.parse(publication.data), revision: 'edition:' + publication.edition };
}

export function importBaseline(sql, previous, user, command) {
  administrator(user);
  if (Object.keys(command).length !== 2 || !Object.hasOwn(command,'deployRevision'))
    throw new Problem('Review the published plan first.');
  const { plan, revision } = rosterPublication(sql);
  if (!plan || revision !== command.deployRevision)
    throw new Problem('Deploy changed. Reload the timetable and check the staff links.',409);
  const batch = buildBaselines(command.importBaseline, quotaInputs(plan).staff, previous);
  const days = {...previous.days};
  for (const day of batch) days[day.date] = day;
  return {...previous, days};
}

// Only aggregate counts and scheduling evidence leave this endpoint.
// Never return a report, log text, staff identifier or a contact detail.
export function rosterHealth(sql,user,revision,now=Date.now()) {
  administrator(user);
  const tables = new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('roster_slots','suite_roster_data','roster_report_receipts','roster_absence_rows','roster_public_timetables')")].map(r=>r.name));
  const next = nextDraftAlarm(sql,now);
  const [size] = tables.has('suite_roster_data')
    ? sql.exec('SELECT coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes, count(distinct part) AS records FROM suite_roster_data')
    : [{bytes:0,records:0}];
  if (tables.has('roster_absence_rows')) {
    const [reports]=sql.exec('SELECT count(*) AS n, coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes FROM roster_absence_rows');
    size.records+=reports.n;
    size.bytes+=reports.bytes;
  }
  if (tables.has('roster_public_timetables')) {
    const [snapshots]=sql.exec('SELECT count(distinct publication) AS n, coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes FROM roster_public_timetables');
    size.records+=snapshots.n;
    size.bytes+=snapshots.bytes;
  }
  const receipts = tables.has('roster_report_receipts')
    ? [...sql.exec('SELECT count(*) AS n FROM roster_report_receipts')][0].n : 0;
  const slots = tables.has('roster_slots')
    ? [...sql.exec('SELECT slot,target,outcome FROM roster_slots ORDER BY slot DESC LIMIT 40')] : [];
  // Receipts describe the original run. Read today's timetable index separately
  // so a later upload cannot rewrite an earlier missing result.
  const dates = tables.has('suite_roster_data') ? [...reportIndex(sql).schoolDates].sort() : [];
  const target = Number.isFinite(next) ? draftWindow(next)?.date : null;
  const checkedDates = new Set(slots.filter(row => row.outcome === 'no timetable').map(row => row.target));
  if (target) checkedDates.add(target);
  const timetable = Object.fromEntries([...checkedDates].map(date => [date,{
    configured: dates.includes(date),
    nextSaved: dates.find(day => day > date) || null,
  }]));
  return {revision, checked:now, next:Number.isFinite(next) ? next : null, target, timetable, ...size, receipts, slots};
}
