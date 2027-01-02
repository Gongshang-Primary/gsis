import { recordScheduledAllocation } from './roster-allocation-log.mjs';
import { startFor, defaultPeriodStarts } from './wa-roster.mjs';
import { run, schedule, periods, reportedConflict } from '../public/suite-roster-policy.js';
import { providerAvailability } from './roster-availability.mjs';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { appendDraft, noticeRoster } from './suite-roster-storage.mjs';
import { withPeerReservations, retireCovered } from './roster-exchange.mjs';
import { planningClock } from './roster-duty-times.mjs';
import { lockStarts } from '../public/roster-issued-hours.js';
import { preferences } from './wa-settings.mjs';
import { scheduledCaps } from './roster-caps.mjs';

import {draftWindow,nextDraftSlot} from '../public/roster-draft-time.js';
export {draftWindow};
const rosterDocument = sql =>
  [...sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")][0];

export function nextDraftAlarm(sql, now = Date.now()) {
  if (!rosterDocument(sql)) return Infinity;
  return nextDraftSlot(now);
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
  const decision = planScheduledDraft({
    data,window,now,id:crypto.randomUUID(),
    get starts(){return [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wa_preferences'")].length
      ? preferences(sql).timing.periodStarts : defaultPeriodStarts;},
    get project(){return providerAvailability(sql);},get issued(){return planningClock(sql,data,now);},
    limit:day=>scheduledCaps(sql,day),
  });
  if (decision.outcome!=='draft') return receipt(decision.outcome);
  const {day,draft,report,exchange}=decision;
  appendDraft(sql, { ...draft, staff:day.staff }, report,exchange);
  recordScheduledAllocation(sql, draft, report, doc.revision + 1, now, day);
  sql.exec("UPDATE suite_documents SET revision=revision+1 WHERE module='roster'");
  sql.exec("INSERT INTO suite_history VALUES ('roster',?,?,?,?)", doc.revision+1, 'Roster', now,
    'Scheduled draft ' + label + ' SGT');
  return receipt('draft');
}

// Both the live scheduler and rehearsal use this decision. Only the
// live caller can claim a slot, write a revision or publish an audit row.
export function planScheduledDraft(input) {
  const {data,window,now,id,limit}=input;
  if (!window) return {outcome:'outside schedule'};
  const {start,label,date}=window;
  if (data.days?.[date]?.verified===false || !configuredSchoolDay(data.days?.[date])) return {outcome:'no timetable'};
  if (data.runs.some(r => r.date === date && Date.parse(r.at) >= start && Date.parse(r.at) <= now))
    return {outcome:'already run'};
  const {starts,project,issued}=input;
  const original = project(withPeerReservations(data,starts,now,project).days[date]);
  const started = new Set(periods(original.started));
  if (issued?.date === date && issued.times?.length === 0) return {outcome:'failed'};
  const locks = lockStarts(date,starts,issued);
  for (let period=0; period<=16; period++) {
    const at = startFor({period}, date, locks);
    if (at !== null && at <= now) started.add(period);
  }
  const day = {...original, started:[...started].sort((a,b)=>a-b).join(',')};
  const at = new Date(now).toISOString();
  const mode = 'fill-only';
  const state = schedule(day);
  // A new report can reopen a formerly full draft between morning slots.
  const resolved = new Set([...state.assignments.filter(a =>
    a.origin !== 'automatic' || a.protected || started.has(a.period) ||
    !reportedConflict(day,a.staffId,a.period)).map(a=>a.demandId), ...state.manualNoCover,...(state.manualBlank || [])]);
  if (label !== '06:29' && state.demands.every(d=>resolved.has(d.id) || d.subjectRule?.reliefRequired===false)) return {outcome:'no gaps'};
  const caps = state.demands.length ? limit(day) : {};
  const result = state.demands.length
    ? run(caps.day, id, mode, at)
    : { day, report: { id, date, at, mode, text: 'No lessons need cover.\n' } };
  const warning = caps.withheld ? 'Unverified weekly limits. Review Deploy and apply R before assigning more cover.\n' : '';
  const report = { ...result.report, text: date + ' | ' + label + ' SGT | Scheduled draft\n' + warning + result.report.text };
  // Future commitments affect eligibility only. Never store them as opening R.
  const { reportedAway, reliefExclusions, reliefDefaults, ...draft } = result.day;
  // A peer recheck starts from the dated opening too. The projected
  // draft already includes later duties, which must only enter once.
  const exchange=retireCovered(data.exchange,data.days,{[date]:{...draft,staff:day.staff}},now,project);
  return {outcome:'draft',day,draft,report,exchange};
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
