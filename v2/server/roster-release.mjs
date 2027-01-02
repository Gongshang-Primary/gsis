import { confirmationOwner } from './roster-arrangement-links.mjs';
import { releaseLessonCover } from './roster-exchange.mjs';
import { Problem } from './classes.mjs';
import { contacts } from './wa.mjs';
import { absenceOwner, uniqueAccounts } from './roster-duty-accounts.mjs';
import { releaseSnapshot } from './roster-duty-times.mjs';
import { startFor } from './wa-roster.mjs';
import { preferences } from './wa-settings.mjs';
import { periods, schedule } from '../public/suite-roster-policy.js';
import { reportedAway } from '../public/roster-confirm.js';
import { absenceDirectory } from './roster-availability.mjs';

// An officer confirms one contribution. Later reports may still need
// exactly the same period. Their private IDs never enter a public day.
export function recordConfirmedReport(sql,date,absence,report) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_confirmed_reports(date TEXT,absence TEXT,staff TEXT,report TEXT,PRIMARY KEY(date,absence))');
  sql.exec('INSERT INTO roster_confirmed_reports VALUES(?,?,?,?)',date,absence.id,absence.staff,report.id);
}

// Index active contributions once per request. A period with two different
// owners stays protected whichever one the officer originally confirmed.
function releaseGuard(sql,data,starts,profiles) {
  const dates=new Map();
  for (const report of data.absenceCalendar || []) {
    if (report.reliefRequired===false) continue;
    if (!dates.has(report.date)) dates.set(report.date,[]);
    dates.get(report.date).push(report);
  }
  let hasLinks;
  const byDay=new Map();
  function review(day,reports) {
    hasLinks ??= !![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_confirmed_reports'")].length;
    const owners=new Map();
    for (const prior of data.exchange?.confirmations || [])
      if (prior.date===day.date) owners.set(prior.absenceId,prior.reportId);
    if (hasLinks) for (const link of sql.exec('SELECT absence,report FROM roster_confirmed_reports WHERE date=?',day.date))
      owners.set(link.absence,link.report);
    const directory=absenceDirectory(sql,profiles ??= contacts(sql),[day]);
    const claims=new Map();
    reportedAway(day,reports,directory,starts,[],(report,id,slots)=>{
      if (!claims.has(id)) claims.set(id,new Map());
      const held=claims.get(id);
      for (const p of slots) held.set(p,held.has(p) ? null : report.id);
    });
    return {owners,claims};
  }
  return (day,row)=>{
    const reports=dates.get(day.date);
    if (!reports?.length) return [];
    if (!byDay.has(day.date)) byDay.set(day.date,review(day,reports));
    const {owners,claims}=byDay.get(day.date);
    const held=claims.get(row.staff);
    if (!held) return [];
    const source=owners.get(row.id) || row.lseReportId || row.id;
    return periods(row.periods).filter(p=>held.has(p) && held.get(p)!==source);
  };
}

const mayManage = (data, user, date) =>
  ['admin', 'power'].includes(user.role) || !!data.onDuty?.[date]?.includes(user.email);

// Never match a timetable name or an absence calendar alias.
function staffLink(sql, user, profiles) {
  return uniqueAccounts(profiles ?? contacts(sql)).get(user.email) || null;
}
function affectsDuty(row, staff, links) {
  if (row.id.startsWith('recess:')) return false;
  if (row.id.endsWith(':shared')) {
    const members = links?.[row.id];
    return Array.isArray(members) ? members.includes(staff) : undefined;
  }
  return row.id.endsWith(':' + staff);
}

function editable(day, row, starts, now, issued) {
  const today = new Date(now + 28800000).toISOString().slice(0, 10);
  if (day.date < today) return [];
  const started = new Set(periods(day.started));
  return periods(row.periods, false).filter(period => {
    if (started.has(period)) return false;
    // A legacy shared lesson without frozen membership cannot prove that
    // this teacher was unrelated. Keep that period locked if already started.
    if (issued?.times && issued.record.rows.some(duty => duty.period === period &&
        affectsDuty(duty,row.staff,issued.record.sharedAbsences) !== false)) {
      const saved = issued.times[period];
      if (!saved || startFor({period},day.date,{[period]:saved.slice(0,5)}) <= now) return false;
    }
    // A future date is safe. Today an untimed imported lesson may already have started.
    const at = startFor({ period }, day.date, starts);
    return at === null ? day.date > today : at > now;
  });
}

// Kept outside the editable document. People can release their own periods
// without seeing hidden assignments, notes or another officer's absences.
export function timetableAbsences(sql, data, user, now = Date.now(), profiles) {
  const days = Object.values(data.days || {}).filter((day) => day.absences?.length);
  if (!days.length) return [];
  const staff = staffLink(sql, user, profiles);
  const starts = preferences(sql).timing.periodStarts;
  const result = [];
  const protectedByReport=releaseGuard(sql,data,starts,profiles);
  const owns=absenceOwner(sql,data,staff,user.email);
  const confirmed=confirmationOwner(sql,data,user.email);
  for (const day of days) {
    const manage = mayManage(data, user, day.date);
    const linked = staff && day.absences.some(row=>row.staff===staff) && owns(day.date);
    const issued = (manage || linked) && releaseSnapshot(sql,data,day.date,now);
    for (const row of day.absences) {
      const mine = row.staff === staff && !!linked && confirmed(row,day.date);
      if (!mine && !manage) continue;
      const open=editable(day,row,starts,now,issued);
      if (!open.length) continue;
      const retained=protectedByReport(day,row).filter(p=>open.includes(p));
      const available=open.filter(p=>!retained.includes(p));
      result.push({
        id: row.id,
        date: day.date,
        name: day.staff.find((p) => p.id === row.staff)?.name || '',
        mine,
        periods: available,...(retained.length && {retained}),
      });
    }
  }
  return result;
}

const releaseIds = d => d.releaseStaffIds ?? d.absentStaffIds;
const sharedLinks = (demands) =>
  Object.fromEntries(demands.filter((d) => d.sharedKey).map((d) => [d.id, releaseIds(d)]));

// A general save cannot bypass confirmation by removing an absence and
// clearing draft assignments while leaving a visible publication unchanged.
export function protectAbsences(previous, next) {
  for (const [date, prior] of Object.entries(previous.days || {})) {
    const day = next.days?.[date];
    if (!prior.absences?.length || prior === day) continue;
    const byId = new Map(day.absences.map((r) => [r.id, r]));
    for (const old of prior.absences) {
      const updated = byId.get(old.id);
      if (
        !updated ||
        updated.staff !== old.staff ||
        (updated.periods !== old.periods &&
          periods(old.periods).some((p) => !periods(updated.periods).includes(p)))
      )
        throw new Problem(
          'Use Shorten or cancel to release timetable cover before changing this absence.',
          409,
        );
    }
  }
  if ((next.archive?.length || 0) > (previous.archive?.length || 0)) {
    // Shared rows do not encode absent staff in their ID. Remember the
    // published links so subsequent timetable edits cannot redirect a release.
    const record = next.archive.at(-1);
    const links = sharedLinks(schedule(next.days[record.date]).demands);
    if (Object.keys(links).length) record.sharedAbsences = links;
    else delete record.sharedAbsences;
  }
}

export function releaseAbsence(sql, command, previous, user, now = Date.now()) {
  const input = command.releaseAbsence;
  if (
    Object.keys(command).length !== 1 ||
    !input ||
    Object.keys(input).some((k) => !['date', 'id', 'periods', 'confirmed'].includes(k)) ||
    typeof input.date !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(input.date) ||
    typeof input.id !== 'string'
  )
    throw new Problem('Save one timetable absence at a time.');
  const { date, id } = input;
  const day = previous.days?.[date];
  const row = day?.absences.find((a) => a.id === id);
  if (!row || (!mayManage(previous, user, date) && (row.staff !== staffLink(sql, user) ||
      !absenceOwner(sql,previous,row.staff,user.email)(date) ||
      !confirmationOwner(sql,previous,user.email)(row,date))))
    throw new Problem('You cannot change this timetable absence.', 403);
  if (input.confirmed !== true) throw new Problem('Confirm the periods to release.');
  const allowed = editable(day, row, preferences(sql).timing.periodStarts, now,
    releaseSnapshot(sql,previous,date,now));
  if (
    !Array.isArray(input.periods) ||
    !input.periods.length ||
    input.periods.length > 40 ||
    !input.periods.every((p) => allowed.includes(p)) ||
    new Set(input.periods).size !== input.periods.length
  )
    throw new Problem('Choose only unstarted periods still recorded on this absence.', 409);

  const remove = new Set(input.periods);
  const retained=releaseGuard(sql,previous,preferences(sql).timing.periodStarts)(day,row);
  if (retained.some(p=>remove.has(p)))
    throw new Problem('Another absence report still needs these periods. Review the reports before releasing cover.',409);
  const keep = periods(row.periods).filter((p) => !remove.has(p));
  const absences = day.absences.flatMap((a) =>
    a !== row ? [a] : keep.length ? [{ ...row, periods: keep.join(',') }] : [],
  );
  // Two overlapping records still require cover until both have been lifted.
  for (const a of absences) if (a.staff === row.staff) for (const p of periods(a.periods)) remove.delete(p);
  const prior = schedule(day);
  const affected = new Set(
    prior.demands
      .filter((d) => remove.has(d.period) && releaseIds(d).includes(row.staff))
      .map((d) => d.id),
  );
  const revised = { ...day, absences, assignments: day.assignments.filter((a) => !affected.has(a.demandId)) };
  if (day.manualBlank) revised.manualBlank=day.manualBlank.filter(id=>!affected.has(id));
  if (day.manualNoCover) {
    revised.manualNoCover = day.manualNoCover.filter(id => !affected.has(id));
    revised.noCoverReasons = Object.fromEntries(revised.manualNoCover.map(id => [id,day.noCoverReasons?.[id]]));
  }
  schedule(revised);
  const result = { ...previous, days: { ...previous.days, [date]: revised } };
  if (previous.exchange)
    result.exchange=releaseLessonCover(previous.exchange,day,revised,row,new Set(input.periods),affected,now);
  const before = previous.published?.[date];
  if (!before?.length || !remove.size) return result;
  const old = previous.archive?.findLast((record) => record.date === date);
  const links = old?.sharedAbsences ?? sharedLinks(prior.demands);
  const rows = before.filter(r => !remove.has(r.period) || !affectsDuty(r,row.staff,links));
  if (rows.length === before.length) return result;
  // Filter the saved publication itself. Never substitute the current draft.
  // A hidden publication stays hidden when updated.
  const record = { id: crypto.randomUUID(), date, at: new Date(now).toISOString(), rows };
  const shared = Object.fromEntries(rows.filter((r) => links[r.id]).map((r) => [r.id, links[r.id]]));
  if (Object.keys(shared).length) record.sharedAbsences = shared;
  result.published = { ...previous.published, [date]: rows };
  result.archive = [...(previous.archive || []), record];
  return result;
}
