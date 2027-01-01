import { recordScheduledAllocation } from './roster-allocation-log.mjs';
import { startFor, defaultPeriodStarts } from './wa-roster.mjs';
import { run, schedule, periods, reportedConflict } from '../public/suite-roster-policy.js';
import { providerAvailability } from './roster-availability.mjs';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { appendDraft, noticeRoster } from './suite-roster-storage.mjs';
import { withPeerReservations } from './roster-exchange.mjs';
import { preferences } from './wa-settings.mjs';
import { scheduledCaps } from './roster-caps.mjs';

const minute = 60000;
const dayMs = 1440 * minute;
const singapore = 480 * minute;
const midnight = now => Math.floor((now + singapore) / dayMs) * dayMs - singapore;
// Target the next calendar date from 16:00. The day itself must have a
// configured timetable. Never roll an unconfigured holiday into a later day.
const slots = [
  ...Array.from({length:12}, (_,i)=>i*30), 345, 360, 375, 389,
  ...Array.from({length:16}, (_,i)=>960+i*30),
];
const rosterDocument = sql =>
  [...sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")][0];

export function nextDraftAlarm(sql, now = Date.now()) {
  if (!rosterDocument(sql)) return Infinity;
  const zero = midnight(now);
  return zero + (slots.find(m => zero + m*minute > now) ?? 1440)*minute;
}

export function draftWindow(now) {
  const zero = midnight(now);
  const elapsed = (now-zero)/minute;
  if (elapsed >= 390 && elapsed < 960) return null;
  const offset = slots.findLast(m => m <= elapsed);
  const start = zero + offset*minute;
  return {
    start,
    label: new Date(start+singapore).toISOString().slice(11,16),
    date: new Date(zero+singapore+(offset>=960 ? dayMs : 0)).toISOString().slice(0,10),
  };
}

// Claim just the current slot. A delayed wake cannot replay earlier slots.
// Receipt, draft, append-only run report and revision commit together in
// the School object's transaction. No publication or notification is created.
export function runScheduledDraft(sql, now = Date.now()) {
  const window = draftWindow(now);
  if (!window) return false;
  const doc = rosterDocument(sql);
  if (!doc) return false;
  const { start, label, date } = window;
  sql.exec('CREATE TABLE IF NOT EXISTS roster_slots(slot INTEGER PRIMARY KEY, target TEXT, outcome TEXT)');
  if ([...sql.exec('SELECT 1 FROM roster_slots WHERE slot=?',start)].length) return false;
  const receipt = outcome => {
    sql.exec('INSERT INTO roster_slots VALUES(?,?,?)',start,date,outcome);
    return outcome === 'draft';
  };
  const data = noticeRoster(sql,date,date);
  if (!configuredSchoolDay(data.days?.[date])) return receipt('no timetable');
  if (data.runs.some(r => r.date === date && Date.parse(r.at) >= start && Date.parse(r.at) <= now))
    return receipt('already run');
  const starts = [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wa_preferences'")].length
    ? preferences(sql).timing.periodStarts : defaultPeriodStarts;
  const project = providerAvailability(sql);
  const original = project(withPeerReservations(data,starts,now,project).days[date]);
  const started = new Set(periods(original.started));
  for (let period=0; period<=16; period++) {
    const at = startFor({period}, date, starts);
    if (at !== null && at <= now) started.add(period);
  }
  const day = {...original, started:[...started].sort((a,b)=>a-b).join(',')};
  const id = crypto.randomUUID();
  const at = new Date(now).toISOString();
  const mode = 'fill-only';
  const state = schedule(day);
  // A new report can reopen a formerly full draft between morning slots.
  const resolved = new Set([...state.assignments.filter(a =>
    a.origin !== 'automatic' || a.protected || started.has(a.period) ||
    !reportedConflict(day,a.staffId,a.period)).map(a=>a.demandId), ...state.manualNoCover]);
  if (label !== '06:29' && state.demands.every(d=>resolved.has(d.id))) return receipt('no gaps');
  const caps = state.demands.length ? scheduledCaps(sql,day) : {};
  const result = state.demands.length
    ? run(caps.day, id, mode, at)
    : { day, report: { id, date, at, mode, text: 'No lessons need cover.\n' } };
  const warning = caps.withheld ? 'Unverified weekly limits. Review Deploy and apply R before assigning more cover.\n' : '';
  const report = { ...result.report, text: date + ' | ' + label + ' SGT | Scheduled draft\n' + warning + result.report.text };
  // Future commitments affect eligibility only. Never store them as opening R.
  const { reportedAway, ...draft } = result.day;
  appendDraft(sql, { ...draft, staff:day.staff }, report);
  recordScheduledAllocation(sql, draft, report, doc.revision + 1, now, day);
  sql.exec("UPDATE suite_documents SET revision=revision+1 WHERE module='roster'");
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)", doc.revision+1, 'Roster', now,
    'Scheduled draft ' + label + ' SGT');
  return receipt('draft');
}

// A bad timetable must not prevent independent notification or equipment jobs.
export function scheduledWake(storage, now = Date.now()) {
  try {
    return storage.transactionSync(() => runScheduledDraft(storage.sql, now));
  } catch {
    console.error('Roster scheduled draft failed. Review the saved timetable.');
    const window = draftWindow(now);
    if (window) {
      try {
        storage.sql.exec('CREATE TABLE IF NOT EXISTS roster_slots(slot INTEGER PRIMARY KEY, target TEXT, outcome TEXT)');
        storage.sql.exec("INSERT OR IGNORE INTO roster_slots VALUES(?,?,'failed')",window.start,window.date);
      } catch { console.error('Roster slot receipt failed'); }
    }
    return false;
  }
}
