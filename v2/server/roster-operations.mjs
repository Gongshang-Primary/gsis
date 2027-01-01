import {checkBreaks} from './stapler-recess.mjs';
import {preferences} from './wa-settings.mjs';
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
  const starts=previous.recess?.activations?.length && preferences(sql).timing.periodStarts;
  for (const day of batch) {
    if (starts) checkBreaks(day,starts);
    days[day.date] = day;
  }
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

// The slot is the scheduler's idempotency key. Keep the original row in
// place. A monthly view gives administrators access without risking replay.
export function schedulerArchive(sql,user,body,now=Date.now()) {
  administrator(user);
  const {month,before}=body;
  if (month!==undefined && (typeof month!=='string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)))
    throw new Problem('Choose an archive month.');
  if (before!==undefined && (!month || !Number.isSafeInteger(before))) throw new Problem('Check the previous page.');
  const cutoff=now-30*86400000;
  const exists=[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_slots'")].length;
  if (!month) {
    const months=exists ? [...sql.exec(`SELECT strftime('%Y-%m',slot/1000,'unixepoch','+8 hours') AS month,
      count(*) AS total FROM roster_slots WHERE slot<? GROUP BY month ORDER BY month DESC`,cutoff)] : [];
    return {cutoff,months};
  }
  const start=Date.parse(month+'-01T00:00:00+08:00');
  const end=new Date(month+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1);
  const limit=Math.min(end.getTime()-8*3600000,cutoff);
  if (before!==undefined && (before<start || before>limit)) throw new Problem('Check the previous page.');
  const rows=exists ? [...sql.exec(`SELECT slot,target,outcome FROM roster_slots WHERE slot>=? AND slot<?
    ORDER BY slot DESC LIMIT 51`,start,before??limit)] : [];
  const more=rows.length>50;
  if (more) rows.pop();
  return {month,rows,next:more?rows.at(-1).slot:null};
}
