import { buildBaseline, checkImportDate } from '../public/roster-import.js';
import { quotaInputs } from '../public/roster-quota.js';
import { schedule } from '../public/suite-roster-policy.js';
import { Problem } from './classes.mjs';
import { nextDraftAlarm } from './suite-roster-scheduler.mjs';

function administrator(user) {
  if (user.role !== 'admin') throw new Problem('Administrator access required.', 403);
}

export function importBaseline(sql, previous, user, command) {
  administrator(user);
  if (Object.keys(command).length !== 2 || !Object.hasOwn(command,'deployRevision'))
    throw new Problem('Review the published plan first.');
  const {date} = command.importBaseline || {};
  checkImportDate(previous,date);
  const [publication] = sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
  const plan = publication && JSON.parse(publication.data);
  if (!plan || (plan.revision ?? null) !== command.deployRevision)
    throw new Problem('Deploy changed. Reload the timetable and check the staff links.',409);
  const day = buildBaseline(command.importBaseline, quotaInputs(plan).staff, previous.policy);
  if (previous.recess) day.recess = previous.recess;
  schedule(day);
  return {...previous, days:{...previous.days,[date]:day}};
}

// Only aggregate counts and scheduling evidence leave this endpoint.
// Never return a report, log text, staff identifier or a contact detail.
export function rosterHealth(sql,user,revision,now=Date.now()) {
  administrator(user);
  const tables = new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('roster_slots','suite_roster_data','roster_report_receipts')")].map(r=>r.name));
  const next = nextDraftAlarm(sql,now);
  const [size] = tables.has('suite_roster_data')
    ? sql.exec('SELECT coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes, count(distinct part) AS records FROM suite_roster_data')
    : [{bytes:0,records:0}];
  const receipts = tables.has('roster_report_receipts')
    ? [...sql.exec('SELECT count(*) AS n FROM roster_report_receipts')][0].n : 0;
  const slots = tables.has('roster_slots')
    ? [...sql.exec('SELECT slot,target,outcome FROM roster_slots ORDER BY slot DESC LIMIT 40')] : [];
  return {revision, checked:now, next:Number.isFinite(next) ? next : null, ...size, receipts, slots};
}
