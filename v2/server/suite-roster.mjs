import { keepIssuedHours, lockStarts, receiptStarts } from '../public/roster-issued-hours.js';
import { lessonLabel } from '../public/roster-arrangements.js';
import { guardPeerCover } from './roster-exchange.mjs';
import { guardCompletedDuty, guardDutyPeriods, lineUpDuty } from '../public/roster-duty-periods.js';
import { validateCustomInstructions } from '../public/roster-notices.js';
import { validateAbsenceType, validateAbsenceTypes, validateRecess, validateRecessChange, guardRecessDecisions } from '../public/roster-rules.js';
import { selectedHours } from '../public/roster-report-hours.js';
import { absenceOverlap } from '../public/absence-periods.js';
import { ownReport } from './roster-report-identity.mjs';
import { confirmationReview, previewRelief, protectLse } from '../public/roster-confirm.js';
import { defaultPeriodStarts } from './wa-roster.mjs';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { excludedFromRelief, combinableLesson, combineBase, display, schedule, run, publishedCounts, requireThat, periods, freezeStarted, reportedConflict, sameVisibleStartedRow } from '../public/suite-roster-policy.js';
import { defaultPolicy, physicalVenue, validatePolicy } from '../public/suite-roster-engine.js';
const validDate = (d) =>
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  !Number.isNaN(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
const schoolEmail = (email) => typeof email === 'string' && /^[-._a-z0-9]+@gsps\.edu\.sg$/.test(email);
const canPublish = (user, previous, date) =>
  user.role === 'admin' ||
  (['user', 'power'].includes(user.role) && previous.onDuty?.[date]?.includes(user.email));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const validReason = (text) => typeof text === 'string' && text.length <= 250 &&
  !/[@\x00-\x1f]|(?:\d[ .-]*){8}/.test(text);
const mayRecord = (user, data, email, date) =>
  user.email === email || user.role === 'power' || canPublish(user, data, date);

export function confirmRelief(command, previous, user, directory, starts, now = Date.now(), reviewed) {
  const input = command.confirmRelief;
  requireThat(Object.keys(command).length === 1 && input?.confirmed === true &&
    typeof input.id === 'string' && validDate(input.date) &&
    Object.keys(input).every((key) => ['confirmed', 'date', 'id', 'staffId', 'periods'].includes(key)),
    'Confirm one reported absence at a time.');
  requireThat(canPublish(user, previous, input.date),
    'Only the assigned SMC or an administrator can confirm timetable relief.');
  const report = previous.absenceCalendar?.find((r) => r.id === input.id && r.date === input.date);
  const day = previous.days?.[input.date];
  const preview = previewRelief(report, day, directory, starts, now);
  const { staff, selected, draft } = preview;
  if (reviewed !== undefined)
    requireThat(same(reviewed,confirmationReview(report,day,starts,preview)),
      'The report or timetable changed. Review the latest report.');
  requireThat(input.staffId === staff.id && same(input.periods, selected),
    'The teacher or eligible periods changed. Review the report again.');
  if(report.plan?.length) draft.absences.at(-1).individualRequests=true;
  return { ...previous, days: { ...previous.days, [input.date]: draft } };
}

// Calendar writes use the Singapore school day. Historical imports and
// authorised timetable corrections have separate paths.
export function checkReportDate(date) {
  requireThat(validDate(date) && date>=new Date(Date.now()+28800000).toISOString().slice(0,10),
    'Past absence reports are view only. Choose today or a future date.');
}

export function reportEditor(user) {
  return {editedBy:user.email,editedAt:new Date(Date.now()).toISOString()};
}

// A calendar entry has no timetable identity. Check both sides of a move against
// the saved duty list, including when an officer switches dates or aliases.
export function recordAbsence(input, previous, user, starts, reviewing = false) {
  requireThat(
    ['admin', 'power', 'user'].includes(user.role) &&
      schoolEmail(user.email) &&
      input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      Object.keys(input).every((k) => ['id', 'ids', 'date', 'alias', 'start', 'end', 'cancel', 'periods', 'until', 'typeId', 'otherReason', 'reliefRequired'].includes(k)) &&
      (!Object.hasOwn(input,'reliefRequired') || (typeof input.reliefRequired==='boolean' && !input.cancel)),
    'Invalid absence entry.',
  );
  const rows = previous.absenceCalendar || [];
  if (Object.hasOwn(input,'ids')) {
    requireThat(input.cancel === true && Object.keys(input).length === 2 &&
      Array.isArray(input.ids) && input.ids.length > 0 && input.ids.length <= 366,
      'Select up to 366 absences to cancel together.');
    const ids = new Set(input.ids);
    const selected = rows.filter(r=>ids.has(r.id));
    requireThat(ids.size === input.ids.length && selected.length === ids.size &&
      selected.every(r=>mayRecord(user,previous,r.email,r.date)), 'Cannot change these absences.');
    for (const row of selected) checkReportDate(row.date);
    return {...previous,absenceCalendar:rows.filter(r=>!ids.has(r.id))};
  }
  const before = typeof input.id==='string' && rows.find((r) => r.id === input.id);
  if (Object.hasOwn(input, 'id') || input.cancel) {
    requireThat(
      before && mayRecord(user, previous, before.email, before.date),
      'Cannot change this absence.',
    );
    checkReportDate(before.date);
  }
  if (input.cancel === true) {
    return {
      ...previous,
      absenceCalendar: rows.filter((r) => r.id !== before.id),
    };
  }
  const { date, start = '', end = '' } = input;
  const alias = typeof input.alias === 'string' ? input.alias.trim().toLowerCase() : '';
  const email = alias.includes('@') ? alias : alias + '@gsps.edu.sg';
  requireThat(typeof date === 'string' && validDate(date), 'Choose a valid date.');
  checkReportDate(date);
  requireThat(
    schoolEmail(email) &&
      email.length <= 64 + '@gsps.edu.sg'.length &&
      /^[a-z0-9]/.test(email) &&
      !email.includes('..') &&
      !email.includes('.@'),
    'Enter a school alias or @gsps.edu.sg email.',
  );
  const selection = Object.hasOwn(input, 'periods');
  const { until = date } = input;
  if (Object.hasOwn(input, 'until')) {
    requireThat(
      !before && typeof until === 'string' && validDate(until) && until >= date &&
        Date.parse(until) - Date.parse(date) <= 365 * 86400000,
      'Choose up to 366 calendar days for a new absence.',
    );
  }
  // Period merges omit unchanged private details. Reuse them only for
  // this teacher, date and reason. An explicit blank must still be checked.
  const sameTeacher = before && before.email === email;
  const sameReport = sameTeacher && before.date === date;
  // A correction can retain a retired reason for the same person and day.
  // A move or a new report must use the currently available choices.
  const historic = sameReport && before.typeId && input.typeId == null &&
    !previous.absenceTypes?.some(type => type.id===before.typeId && type.active !== false);
  const keepDetail = sameReport && (before.typeId === input.typeId || historic) &&
    !Object.hasOwn(input,'otherReason') && Object.hasOwn(before,'otherReason');
  const fields = keepDetail ? {...input,otherReason:before.otherReason} : input;
  const record = { email, start, end, ...validateAbsenceType(historic ? [] : previous.absenceTypes,fields,starts) };
  if (before) {
    for (const key of ['by','at']) if (Object.hasOwn(before,key)) record[key]=before[key];
    Object.assign(record,reportEditor(user));
  } else Object.assign(record,{by:user.email,at:new Date(Date.now()).toISOString()});
  if (historic) {
    for (const key of ['typeId','typeLabel','leaveSchoolEarly'])
      if (Object.hasOwn(before,key)) record[key] = before[key];
  }
  if (selection) {
    const picks = input.periods;
    requireThat(
      start === '' && end === '' &&
        Array.isArray(picks) && picks.length > 0 && picks.length <= 17 &&
        picks.every((p) => Number.isInteger(p) && p >= 0 && p <= 16) &&
        new Set(picks).size === picks.length,
      'Choose one or more distinct periods from P0 to P16 without entering times.',
    );
    record.periods = [...picks].sort((a, b) => a - b);
    // A move to another teacher or date is a new selection. The earlier
    // receipt still holds the original record, including its exact hours.
    const hours = selectedHours(record.periods, starts, sameReport ? before : undefined);
    if (Object.keys(hours).length) record.periodTimes = hours;
  } else {
    const time = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    requireThat(
      (start === '' && end === '') || (time(start) && time(end) && start < end),
      'Enter both times with the end after the start, or leave both blank for all day.',
    );
  }
  // A date correction keeps this teacher’s relief choice and duty note.
  // Lesson instructions and arrangements belong to the original date.
  if (sameTeacher) {
    for (const key of ['generalNote','reliefRequired'])
      if (Object.hasOwn(before,key)) record[key]=before[key];
  }
  if (input.reliefRequired===false) record.reliefRequired=false;
  else if (input.reliefRequired===true) delete record.reliefRequired;
  if (sameReport && before.instructionsNA===true) record.instructionsNA=true;
  if (sameReport && before.plan && selection && record.reliefRequired!==false) {
    const retained=before.plan.filter(i=>record.periods.includes(i.period));
    if (retained.length) record.plan=retained;
  }
  // Validate the whole range against the saved duty list before any mutation.
  const additions = [];
  for (let ms = Date.parse(date); ms <= Date.parse(until); ms += 86400000) {
    const day = new Date(ms).toISOString().slice(0, 10);
    requireThat(
      mayRecord(user, previous, email, day),
      'You can only record your own absence on this date.',
    );
    additions.push({ ...record, date: day, id: before?.id ?? crypto.randomUUID() });
  }
  const conflict = !reviewing && rows.find(
    (r) => r !== before && r.email === email && r.date >= date && r.date <= until &&
      absenceOverlap(record, r, starts),
  );
  requireThat(!conflict, 'An absence already covers this time on ' + conflict?.date + '.');
  return {
    ...previous,
    absenceCalendar: before ? rows.map((r) => (r === before ? additions[0] : r)) : [...rows, ...additions],
  };
}

export function reports(data) {
  return (data?.runs ?? []).map(({ id, text }) => ({ id, text }));
}
// Supply the classic dashboard without exposing other accounts, draft days
// or any personal absence details. This projection is never part of a save.
export function dashboard(data, user) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const manage = user.role === 'admin' || user.role === 'power';
  const dates = new Set([
    today,
    ...Object.keys(data.published || {}),
    ...Object.keys(data.onDuty || {}),
  ]);
  if (manage)
    for (const [date, day] of Object.entries(data.days || {})) {
      if (configuredSchoolDay(day)) dates.add(date);
    }
  const result = {};
  for (const date of dates) {
    const published = data.visibility?.[date] === true && !!data.published?.[date];
    const staff = data.onDuty?.[date] || [];
    const duty = canPublish(user, data, date);
    if (!manage && !duty && !published && date !== today) continue;
    result[date] = {
      published,
      ...(manage && !staff.length && configuredSchoolDay(data.days?.[date])
        ? { missingDuty: true }
        : {}),
      officers:
        manage || duty
          ? (manage ? staff : [user.email]).map((email) =>
              email
                .split('@')[0]
                .split('.')
                .map((name) => name.charAt(0).toUpperCase() + name.slice(1))
                .join(' '),
            )
          : null,
    };
  }
  return result;
}

export function view(data, user) {
  if (user.role === 'admin') return data;
  const onDuty = (date) => canPublish(user, data, date);
  const published = {};
  for (const [date, rows] of Object.entries(data.published || {})) {
    if (onDuty(date)) {
      published[date] = rows;
      continue;
    }
    if (data.visibility?.[date] !== true) continue;
    published[date] = rows.map((row, id) => ({
      id,
      period: row.period,
      className: lessonLabel(row),
      subject: row.subject,
      venue: row.venue,
      cover: row.cover,
    }));
  }
  const requests = (data.requests || []).filter((r) => r.by === user.email || onDuty(r.date));
  const entries = (data.absenceCalendar || []).filter(r =>
    user.role==='power' || canPublish(user,data,r.date) || ownReport(user,r));
  const settings = {
    ...(data.absenceTypes ? {absenceTypes:data.absenceTypes} : {}),
    ...(data.recess ? {recess:data.recess} : {}),
    ...(entries.length ? { absenceCalendar: entries } : {}),
    ...(data.policy ? { policy: data.policy } : {}),
    ...(data.quotaSettings ? { quotaSettings: data.quotaSettings } : {}),
  };
  if (user.role === 'user' && !Object.keys(data.onDuty || {}).some(onDuty)) {
    if (settings.policy) {
      const {teachingGroupEdition,teachingGroupOverrides,teachingGroups,...rules}=settings.policy;
      settings.policy=rules;
    }
    return { published, requests, ...settings };
  }
  const datedMap = (source) =>
    Object.fromEntries(Object.entries(source || {}).filter(([date]) => onDuty(date)));
  return {
    published,
    requests,
    ...settings,
    ...(user.role==='power' && data.dutyPeriods ? {dutyPeriods:data.dutyPeriods} : {}),
    onDuty:
      user.role === 'power'
        ? data.onDuty || {}
        : Object.fromEntries(
            Object.keys(data.onDuty || {})
              .filter(onDuty)
              .map((date) => [date, [user.email]]),
          ),
    days: datedMap(data.days),
    visibility: datedMap(data.visibility),
    runs: (data.runs || []).filter((r) => onDuty(r.date)),
    archive: (data.archive || []).filter((r) => onDuty(r.date)),
  };
}

function requestChanges(next, previous, user, scope = 'full') {
  const owned = (r) => r.by === user.email;
  const old = previous.requests || [],
    editor = scope !== 'own';
  const prior =
      scope === 'full'
        ? old
        : old.filter((r) => owned(r) || (editor && canPublish(user, previous, r.date))),
    requests = next.requests || [];
  requireThat(
    Array.isArray(requests) && requests.length >= prior.length && requests.length <= prior.length + 1,
    'Cannot remove requests.',
  );
  const updates = new Map();
  for (const [i, row] of requests.entries()) {
    const before = prior[i];
    if (!before) {
      requireThat(
        schoolEmail(user.email) &&
          row.by === user.email &&
          /^[a-f0-9-]{36}$/.test(row.id) &&
          !old.some((r) => r.id === row.id) &&
          row.status === 'pending' &&
          validDate(row.date) &&
          new Date(row.at).toISOString() === row.at &&
          typeof row.periods === 'string' &&
          row.periods.length <= 160 &&
          typeof (row.note ?? '') === 'string' &&
          (row.note || '').length <= 120 &&
          Object.keys(row).every((k) =>
            ['id', 'date', 'by', 'periods', 'note', 'at', 'status'].includes(k),
          ),
        'Invalid personal request.',
      );
      periods(row.periods, false);
    } else {
      if (same(row, before)) continue;
      requireThat(
        same({ ...before, status: row.status }, row) &&
          before.status === 'pending' &&
          ((row.status === 'withdrawn' && owned(row)) ||
            (['approved', 'declined'].includes(row.status) && canPublish(user, previous, row.date))),
        'Only on duty SMC or administrators can decide pending requests.',
      );
    }
    updates.set(row.id, row);
  }
  if (!editor) requireThat(updates.size === 1, 'Save one personal request at a time.');
  return [...old.map((r) => updates.get(r.id) || r), ...requests.slice(prior.length)];
}

// Ordinary users and power users only see proposals on their assigned dates.
// Merge their projection into the canonical document before independent
// validation. Hidden records never depend on a client round trip.
function mergeDuty(next, previous, user) {
  const scoped = view(previous, user);
  requireThat(
    Object.keys(next).every((k) => Object.hasOwn(scoped, k)) &&
      (user.role === 'power' || same(next.onDuty || {}, scoped.onDuty || {})) &&
      (next.policy === undefined || same(next.policy, scoped.policy)) &&
      (next.quotaSettings === undefined || same(next.quotaSettings, scoped.quotaSettings)),
    'Only administrators can edit business rules or R calculations. Only administrators and power users can schedule SMC.',
  );
  const merged = { ...previous };
  if (user.role === 'power' && next.onDuty !== undefined) merged.onDuty = next.onDuty;
  if (next.requests) merged.requests = requestChanges(next, previous, user, 'projected');
  for (const key of ['days', 'published', 'visibility']) {
    merged[key] = { ...previous[key] };
    if (next[key] === undefined) continue;
    requireThat(
      next[key] && typeof next[key] === 'object' && !Array.isArray(next[key]),
      'Invalid roster map.',
    );
    for (const [date, value] of Object.entries(next[key])) {
      if (same(scoped[key][date], value)) continue;
      requireThat(
        validDate(date) && canPublish(user, previous, date),
        'This date requires the on duty SMC or an administrator.',
      );
      merged[key][date] = value;
    }
  }
  for (const key of ['runs', 'archive']) {
    const rows = next[key] ?? scoped[key],
      visible = scoped[key];
    requireThat(
      Array.isArray(rows) &&
        rows.length >= visible.length &&
        rows.length <= visible.length + 1 &&
        visible.every((r, i) => same(r, rows[i])),
      'Saved evidence cannot change.',
    );
    const extra = rows.slice(visible.length);
    if (extra.length)
      requireThat(
        canPublish(user, previous, extra[0].date),
        'This date requires the on duty SMC or an administrator.',
      );
    if (key === 'runs' || extra.length) merged[key] = [...(previous[key] || []), ...extra];
  }
  return merged;
}

// Reported periods are always derived from the saved calendar and directory.
// Discard any client projection before comparing, replaying or persisting a day.
function storedDay(day) {
  if (!day || (!Object.hasOwn(day,'reportedAway') && !Object.hasOwn(day,'reliefExclusions') && !Object.hasOwn(day,'reliefDefaults'))) return day;
  const {reportedAway,reliefExclusions,reliefDefaults, ...stored} = day;
  return stored;
}

export function apply(next, previous = {}, user, periodStarts = defaultPeriodStarts, project, issued) {
  next = storedDay(next);
  if (next.days && typeof next.days === 'object' && !Array.isArray(next.days))
    next = {...next, days:Object.fromEntries(Object.entries(next.days).map(([date,day])=>[date,storedDay(day)]))};
  if (Object.keys(next).length === 1 && Object.hasOwn(next,'customInstructions')) {
    requireThat(user.role === 'admin','Only administrators can edit directions.');
    return {...previous,customInstructions:validateCustomInstructions(next.customInstructions)};
  }
  if (Object.keys(next).length === 1 && (Object.hasOwn(next,'absenceTypes') || Object.hasOwn(next,'recess'))) {
    requireThat(user.role === 'admin','Only administrators can change absence or recess settings.');
    if (Object.hasOwn(next,'absenceTypes'))
      return {...previous, absenceTypes:validateAbsenceTypes(next.absenceTypes,previous.absenceTypes,periodStarts)};
    const recess = validateRecess(next.recess);
    validateRecessChange(recess, previous, periodStarts);
    const days = {...previous.days};
    const today = new Date(Date.now()+28800000).toISOString().slice(0,10);
    for (const [date,day] of Object.entries(days)) {
      if (date < today) continue;
      const updated = {...day, recess};
      // A settings change must never discard an existing decision.
      schedule(updated);
      days[date] = updated;
    }
    return {...previous,days,recess};
  }
  if (Object.hasOwn(next, 'overrideClear')) {
    const { overrideClear, ...rest } = next;
    const { date, demandId, reason } = overrideClear || {};
    requireThat(validDate(date) && canPublish(user, previous, date) && validReason(reason) &&
      previous.days?.[date]?.assignments.some((a) => a.demandId === demandId) &&
      Array.isArray(rest.days?.[date]?.assignments) &&
      !rest.days[date].assignments.some((a) => a.demandId === demandId),
      'Clear one assigned cover. Omit emails and phone numbers from the reason.');
    next = rest;
  }
  const keys = Object.keys(next);
  if (Object.hasOwn(next,'dutyPeriod')) {
    requireThat(keys.length===1 && ['admin','power'].includes(user.role),
      'Scheduling requires administrator or power access.');
    const merged=lineUpDuty(previous,next.dutyPeriod);
    visibility(merged,previous,user);
    return merged;
  }
  if (user.role==='admin' || user.role==='power') guardDutyPeriods(next,previous);
  if (Object.hasOwn(next, 'absenceEntry')) {
    requireThat(keys.length === 1, 'Save calendar entries separately.');
    return recordAbsence(next.absenceEntry, previous, user, periodStarts);
  }
  // A full roster save cannot replace or clear private calendar records.
  if (Object.hasOwn(next, 'absenceCalendar')) {
    requireThat(
      same(next.absenceCalendar, view(previous, user).absenceCalendar),
      'Save calendar entries separately.',
    );
  }
  if (keys.length === 1 && keys[0] === 'onDuty') {
    requireThat(
      ['admin', 'power'].includes(user.role),
      'Scheduling requires administrator or power access.',
    );
    const merged = { ...previous, onDuty: next.onDuty };
    visibility(merged, previous, user);
    guardCompletedDuty(previous.onDuty, merged.onDuty);
    return merged;
  }
  if (keys.length === 1 && keys[0] === 'policy') {
    requireThat(
      user.role === 'admin' && next.policy?.schemaVersion === 1,
      'Only administrators can edit business rules.',
    );
    validatePolicy(next.policy);
    return { ...previous, policy: next.policy };
  }
  if (keys.length === 1 && keys[0] === 'requests') {
    requireThat(Array.isArray(next.requests), 'Expected personal requests.');
    return {
      ...previous,
      requests: requestChanges(next, previous, user, 'own'),
    };
  }
  for (const key of ['absenceTypes','recess','customInstructions']) {
    requireThat(next[key] === undefined || same(next[key],previous[key]), 'Save rules separately.');
    if (previous[key] && user.role === 'admin') next = {...next,[key]:previous[key]};
  }
  if (user.role === 'power' || user.role === 'user') {
    requireThat(
      user.role === 'power' ||
        Object.keys(previous.onDuty || {}).some((d) => canPublish(user, previous, d)),
      'Only assigned SMC staff can edit a roster.',
    );
    next = mergeDuty(next, previous, user);
  }
  // Duty changes need a separate, audited command. A general save from an
  // older editor without this field must not revoke the current schedule.
  if (previous.onDuty && !Object.hasOwn(next,'onDuty')) next = {...next,onDuty:previous.onDuty};
  requireThat(same(next.onDuty ?? {},previous.onDuty ?? {}), 'Save SMC duty changes separately.');
  if (previous.dutyPeriods) {
    requireThat(!previous.dutyPeriods.length || next.onDuty, 'Keep the duty periods when saving this roster.');
    next={...next,dutyPeriods:previous.dutyPeriods};
  }
  if (previous.absenceCalendar) next = { ...next, absenceCalendar: previous.absenceCalendar };
  validate(next, previous, user, periodStarts, project, issued);
  protectLse(previous, next);
  const release = next.archive?.[previous.archive?.length || 0];
  if (release) {
    const day = next.days[release.date];
    const assignments = day.assignments.map(a => a.origin === 'automatic' ? {...a,protected:true} : a);
    next = {...next,days:{...next.days,[release.date]:{...day,assignments}}};
  }
  return next;
}
function visibility(next, previous, user) {
  const duty = Object.hasOwn(next,'onDuty') ? next.onDuty : {},
    admin = user.role === 'admin',
    visible = next.visibility || {};
  requireThat(
    admin || user.role === 'power' || same(duty, previous.onDuty || {}),
    'Only administrators and power users can schedule on duty SMC.',
  );
  requireThat(
    duty !== null && typeof duty === 'object' && !Array.isArray(duty),
    'Invalid SMC schedule.',
  );
  for (const [date, emails] of Object.entries(duty))
    requireThat(
      validDate(date) &&
        Array.isArray(emails) &&
        new Set(emails).size === emails.length &&
        emails.every(schoolEmail),
      'On duty SMC must have school accounts.',
    );
  for (const date of new Set([...Object.keys(visible), ...Object.keys(previous.visibility || {})])) {
    if (visible[date] === previous.visibility?.[date]) continue;
    requireThat(
      typeof visible[date] === 'boolean' && next.published[date] && canPublish(user, previous, date),
      'Visibility requires the on duty SMC or an administrator.',
    );
  }
  const folder = next.folderId;
  requireThat(
    previous.folderId === folder ||
      (!previous.folderId && admin && /^[a-zA-Z0-9_-]{5,200}$/.test(folder || '')),
    'School folder setup requires an administrator.',
  );
  const saved = previous.schoolDrive || {},
    receipts = next.schoolDrive || {};
  for (const [id, r] of Object.entries(saved))
    requireThat(same(r, receipts[id]), 'School Drive receipts are permanent.');
  for (const [id, r] of Object.entries(receipts)) {
    if (Object.hasOwn(saved, id)) continue;
    const record = previous.archive?.find((a) => a.id === id);
    requireThat(
      admin &&
        previous.folderId &&
        record &&
        previous.visibility?.[record.date] === true &&
        same(record.rows, previous.published?.[record.date]) &&
        r.by === user.email &&
        /^[a-zA-Z0-9_-]{5,200}$/.test(r.file) &&
        new Date(r.at).toISOString() === r.at,
      'Invalid school Drive receipt.',
    );
  }
  const folderId = next.allocationFolderId;
  requireThat(
    previous.allocationFolderId === folderId ||
      (admin && !previous.allocationFolderId && typeof folderId === 'string' &&
        /^[a-zA-Z0-9_-]{5,200}$/.test(folderId)),
    'Allocation folder setup requires an administrator.',
  );
  const priorLogs = previous.allocationDrive || {};
  const logs = next.allocationDrive ?? {};
  requireThat(typeof logs === 'object' && !Array.isArray(logs), 'Invalid allocation receipts.');
  for (const [id, receipt] of Object.entries(priorLogs))
    requireThat(same(logs[id], receipt), 'Allocation Drive receipts are permanent.');
  for (const [id, receipt] of Object.entries(logs)) {
    if (Object.hasOwn(priorLogs, id)) continue;
    const record = previous.archive?.find((entry) => entry.id === id);
    requireThat(
      admin && previous.allocationFolderId && record && previous.visibility?.[record.date] === true &&
        receipt?.by === user.email && typeof receipt.file === 'string' &&
        /^[a-zA-Z0-9_-]{5,200}$/.test(receipt.file) &&
        Number.isFinite(Date.parse(receipt.at)) && new Date(receipt.at).toISOString() === receipt.at,
      'Invalid allocation Drive receipt.',
    );
  }
}
export function validate(next, previous = {}, user, periodStarts, project = day => day, issued, appliedDate) {
  requireThat(
    appliedDate!==undefined || user.role === 'admin' ||
      user.role === 'power' ||
      Object.keys(previous.onDuty || {}).some((d) => canPublish(user, previous, d)),
    'Only roster editors can save.',
  );
  requireThat(
    user.role === 'admin' ||
      (same(next.policy, previous.policy) && same(next.quotaSettings, previous.quotaSettings)),
    'Only administrators can change business rules and R calculations.',
  );
  requestChanges(next, previous, user);
  if (next.policy !== undefined) {
    requireThat(next.policy?.schemaVersion === 1, 'Invalid policy.');
    validatePolicy(next.policy);
  }
  visibility(next, previous, user);
  const { days, runs, published } = next,
    prior = previous.days || {},
    history = previous.runs || [];
  requireThat(
    Array.isArray(runs) && days && published && !Array.isArray(days) && !Array.isArray(published),
    'Invalid roster.',
  );
  requireThat(
    Object.keys(prior).every((date) => Object.hasOwn(days, date)),
    'Saved days cannot be removed.',
  );
  requireThat(
    runs.length >= history.length &&
      runs.length <= history.length + 1 &&
      history.every((r, i) => same(r, runs[i])),
    'Run records cannot be overwritten.',
  );
  const drive = next.drive || {},
    saved = previous.drive || {};
  requireThat(
    !Array.isArray(drive) &&
      typeof drive === 'object' &&
      Object.entries(saved).every(([id, r]) => same(r, drive[id])),
    'Drive receipts are permanent.',
  );
  for (const [id, r] of Object.entries(drive)) {
    if (Object.hasOwn(saved, id)) continue;
    requireThat(
      user.role === 'admin' &&
        history.some((run) => run.id === id) &&
        r.by === user.email &&
        /^[a-zA-Z0-9_-]{5,200}$/.test(r.file) &&
        new Date(r.at).toISOString() === r.at,
      'Invalid Drive receipt.',
    );
  }
  const added = runs[history.length];
  if (added) {
    requireThat(
      /^[a-f0-9-]{36}$/.test(added.id) &&
        !history.some((r) => r.id === added.id) &&
        ['auto', 'fill-only'].includes(added.mode) &&
        new Date(added.at).toISOString() === added.at &&
        canPublish(user, previous, added.date) &&
        prior[added.date],
      'Invalid new run.',
    );
    requireThat(issued?.date !== added.date || issued.times?.length !== 0,
      'Check the previous publication. Its saved bell times are incomplete.');
    const locks = lockStarts(added.date,periodStarts,issued);
    const result = run(project(freezeStarted(prior[added.date],locks)), added.id, added.mode, added.at, date=>{
      if (!Object.hasOwn(previous.published || {},date)) return;
      return canPublish(user,previous,date) || previous.visibility?.[date] === true
        ? publishedCounts(previous.published[date]) : null;
    });
    requireThat(
      same(result.report, added) && same(storedDay(result.day), days[added.date]),
      'Run does not match these saved inputs.',
    );
  }
  for (const [date, day] of Object.entries(days)) {
    if (same(prior[date], day)) continue;
    requireThat(
      (appliedDate===date || canPublish(user, previous, date)) && day.date === date && Array.isArray(day.assignments),
      'Editing this date requires the on duty SMC or an administrator.',
    );
    // Date-specific activations close at midnight in Singapore. Keep
    // unrelated corrections available, including on historical rosters.
    if (date < new Date(Date.now()+28800000).toISOString().slice(0,10)) {
      const active=rows=>(rows || []).filter(p=>p.group==='Daily ad hoc')
        .map(p=>[p.id,p.name,p.available]).sort(([a],[b])=>a.localeCompare(b));
      requireThat(same(active(prior[date]?.staff),active(day.staff)),
        'Ad hoc entries on a past date are read only.');
    }
    if (user.role !== 'admin') {
      for (const key of ['formClasses','verified','schoolDay'])
        requireThat(same(day[key],prior[date]?.[key]),'Reload the verified school timetable before editing duties.');
      // Weekly R can be adjusted for this date. Imported opening balances
      // follow the permanent staff ID, including through a spreadsheet edit.
      const balances = rows => new Map(rows.map(p =>
        [p.id, ['given','entitlement','annual'].map(key => p[key] ?? '')]));
      const old = balances(prior[date]?.staff || []), proposed = balances(day.staff);
      const blank = ['', '', ''];
      for (const id of new Set([...old.keys(), ...proposed.keys()]))
        requireThat(same(old.get(id) ?? blank, proposed.get(id) ?? blank),
          'Only administrators can change opening balances.');
    }
    requireThat(
      user.role === 'admin' ||
        same(day.policy, prior[date]?.policy || previous.policy || defaultPolicy()),
      'Only administrators can edit business rules.',
    );
    requireThat(same(day.recess, prior[date] ? prior[date].recess : previous.recess),
      'Reload the recess rules for this date.');
    requireThat(appliedDate===date || same(day.staplerOrigins,prior[date]?.staplerOrigins),
      'Only STAPLER can record the original teaching periods.');
    guardRecessDecisions(day, prior[date]);
    requireThat(same(day.peerReservations, prior[date]?.peerReservations),
      'Peer requests changed. Reload the roster.');
    requireThat(same(day.manualBlank ?? [],prior[date]?.manualBlank ?? []) ||
      (appliedDate===date && (day.manualBlank ?? []).every(id=>prior[date]?.manualBlank?.includes(id))),
      'Change manual holds in Assign Relief.');
    const reasons = day.noCoverReasons ?? {};
    const skipped = day.manualNoCover ?? [];
    requireThat(Array.isArray(skipped) && Object.keys(reasons).length === skipped.length &&
      skipped.every(id => Object.hasOwn(reasons,id) && validReason(reasons[id]) && reasons[id].trim()),
      'Give each no relief decision a short reason without personal details.');
    if (added?.date !== date)
      for (const a of day.assignments) {
        requireThat(
          a.overrideReason === undefined ||
            (a.origin !== 'automatic' && validReason(a.overrideReason)),
          'Use a short staff visible reason without emails, phone numbers or line breaks.',
        );
        requireThat(a.protected === undefined || prior[date]?.assignments.some(prev=>same(prev,a) || (prev.protected && a.origin !== 'automatic' && a.demandId === prev.demandId)),
          'Cannot change protected status directly.');
        if (a.manualReceiptId!==undefined)
          requireThat(a.origin==='smc' && prior[date]?.assignments.some(prev=>same(prev,a)),
            'Only a completed duty edit can issue a manual receipt.');
        if (a.origin === 'peer') requireThat(prior[date]?.assignments.some(prev=>same(prev,a)),
          'Accept a peer request first.');
        if (a.origin === 'automatic') {
          requireThat(
            prior[date]?.assignments.some((prev) => same(prev, a)),
            'Use Auto relief to generate assignments.',
          );
        }
      }
    const before = prior[date];
    const saved = new Map((before?.assignments || []).map(a=>[a.demandId,a]));
    const current = new Map(day.assignments.map(a=>[a.demandId,a]));
    const pending='Resolve the pending colleague request before changing this lesson.';
    if (appliedDate!==date) for (const reservation of before?.peerReservations || [])
      for (const {demandId} of reservation.holds || [])
        requireThat(!skipped.includes(demandId) && same(saved.get(demandId),current.get(demandId)),pending);
    const state = schedule(day);
    guardPeerCover(before,state,appliedDate===date);
    const conflict = 'The relief teacher reported an absence for this period. Choose another teacher.';
    for (const a of state.assignments) {
      const retained=same(saved.get(a.demandId),current.get(a.demandId));
      // Keep earlier records readable. New combinations and changes to
      // the colleague's lesson need an eligible occupied period.
      if (a.charge===0) {
        const base=combineBase(day,a.staffId,a.period);
        if (!retained || !same(base,combineBase(before,a.staffId,a.period)))
          requireThat(combinableLesson(base),'Combine requires an active lesson. Choose a different period for a duty.');
      }
      if (retained) continue;
      requireThat(!before?.peerReservations?.some(r=>r.staffId===a.staffId &&
        r.periods.includes(a.period)),pending);
      requireThat(!excludedFromRelief(project(day),a.staffId,a.period) &&
        (!before || !excludedFromRelief(project(before),a.staffId)),
        'This teacher is not eligible for relief. Refresh Roster and choose another teacher.');
      requireThat(!reportedConflict(project(day),a.staffId,a.period) &&
        (!before || !reportedConflict(project(before),a.staffId,a.period)), conflict);
    }
    // Release a conflicting future peer commitment explicitly. Never
    // replace it with a different teacher in the same save.
    let previousState;
    for (const a of saved.values()) if (a.origin === 'peer' && !same(a,current.get(a.demandId))) {
      previousState ??= schedule(freezeStarted(before,lockStarts(date,periodStarts,issued)));
      const {period} = previousState.assignments.find(row=>row.demandId === a.demandId);
      requireThat(!current.has(a.demandId) && !skipped.includes(a.demandId) &&
        !previousState.startedPeriods.includes(period) &&
        (appliedDate===date || reportedConflict(project(before),a.staffId,period) || excludedFromRelief(project(before),a.staffId)),
      'Resolve peer cover first.');
    }
    // A client cannot manufacture a legacy assignment by adding its ID to
    // the list that schedule uses to preserve earlier decisions.
    for (const d of state.demands) if (d.retainedOnly) {
      const was = prior[date];
      const assignment = day.assignments.find(a => a.demandId === d.id);
      requireThat(assignment
        ? was?.assignments.some(a => same(a,assignment))
        : was?.manualNoCover?.includes(d.id) || was?.manualBlank?.includes(d.id),
      'No matching timetable teacher for this date. Release any old cover first.');
    }
  }
  const archive = next.archive || [],
    old = previous.archive || [];
  requireThat(
    Array.isArray(archive) &&
      archive.length >= old.length &&
      archive.length <= old.length + 1 &&
      old.every((row, i) => same(row, archive[i])),
    'Publication history cannot change.',
  );
  const latest = archive[old.length];
  if (latest) {
    requireThat(
      /^[a-f0-9-]{36}$/.test(latest.id) &&
        !old.some((v) => v.id === latest.id) &&
        (latest.noticeMode === undefined || (['quiet','changed','all'].includes(latest.noticeMode) &&
          next.visibility?.[latest.date] === true)) &&
        new Date(latest.at).toISOString() === latest.at &&
        canPublish(user, previous, latest.date) &&
        days[latest.date] &&
        same(display(days[latest.date]), latest.rows) &&
        same(latest.rows, published[latest.date]),
      'Invalid archive snapshot.',
    );
    const releasing=days[latest.date];
    for (const row of latest.rows) if (row.charge===0 && row.coverStaffId)
      requireThat(combinableLesson(combineBase(releasing,row.coverStaffId,row.period)),
        'Review combined lessons in Assign Relief before publishing.');
  }
  requireThat(
    Object.keys(previous.published || {}).every((d) => Object.hasOwn(published, d)),
    'Cannot delete published records.',
  );
  for (const [date, rows] of Object.entries(published)) {
    if (latest?.date === date || (next.visibility?.[date] === true && previous.visibility?.[date] !== true)) {
      requireThat(!rows.some(r => r.id?.endsWith(':shared') && !physicalVenue(r.venue)),
        'Release earlier shared cover with an unclear venue in Assign Relief and publish a corrected roster.');
      // Revealing a prior publication is a new release. Check its original
      // providers even if an editor has since changed the draft staff list.
      const day = days[date] || {date,staff:[]};
      const staff = new Map(day.staff.map(p=>[p.id,p]));
      for (const row of rows) if (row.coverStaffId && !staff.has(row.coverStaffId))
        staff.set(row.coverStaffId,{id:row.coverStaffId,name:row.cover});
      const candidate = {...day,staff:[...staff.values()]};
      const released = project(candidate,rows);
      // Older clock-based reports must still exclude a teacher if the
      // retained publication hours overlap but today's timetable does not.
      const hours = receiptStarts(date,periodStarts,issued);
      const retained = issued?.date === date && issued.times?.length &&
        (latest?.date !== date || keepIssuedHours(issued,periodStarts));
      const checked = retained ? project(candidate,rows,hours) : released;
      const priorVisible = previous.visibility?.[date] === true && previous.published?.[date];
      requireThat(rows.every(row=>(!reportedConflict(released,row.coverStaffId,row.period) &&
        !reportedConflict(checked,row.coverStaffId,row.period)) ||
        sameVisibleStartedRow(date,row,priorVisible,hours)),
        'A relief teacher reported an absence. Resolve conflicting cover before publishing.');
      const ineligible=rows.find(row=>excludedFromRelief(released,row.coverStaffId,row.period) &&
        !sameVisibleStartedRow(date,row,priorVisible,hours));
      requireThat(!ineligible,ineligible?.origin==='peer' ?
        'A teacher is no longer eligible for relief. Review the peer agreement in Assign Relief before publishing.' :
        'A teacher is no longer eligible for relief. Review the affected duties before publishing.');
    }
    if (same(previous.published?.[date], rows)) continue;
    requireThat(
      latest?.date === date && days[date] && same(display(days[date]), rows),
      'Invalid publication.',
    );
  }
}

