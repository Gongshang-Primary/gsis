import { storageSummary } from './roster-storage-summary.mjs';
import {checkBreaks} from './stapler-recess.mjs';
import {preferences} from './wa-settings.mjs';
import { buildBaselines } from '../public/roster-import.js';
import { quotaInputs } from '../public/roster-quota.js';
import { Problem } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { draftWindow, nextDraftAlarm } from './suite-roster-scheduler.mjs';
import { intakeOnly } from './roster-mode.mjs';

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
export function rosterHealth(sql,user,revision,now=Date.now(),env) {
  administrator(user);
  const tables = new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('roster_slots','suite_roster_data','roster_report_receipts','roster_absence_rows','roster_public_timetables')")].map(r=>r.name));
  const next = nextDraftAlarm(sql,now,env);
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
  return {revision, checked:now, next:Number.isFinite(next) ? next : null, target, timetable, ...size, receipts, slots,
    ...(intakeOnly(env) && {intakeOnly:true})};
}

// Preserve each idempotency key. Join the original receipt to the same
// actor and action or to the dated release. Never select the saved payload.
function receiptSource(sql,kind) {
  const exists=name=>[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",name)].length;
  switch (kind) {
    case 'checks':
      return exists('roster_slots') && 'SELECT slot,target,outcome FROM roster_slots';
    case 'reports':
      return exists('roster_report_receipts') && `SELECT h.at AS slot,h.revision,h.action AS outcome
        FROM suite_history h JOIN roster_report_receipts r ON r.revision=h.revision AND r.actor=h.actor
        WHERE h.module='roster' AND h.action IN ('Report absence','Edit report','Cancel report')
        GROUP BY h.revision HAVING count(*)=1`;
    case 'mail':
      return exists('roster_daily_mail') && exists('roster_daily_originals') &&
        `SELECT m.at AS slot,m.day AS target,m.status AS outcome,m.people
        FROM roster_daily_mail m JOIN roster_daily_originals o ON o.day=m.day AND o.publication=m.publication
        WHERE m.status IN ('accepted','blocked')`;
    default:
      throw new Problem('Choose a record type.');
  }
}

export function schedulerArchive(sql,user,body,now=Date.now()) {
  administrator(user);
  const {month,before,kind='checks'}=body;
  if (kind==='storage') {
    if (month!==undefined || before!==undefined) throw new Problem('Storage covers all dates.');
    return storageSummary(sql);
  }
  const source=receiptSource(sql,kind);
  if (month!==undefined && (typeof month!=='string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)))
    throw new Problem('Choose an archive month.');
  const cutoff=now-30*86400000;
  const invalid=()=>{throw new Problem('Check the previous page.');};
  if (!month) {
    if (before!==undefined) invalid();
    const months=source ? [...sql.exec(`SELECT strftime('%Y-%m',slot/1000,'unixepoch','+8 hours') AS month,
      count(*) AS total FROM (${source}) WHERE slot<? GROUP BY month ORDER BY month DESC`,cutoff)] : [];
    return {kind,cutoff,months};
  }
  const start=Date.parse(month+'-01T00:00:00+08:00');
  const end=new Date(month+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1);
  const limit=Math.min(end.getTime()-8*3600000,cutoff);
  // Scheduling slots are unique. Reports and daily mail can share a
  // timestamp, so page on their immutable revision or day as well.
  const tie=kind==='reports'?'revision':kind==='mail'?'target':null;
  const args=[start,limit];
  if (before!==undefined) {
    const at=tie?before?.slot:before;
    if (!Number.isSafeInteger(at) || at<start || at>limit) invalid();
    if (!tie) args[1]=at;
    else {
      if (before.kind!==kind || before.month!==month ||
          (kind==='reports' ? !Number.isSafeInteger(before.revision)
            : typeof before.target!=='string' || !/^20\d\d-\d\d-\d\d$/.test(before.target))) invalid();
      args.push(at,before[tie]);
    }
  }
  const earlier=args.length>2?`AND (slot,${tie}) < (?,?)`:'';
  const order=tie?`slot DESC,${tie} DESC`:'slot DESC';
  const rows=source ? [...sql.exec(`SELECT * FROM (${source}) WHERE slot>=? AND slot<? ${earlier}
    ORDER BY ${order} LIMIT 51`,...args)] : [];
  let next=null;
  if (rows.length>50) {
    rows.pop();
    const last=rows.at(-1);
    next=tie?{kind,month,slot:last.slot,[tie]:last[tie]}:last.slot;
  }
  return {kind,month,rows,next};
}
