import { summarySlot } from '../public/duty-summary-times.js';
import { directions } from '../public/roster-notices.js';
import { uuid } from './classes.mjs';
import { configuredSchoolDay } from './suite-roster-days.mjs';
// Pure notification planning. No provider calls, writes or tokens generated here.
// Timing follows shared/roster-operations.js and the V1 final run split.
import { display, schedule, inspectCapacity, periods } from '../public/suite-roster-policy.js';

const minute = 60000;
// V0.9 baseline fixture P0=07:00, P1=07:30. Configured day times win.
export const defaultPeriodStarts = Object.freeze(
  Object.fromEntries(
    Array.from({ length: 17 }, (_, p) => [
      p,
      String(7 + Math.floor(p / 2)).padStart(2, '0') + ':' + (p % 2 ? '30' : '00'),
    ]),
  ),
);
const local = (now) => new Date(now + 480 * minute).toISOString();
const dayStart = (date) => Date.parse(date + 'T00:00:00+08:00');
const clean = (value) =>
  String(value ?? '')
    .replace(/[\s\u0000-\u001f]+/gu, ' ')
    .trim();
const email = (value) => clean(value).toLowerCase();
// Decide before normalization. Even whitespace-heavy long notes must never
// cross into a provider field, a preview, or a queue payload as an excerpt.
export const instructionForNotice = value =>
  typeof value === 'string' && value.length > 750 && value.trim()
    ? 'Sign in to My Relief Duties to read the full lesson instructions.'
    : clean(value);
const rosterUrl = 'https://gsis.gsps.edu.sg/v2/roster/';
export function currentDutiesLink(date,publication) {
  const url = new URL(rosterUrl);
  url.searchParams.set('date',date);
  url.searchParams.set('publication',publication);
  url.hash = 'Duties';
  return url.href;
}
const dateText = (date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Singapore',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dayStart(date));
const minutes = (now, start) => Math.ceil((start - now) / minute);
const startMinutes = (raw) => {
  if (Number.isInteger(raw) && raw >= 0 && raw < 1440) return raw;
  if (typeof raw === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw))
    return Number(raw.slice(0, 2)) * 60 + Number(raw.slice(3));
  return null;
};
export function startFor(r, date, starts) {
  const n = startMinutes(
    starts?.[r.period] ??
      starts?.['P' + r.period] ??
      r.startMinutes ??
      r.timeStart ??
      defaultPeriodStarts[r.period],
  );
  return n === null ? null : dayStart(date) + n * minute;
}
const time = (at) => local(at).slice(11, 16);
const sorted = (rows) =>
  rows.slice().sort((a, b) => a.period - b.period || String(a.id).localeCompare(String(b.id)));
function line(r, date, starts, includeTime = true) {
  const at = includeTime ? startFor(r, date, starts) : null;
  return clean(
    [
      'P' + r.period,
      at === null ? '' : time(at),
      r.subject,
      r.className,
      r.venue && 'at ' + r.venue,
    ]
      .filter(Boolean)
      .join(' '),
  );
}
function summary(values) {
  const text = values.map(clean).filter(Boolean).join(' · ');
  if (text.length <= 750) return text;
  return text.slice(0, 710) + '… See Roster for the full list.';
}
// A renamed teacher or an operational note does not change an assignment.
// A new class, period, subject, venue or teacher does. Bell changes are
// compared separately so they never masquerade as a cancelled lesson.
export const rowKey = (r) =>
  JSON.stringify([r.period, r.subject, r.className, r.venue || '', r.coverStaffId]);
const keyFor = (...parts) => parts.map((x) => encodeURIComponent(String(x))).join(':');
// The existing queue key binds a scheduled message to one teacher, period
// and release. Reuse it for pre-upgrade jobs without rewriting the queue.
export function reminderPeriod(job) {
  const kind = job.ruleKey === 'relief_reminder' ? 'reminder'
    : job.ruleKey === 'relief_unacknowledged' ? 'escalation' : '';
  if (!kind) return;
  const {date,dutyOrigin,ackStaffId,recipient} = job;
  const period = Number(job.key?.split(':')[2]?.split('%3A')[2]);
  if (!Number.isInteger(period) || period < 0 || period > 39) return null;
  const identity = [kind,dutyOrigin,period,ackStaffId].join(':');
  return job.key === keyFor('roster',date,identity,recipient.id) ? period : null;
}
// The report command appends new rows, edits in place and removes cancellations.
// Only a new report can trigger the information notice.
function addedLse(data, previous) {
  const rows = data.absenceCalendar, count = previous.absenceCalendar?.length || 0;
  if (!rows || rows.length <= count) return [];
  return rows.slice(count).filter(row => row.leaveSchoolEarly === true);
}
export function rosterChangeDates(data, previous, today) {
  const dates = new Set();
  for (const row of addedLse(data, previous)) if (row.date >= today) dates.add(row.date);
  const latest = new Map((data.archive || []).map((r) => [r.date, r.id]));
  const prior = new Map((previous.archive || []).map((r) => [r.date, r.id]));
  for (const date of Object.keys(data.days || {})) {
    if (
      date >= today &&
      (data.visibility?.[date] !== previous.visibility?.[date] ||
        latest.get(date) !== prior.get(date) ||
        JSON.stringify(data.days[date]) !== JSON.stringify(previous.days?.[date]))
    )
      dates.add(date);
  }
  return [...dates].sort();
}

function directoryRows(contacts) {
  return (
    contacts instanceof Map
      ? [...contacts].map(([id, p]) => ({ id, ...p }))
      : Array.isArray(contacts)
        ? contacts
        : Object.entries(contacts || {}).map(([id, p]) => ({ id, ...p })));
}
// An absent teacher needs one active Contacts identity, but no mobile.
// Mobile verification remains mandatory for every recipient.
export function lseTeacher(contacts, address) {
  const matches = directoryRows(contacts).filter(p => p && p.status !== 'Inactive' &&
    ![false, 'N'].includes(p.active) && email(p.email || p.emails?.gsps) === email(address));
  if (!address || matches.length !== 1) return null;
  const [person] = matches;
  const id = person.staffId || person.id, name = clean(person.ttbName || person.name || person.statutoryName);
  return id && name ? { id, name } : null;
}
export function noticeDirectory(contacts) {
  const records = directoryRows(contacts);
  const byStaff = new Map(),
    byEmail = new Map(),
    byMobile = new Map();
  const put = (map, k, r) => {
    if (k) map.set(k, map.has(k) ? null : r);
  };
  for (const p of records) {
    if (!p || p.status === 'Inactive' || [false, 'N'].includes(p.active)) continue;
    const id = p.staffId || p.id,
      mail = email(p.email || p.emails?.gsps);
    const phone = clean(p.mobile).replace(/[ +()-]/g, '');
    const mobile = /^[89]\d{7}$/.test(phone)
      ? '65' + phone
      : /^65[89]\d{7}$/.test(phone)
        ? phone
        : '';
    const r = {
      id: id || mail,
      email: mail,
      mobile,
      name: clean(p.ttbName || p.name || p.statutoryName),
    };
    put(byStaff, id, r);
    put(byEmail, mail, r);
    put(byMobile, mobile, r);
  }
  return (id, smc = false) => {
    const row = smc ? byEmail.get(email(id)) : byStaff.get(id);
    return row?.name && row.mobile && byMobile.get(row.mobile) === row ? row : null;
  };
}
// Keep login-only Roster links away from external daily relief staff.
// Their separate, mobile-gated links are issued manually on the duty date.
export function hasSchoolLogin(recipient,resolver) {
  return !!recipient && /^[-._a-z0-9]+@gsps\.edu\.sg$/.test(recipient.email) &&
    resolver(recipient.email,true)?.id === recipient.id;
}
export function privateDutyLink(fields) {
  return !!(fields?.private_timetable_url || fields?.private_published_duties_url || fields?.absent_teacher_contact);
}
export function externalDuty(day,recipient,resolver) {
  return !!recipient && !hasSchoolLogin(recipient,resolver) &&
    !!day?.staff?.some(p=>p.id===recipient.id && p.group==='Daily ad hoc');
}
export const accountWarning = 'Check the published account. Review Contacts and publish the duties again.';
export const privateDutyReason = assigned => assigned
  ? 'No unique school login. Share Private duties on the duty date.'
  : 'No unique school login. Contact the teacher privately about the cancellation.';

// Keep reports inside their operating window, including jobs queued by
// earlier releases. The final outcome is useful for the handover until 07:00.
export function reportDeadline({date,templateKey,key,dueAt,scheduledSummary}) {
  if (templateKey==='relief_evening' && Number.isFinite(dueAt)) {
    const start = dayStart(local(dueAt).slice(0,10));
    if (!scheduledSummary) return start+1290*minute;
    return Math.min(dueAt+30*minute,start+1440*minute);
  }
  if (templateKey==='relief_morning') return dayStart(date)+390*minute;
  if (key?.startsWith('roster:') && key.split(':')[2]==='final-outcome') return dayStart(date)+420*minute;
}

function context(o,resolve) {
  const {
    date,
    now = Date.now(),
    data = {},
    previous = {},
    baseUrl = rosterUrl,
    periodStarts,
    reminderMinutes = 20,
    escalationMinutes = 10,
    contacts,
  } = o;
  if (
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(now) ||
    !Number.isFinite(dayStart(date)) ||
    local(dayStart(date)).slice(0, 10) !== date
  )
    throw Error('Invalid roster notice date.');
  const today = local(now).slice(0, 10),
    clock = Math.floor((now - dayStart(today)) / minute);
  const start = dayStart(date),
    day = data.days?.[date];
  const starts = periodStarts?.[date] || periodStarts || day?.periodStarts || {};
  const resolver = resolve ?? noticeDirectory(contacts),
    jobs = [],
    used = new Set();
  const onDuty = [...new Set((data.onDuty?.[date] || []).map(email))];
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Error('A secure Roster URL is required.');
  url.searchParams.set('date', date);
  const records = (data.archive || []).filter((x) => x.date === date);
  if (records.length && data.visibility?.[date])
    url.searchParams.set('publication', records.at(-1).id);
  const link = url.href;
  const emit = (templateKey, id, detail, identity, options = {}) => {
    const recipient = resolver(id, options.smc);
    if (!recipient) {
      o.onBlocked?.({
        date,
        templateKey,
        ...(options.ruleKey ? { ruleKey: options.ruleKey } : {}),
        id,
        reason: 'Missing, inactive or ambiguous contact or mobile.',
      });
      return;
    }
    if (privateDutyLink(detail)) {
      const assigned = templateKey==='stapler_timetable' || data.published?.[date]?.some(row=>row.coverStaffId===recipient.id);
      const external = externalDuty(day,recipient,resolver) &&
        (!o.audience || o.audience.canUsePrivateLink(recipient.id,assigned));
      const reason = external ? privateDutyReason(assigned)
        : o.audience && !o.audience.canNotifyDuty(recipient.id,assigned) ? accountWarning : '';
      if (reason) {
        o.onBlocked?.({date,templateKey,id,ruleKey:options.ruleKey,privateDuty:true,reason});
        return;
      }
    }
    const key = keyFor('roster', date, identity, recipient.id);
    if (used.has(key)) return;
    const quiet = clock >= 1290 || clock < 345;
    const dueAt =
      quiet && !options.summaryState && !options.urgent && !options.lse?.reportId
        ? dayStart(today) + (clock >= 1290 ? 1440 + 345 : 345) * minute
        : now;
    const scheduledSummary = !!options.summaryState && !!o.smcSummaryTimes;
    const deadline = reportDeadline({date,templateKey,key,dueAt,scheduledSummary});
    const expiresAt = scheduledSummary ? Math.min(deadline,dueAt+30*minute) :
      options.expiresAt ?? deadline ?? start + 1440 * minute;
    if (expiresAt <= dueAt) return;
    used.add(key);
    const fields = {
      ...(options.smc ? { duty_smc_name: recipient.name } : { recipient_name: recipient.name }),
      duty_date: dateText(date),
      ...detail,
    };
    jobs.push({
      key,
      templateKey,
      date,
      recipient,
      fields,
      dueAt,
      expiresAt,
      urgent: !!options.urgent,
      ...(options.summaryState && {summaryState:options.summaryState}),
      ...(scheduledSummary && {scheduledSummary}),
      ...(options.lse ? { lse: options.lse } : {}),

      ...(options.ruleKey ? { ruleKey: options.ruleKey } : {}),
      ...(options.timingUpdate ? {timingUpdate:true} : {}),
      ...(options.ackStaffId
        ? { ackStaffId: options.ackStaffId, dutyOrigin: options.dutyOrigin }
        : {}),
    });
  };
  const smc = (templateKey, detail, identity, options = {}) => {
    if (!onDuty.length) o.onBlocked?.({ date, templateKey, reason: 'No duty SMC scheduled.' });
    for (const id of onDuty) emit(templateKey, id, detail, identity, { ...options, smc: true });
  };
  return {
    date,
    now,
    data,
    previous,
    today,
    clock,
    start,
    day,
    starts,
    reminderMinutes,
    escalationMinutes,
    jobs,
    emit,
    smc,
    link,
    onDuty,
    resolver,
    records,
    latest: records.at(-1),
  };
}

function publication(c, o) {
  const { date, now, data, previous, emit, latest, link, records } = c;
  const starts = o.dutyStarts || c.starts;
  if (!data.visibility?.[date] || !latest || !data.published?.[date]) return;
  const previousRecord = records.at(-2);
  const old = o.mode === 'resend' ? [] : previous.published?.[date] || previousRecord?.rows || [];
  const rows = data.published[date];
  const ids = new Set([...rows, ...old].map((r) => r.coverStaffId).filter(Boolean));
  // A combined notice takes the place of the relief message, even when
  // the teacher has no relief periods. The approved wording says today.
  if (c.today===date) for (const [id,detail] of o.timetableNotices || []) {
    ids.delete(id);
    if (detail) emit('stapler_timetable',id,{change_details:detail,
      private_timetable_url:currentDutiesLink(date,latest.id)},'publication:'+latest.id,{urgent:true});
  }
  for (const id of ids) {
    const before = sorted(old.filter((r) => r.coverStaffId === id));
    const after = sorted(rows.filter((r) => r.coverStaffId === id));
    const removed = before.filter((r) => !after.some((b) => rowKey(b) === rowKey(r)));
    const added = after.filter((r) => !before.some((b) => rowKey(b) === rowKey(r)));
    const updates = o.timingChanges?.get(id) || [];
    if (!removed.length && !added.length && !updates.length) {
      if (!o.includeUnchanged?.has(id)) continue;
      added.push(...after);
    }
    const first = added
      .map((r) => startFor(r, date, starts))
      .filter((at) => at > now)
      .sort((a, b) => a - b)[0];
    const changed = removed.length > 0 || updates.length > 0;
    const peer = removed.some((r) => r.origin === 'peer');
    const urgent = !changed && first > now && minutes(now, first) <= c.reminderMinutes;
    const text = summary([
      ...removed.map((r) => 'Cancelled ' + line(r, date, o.priorStarts || starts)),
      ...added.map((r) => (changed ? 'Added ' : '') + line(r, date, starts)),
      ...(peer ? after.filter(r=>!added.includes(r) && !updates.some(change=>change.period===r.period))
        .map(r=>'Still assigned '+line(r,date,starts)) : []),
      ...updates.map(change => line(after.find(row=>row.period===change.period),date,starts,false) +
        ' · Earlier ' + (change.before || 'time unverified') + ' · Now ' + change.after),
    ]);
    const key = peer
      ? 'mutual_override'
      : changed
        ? 'relief_updated'
        : urgent
          ? 'relief_urgent'
          : 'relief_assignment';
    const fields = peer
      ? { change_details: text, private_published_duties_url: link }
      : {
          private_timetable_url: link,
          ...(changed
            ? { changed_or_cancelled_duties: text }
            : urgent
              ? { minutes_remaining: minutes(now, first), lesson_period_start_venue: text }
              : { lessons_periods_venues: text }),
        };
    emit(key, id, fields, 'publication:' + latest.id, {
      urgent: true,
      timingUpdate:updates.length > 0,
      expiresAt: urgent ? first : undefined,
    });
  }
}
// A duty update belongs to the current visible teacher only. Use the
// assignment update template because SMC directions have no absent sender.
export function directionNotices(options, rules, priorRules) {
  if (!rules.length && !priorRules.length) return [];
  const { date, data, previous, starts, emit, latest, link, jobs, now } = context(options);
  if (!latest || !data.visibility?.[date] ||
      previous.archive?.some(record => record.id === latest.id)) return [];
  const prior = new Map((previous.published?.[date] || []).map(r => [rowKey(r), r]));
  const changes = new Map();
  for (const row of data.published?.[date] || []) {
    const start = startFor(row, date, options.dutyStarts || starts);
    if (!row.coverStaffId || start === null || start <= now) continue;
    const old = prior.get(rowKey(row));
    const before = old ? directions(priorRules, old) : [];
    const after = directions(rules, row);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (!changes.has(row.coverStaffId)) changes.set(row.coverStaffId, []);
    changes.get(row.coverStaffId).push({ row, start, after });
  }
  for (const [staff, entries] of changes) {
    const detail = entries.map(({ row, after }) =>
      'P' + row.period + ' ' + row.className + ' · ' +
      (after.length ? 'SMC · ' + after.join(' · ') : 'Earlier SMC directions withdrawn.'));
    emit('relief_updated', staff, {
      changed_or_cancelled_duties: summary(detail),
      private_timetable_url: link,
    }, 'directions:' + latest.id, {
      ruleKey: 'conditional_relief_instruction',
      expiresAt: Math.min(...entries.map(e => e.start)),
    });
  }
  return jobs;
}

function currentDay(c) {
  if (!c.day) return { rows: [], health: 'No roster saved.' };
  const s = schedule(c.day),
    rows = display(c.day, s);
  const active = rows.filter(
    (r) =>
      !s.startedPeriods.includes(r.period) &&
      (startFor(r, c.date, c.starts) ?? Number.MAX_SAFE_INTEGER) > c.now,
  );
  const open = active.filter((r) => !r.cover && r.origin !== 'No relief');
  const capacity = inspectCapacity(s, c.day.policy, [...new Set(active.map((r) => r.period))]);
  const low = capacity.periods.filter((p) => p.green.length <= 2);
  const health = !capacity.usable
    ? 'Capacity not verified. Check weekly R.'
    : low.length
      ? 'Eligible choices by period: ' +
        summary(low.map((x) => 'P' + x.period + ' = ' + x.green.length))
      : 'No low capacity periods.';
  const totals =
    new Set(c.day.absences.map((a) => a.staff)).size +
    ' absent. ' +
    rows.filter((r) => r.cover).length +
    ' covered. ' +
    open.length +
    ' still need cover.';
  return { rows, demands:s.demands, health, totals, open, low: capacity.usable ? low : [] };
}
function reportedLse(c, options) {
  if (c.date < c.today) return;
  for (const row of addedLse(c.data, c.previous)) {
    if (row.date !== c.date) continue;
    const teacher = lseTeacher(options.contacts, row.email);
    if (!teacher) {
      options.onBlocked?.({ date:c.date, templateKey:'lse_notice', reason:'Check the teacher in Contacts.' });
      continue;
    }
    c.smc('lse_notice', { absent_teacher_name: teacher.name }, 'lse:' + teacher.id,
      { lse: { reportId:row.id, staffId:teacher.id } });
  }
}
function rosterChange(c) {
  const { day, previous, date, now, start, today, clock, smc, link, starts } = c;
  if (!day || date < today) return;
  const before = previous.days?.[date];
  const alerts = [];
  const oldAbsences = new Map((before?.absences || []).map((a) => [a.id, a]));
  for (const a of day.absences) {
    const old = oldAbsences.get(a.id);
    const staff = day.staff.find((p) => p.id === a.staff);
    if (old?.staff === a.staff && old.periods === a.periods && old.typeId === a.typeId) continue;
    if (a.typeId === 'lse') {
      // Calendar reports use their first save, even if no timetable exists.
      // A later confirmation must never trigger a second notice or an emergency.
      if (!old && staff && !a.lseReportId)
        smc('lse_notice', { absent_teacher_name: staff.name }, 'lse:' + a.staff,
          { lse: { absenceId:a.id, staffId:a.staff } });
      continue;
    }
    if (date !== today) continue;
    const published = !!previous.published?.[date];
    const emergency = !old && published && clock < 840;
    const started = periods(a.periods).some((period) => startFor({ period }, date, starts) <= now);
    if (!emergency && ((!old && published) || !((clock >= 390 && clock <= 450) || started)))
      continue;
    if (old)
      smc(
        'smc_attention',
        {
          attention_details:
            'Absence periods changed for ' +
            clean(staff?.name) +
            '. Review cover for P' +
            a.periods +
            '.',
          roster_status_url: link,
        },
        'absence-edit:' + a.id + ':' + a.staff + ':' + a.periods,
      );
    else alerts.push(a);
  }
  if (alerts.length)
    smc(
      'absence_update',
      {
        new_absence_count: alerts.length,
        additional_periods_allocation_summary:
          summary(
            alerts.map((a) => day.staff.find((p) => p.id === a.staff)?.name + ' P' + a.periods),
          ) + ' needs review.',
        roster_plan_url: link,
      },
      'absences:' +
        alerts
          .map((a) => a.id)
          .sort()
          .join(','),
      { urgent: !!previous.published?.[date], expiresAt: start + 840 * minute },
    );
  if (date !== today || JSON.stringify(day) === JSON.stringify(before)) return;
  const state = currentDay(c);
  if (!state.open.length && !state.low.length) return;
  const baseline = before ? currentDay({ ...c, day: before }) : { open: [], low: [] };
  const newLow = state.low.filter(
    (x) => !baseline.low.some((y) => y.period === x.period && y.green.length <= x.green.length),
  );
  const newOpen = state.open.filter((x) => !baseline.open.some((y) => y.id === x.id));
  if (newLow.length || newOpen.length) {
    smc(
      'capacity_warning',
      {
        capacity_details: state.totals,
        relief_health_summary: state.health,
        roster_plan_url: link,
      },
      'capacity:' +
        newLow.map((x) => x.period + '=' + x.green.length).join(',') +
        ':' +
        newOpen
          .map((r) => r.id)
          .sort()
          .join(','),
    );
  }
}
// Classic evening preparation targets tomorrow in Singapore. Do not jump
// over a closure or use the next record found in an incomplete calendar.
export function eveningTarget(now, times) {
  return summarySlot('relief_evening',now,times) ? local(now+86400000).slice(0,10) : null;
}

function scheduled(c, o) {
  const { data, date, day, now, today, clock, latest, start, link, starts, smc, emit } = c;
  const { reminderMinutes, escalationMinutes } = c;
  if (o.schoolDay === false) return;
  if (!day) return;
  if (day && date === today && latest && data.visibility?.[date] === true) {
    const ack = (o.acknowledgements || data.acknowledgements || {})[latest.id] || {};
    for (const row of data.published[date] || []) {
      const id = row.coverStaffId;
      if (
        !id ||
        ack[id] === true ||
        Number.isFinite(ack[id]) ||
        Number.isFinite(Date.parse(ack[id]))
      )
        continue;
      const bells = o.dutyStarts || starts;
      const at = startFor(row, date, bells);
      if (
        at === null ||
        at <= now ||
        at - now > Math.max(reminderMinutes, escalationMinutes) * minute
      )
        continue;
      const basis = o.origins?.get(id) || latest;
      if (basis.held && basis.hours.some(item=>item.period===row.period)) continue;
      const origin = basis.inherited?.[row.period] || basis;
      if (origin.acknowledged) continue;
      const left = minutes(now, at),
        detail = line(row, date, bells),
        identity = origin.id + ':' + row.period + ':' + id;
      // Keep one deduplication key across the normal and urgent windows.
      // The first publication itself may already have been an urgent alert.
      // Approved fixed templates say "20 minutes" and "10 minutes" literally.
      // Other times need the dynamic template under the same reminder setting.
      if (left <= reminderMinutes && Date.parse(origin.reviewedAt || origin.at) < at - reminderMinutes * minute)
        emit(
          left === 20 ? 'relief_reminder' : 'relief_urgent',
          id,
          {
            private_timetable_url: link,
            ...(left === 20
              ? { lesson_period_time_venue: detail }
              : { lesson_period_start_venue: detail, minutes_remaining: left }),
          },
          'reminder:' + identity,
          { expiresAt: at, ackStaffId: id, dutyOrigin: origin.id, ruleKey: 'relief_reminder' },
        );
      if (left <= escalationMinutes)
        smc(
          left === 10 ? 'relief_unacknowledged' : 'relief_urgent_smc',
          {
            assigned_teacher_name: row.cover,
            lesson_period_start_venue: detail,
            roster_status_url: link,
            ...(left !== 10 ? { minutes_remaining: left } : {}),
          },
          'escalation:' + identity,
          {
            expiresAt: at,
            ackStaffId: id,
            dutyOrigin: origin.id,
            ruleKey: 'relief_unacknowledged',
          },
        );
    }
  }
  // Published duties above still require acknowledgement if the working
  // timetable changes. Routine summaries require a current teaching day.
  if (day.verified===false || !configuredSchoolDay(day)) return;
  if (date === today && clock === 390) {
    const final = (data.runs || []).some(
      (r) =>
        r.date === date &&
        Date.parse(r.at) >= start + 389 * minute &&
        Date.parse(r.at) < start + 390 * minute,
    );
    const state = currentDay(c);
    if (!final)
      smc(
        'smc_attention',
        {
          attention_details: 'The 06:29 allocation has not completed. Check the latest draft.',
          roster_status_url: link,
        },
        'final-outcome',
      );
    else if (state.open.length)
      smc(
        'relief_manual_review',
        {
          uncovered_periods_summary: summary(state.open.map((r) => line(r, date, starts))),
          roster_plan_url: link,
        },
        'final-outcome',
      );
    else
      smc(
        'relief_final',
        {
          allocation_summary: state.totals,
          relief_health_summary: state.health,
          roster_plan_url: link,
        },
        'final-outcome',
      );
    return;
  }
  const evening = date===eveningTarget(now,o.smcSummaryTimes) && (!o.nextSchoolDay || date===o.nextSchoolDay);
  const morning = date === today && summarySlot('relief_morning',now,o.smcSummaryTimes);
  if (!evening && !morning) return;
  const { totals, health,rows,demands } = currentDay(c);
  const peers=rows.filter(row=>row.origin==='peer' || row.origin==='mutual');
  const manual=rows.filter(row=>row.origin==='manual' || row.origin==='smc');
  const issued=data.visibility?.[date] && data.published?.[date];
  const choices=items=>JSON.stringify(items.map(row=>[rowKey(row),row.origin,row.charge]).map(a=>JSON.stringify(a)).sort());
  const visibility=!issued ? 'Draft' : choices(issued)===choices(rows) ? 'Published cover' : 'Draft changes';
  const report = [visibility+' at '+local(now).slice(11,16)+' SGT.',totals,peers.length && 'Peer cover '+peers.length+'.',
    manual.length && 'Manual cover '+manual.length+'.'].filter(Boolean).join(' ');
  // Identical totals do not mean the same officer decision. Ignore row
  // order, notes, edits to display names and unrelated Roster revisions.
  const absent=new Map();
  for (const row of day.absences) {
    if (!absent.has(row.staff)) absent.set(row.staff,new Set());
    for (const p of periods(row.periods)) absent.get(row.staff).add(p);
  }
  const summaryState=JSON.stringify([visibility,totals,health,
    [...absent].map(([id,set])=>JSON.stringify([id,[...set].sort((a,b)=>a-b)])).sort(),
    rows.map((row,i)=>JSON.stringify([rowKey(row),row.origin,row.charge,startFor(row,date,starts),
      [...demands[i].absentStaffIds].sort()])).sort(),
  ]);
  const key = (evening ? 'evening' : 'morning') + ':' + totals + ':' + health;
  if (evening)
    smc(
      'relief_evening',
      {
        absence_allocation_uncovered_summary: report + ' ' + health,
        roster_plan_url: link,
      },
      key,
      {summaryState},
    );
  else
    smc(
      'relief_morning',
      {
        overnight_absence_allocation_summary: report,
        relief_health_summary: health,
        roster_plan_url: link,
      },
      key,
      {summaryState},
    );
}

// Additional V1 event contracts. Callers must supply a trusted domain event
// (including its validated recipient or approved reviewers). Never infer
// instructions, phone numbers or forwards from a private absence note.
function eventNotice(c, o) {
  const { event: e } = o;
  if (!e || !e.id || !e.type) throw Error('A named, persistent event is required.');
  const { emit, smc, link, date, data, latest, starts, resolver } = c;
  const key = 'event:' + e.type + ':' + e.id;
  const text = (field) => {
    const v = field === 'instruction' ? instructionForNotice(e[field]) : clean(e[field]);
    if (!v || v.length > 750) throw Error('Check WhatsApp event field ' + field + '.');
    return v;
  };
  const privateLink = () => {
    const token = text('linkToken');
    if (!/^[a-zA-Z0-9._~-]{1,256}$/.test(token)) throw Error('Invalid private event link.');
    const url = new URL(link);
    url.hash = token;
    // Only the authenticated incoming participant can open this request.
    // Old notices and events without a verified request ID keep their route.
    if (e.type === 'mutual_request' && uuid(e.id)) {
      url.searchParams.set('peerRequest',e.id);
      url.hash = 'myReliefDuties';
    }
    return { linkToken: token, private_approval_url: url.href };
  };
  const recipients = (fields, ids = [e.recipientId], extra = {}) => {
    for (const id of new Set(ids)) emit(e.type, id, fields, key, { urgent: true, ...extra });
  };
  switch (e.type) {
    case 'mutual_request':
    case 'absence_on_behalf_request': {
      if (e.status !== 'pending' || !Number.isFinite(e.expiresAt) || e.expiresAt <= c.now) return;
      const requester = resolver(e.requesterId);
      if (!requester)
        return o.onBlocked?.({
          date,
          templateKey: e.type,
          id: e.requesterId,
          reason: 'Check requesting teacher contact.',
        });
      const field = e.type === 'mutual_request' ? 'lessons_and_periods' : 'absence_details';
      recipients(
        { requesting_teacher_name: requester.name, [field]: text('summary'), ...privateLink() },
        [e.recipientId],
        { expiresAt: e.expiresAt },
      );
      break;
    }
    case 'contact_review':
      recipients(
        {
          request_date: dateText(date),
          contact_review_details: text('summary'),
          contacts_review_url: 'https://gsis.gsps.edu.sg/contacts/',
        },
        e.reviewerIds || [],
      );
      break;
    case 'conditional_relief_instruction': {
      if (!latest || latest.id !== e.publicationId || !data.visibility?.[date]) return;
      const row = latest.rows.find((r) => r.id === e.rowId);
      const teacher = resolver(e.absentStaffId);
      if (!teacher?.email)
        return o.onBlocked?.({
          date,
          templateKey: e.type,
          id: e.absentStaffId,
          reason: 'Check absent teacher contact.',
        });
      const demand = c.day && schedule(c.day).demands.find((d) => d.id === e.rowId);
      if (!row?.coverStaffId || !teacher || !demand?.absentStaffIds.includes(e.absentStaffId))
        return;
      const at = startFor(row, date, starts);
      if (at !== null && at <= c.now) return;
      recipients(
        {
          class: row.className,
          period_and_time:
            (e.rowIds || [row.id])
              .map((id) => 'P' + latest.rows.find((r) => r.id === id).period)
              .join(', ') + (at === null ? '' : ' · ' + time(at)),
          conditional_instruction: text('instruction'),
          absent_teacher_name: teacher.name,
          absent_teacher_contact: link + '#Duties',
        },
        [row.coverStaffId],
        { expiresAt: at ?? undefined },
      );
      break;
    }
    case 'urgent_forward': {
      const from = resolver(e.senderId);
      if (!from) return;
      for (const address of c.onDuty) {
        const target = resolver(address, true);
        if (target)
          emit(
            e.type,
            address,
            {
              recipient_name: target.name,
              sender_name: from.name,
              sender_contact: from.mobile,
              original_message: text('message'),
            },
            key,
            { smc: true, urgent: true },
          );
      }
      break;
    }
    case 'inbox_alert':
      if (e.menuResponse || e.forwarded || !e.senderId) return;
      smc(
        e.type,
        { sender_name: resolver(e.senderId)?.name || 'Unknown sender', roster_status_url: link },
        'inbox:' + e.senderId,
        { urgent: true },
      );
      break;
    case 'stapler_timetable':
      if (!data.visibility?.[date] || !latest || e.publicationId !== latest.id) return;
      recipients({ change_details: text('summary'), private_timetable_url: link });
      break;
    case 'stapler_request':
    case 'stapler_decision': {
      const requester = resolver(e.requesterId);
      if (!requester)
        return o.onBlocked?.({
          date,
          templateKey: e.type,
          id: e.requesterId,
          reason: 'Check requesting teacher contact.',
        });
      const ask = e.type === 'stapler_request';
      if (ask ? e.status !== 'pending' : !['approved', 'declined', 'rejected'].includes(e.status))
        return;
      recipients(
        {
          requesting_teacher_name: requester.name,
          roster_plan_url: link,
          ...(ask ? {} : { change_details: text('summary') }),
        },
        ask
          ? [e.sponsorId]
          : [e.requesterId, ...(e.sponsorId && e.sponsorId !== e.actorId ? [e.sponsorId] : [])],
      );
      break;
    }
    default:
      throw Error('No active roster trigger for this event.');
  }
}

export function rosterNotices(options,resolve) {
  const c = context(options,resolve),
    mode = options.mode || 'diff';
  if (mode === 'event') eventNotice(c, options);
  else if (['schedule', 'scheduled'].includes(mode)) scheduled(c, options);
  else if (['publish', 'published', 'resend'].includes(mode)) publication(c, options);
  else if (mode === 'diff') {
    if (
      !options.skipPublication && c.latest?.id &&
      (!c.previous.visibility?.[c.date] || !c.previous.archive?.some((r) => r.id === c.latest.id))
    )
      publication(c, options);

    reportedLse(c, options);
    rosterChange(c);
  } else throw Error('Unknown roster notification mode.');
  return c.jobs;
}
