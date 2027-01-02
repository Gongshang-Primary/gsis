import {subjectRules,subjectDecision} from './roster-subjects.js';
import {
  defaultPolicy,
  matches,
  blockKey,
  deriveDemands,
  inspectCapacity,
  runEngine,
  validatePolicy,
  PREFERENCES,
  ENGINE_VERSION,
} from './suite-roster-engine.js';
import { recordedCover } from './roster-daily-log.js';
import { decisionReview } from './roster-allocation-review.js';
import { membership, classNames, validMembership, lessonTextLimit, combinedLabelLimit, classListLimit } from './roster-membership.js';
import { lessonOrigins } from './roster-lesson-origin.js';
import { periods,reliefPeriods } from './roster-periods.js';
import { recessSlots, validateRecess } from './roster-rules.js';
export { periods };
export const groups = [
  'EO',
  'FAJT',
  'CAJT',
  'SRE',
  'Daily ad hoc',
  'HOD',
  'JnrKP',
  'TLs',
  'BT',
  'UT',
  '4/5',
  'Excluded',
];
export function emptyDay(date) {
  return {
    date,
    staff: [],
    lessons: [],
    absences: [],
    assignments: [],
    started: '',
    policy: defaultPolicy(),
  };
}
export function requireThat(ok, message) {
  if (!ok) throw Error(message);
}
const code = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,54}$/.test(v);
const textFits = (v,limit) => typeof v === 'string' && !!v.trim() && v.length <= limit && !/[\x00-\x1F]/.test(v);
const label = (v) => textFits(v,120);
const number = (v, max) =>
  v === '' || (v != null && /^\d+(\.\d+)?$/.test(String(v)) && +v >= 0 && +v <= max);
const titleKey = (s) => s.trim().toLowerCase();
const unique = (rows) =>
  new Set(rows.map((r) => r.id)).size === rows.length && rows.every((r) => code(r.id));
// An applied STAPLER day replaces its baseline. A teacher can need cover on
// that day without qualifying to give cover under the normal weekly rules.
export function timetableTeacher(day, staff) {
  return day.schoolDay !== false && staff.group !== 'Daily ad hoc' &&
    (staff.baseline !== false || day.staplerDate === day.date);
}
// Only intersect the published exclusions with identities on this date.
// This temporary projection must never replace the teacher's saved group.
export function withReliefExclusions(day,{blocked,datedOnly,defaults,collision,identityHolds}) {
  if (defaults) day={...day,reliefDefaults:defaults};
  const held=identityHolds?.[day.date];
  if ((!blocked?.size && !collision && !held) || !day.staff?.length) return day;
  const ids=day.staff.filter(p=>held?.includes(p.id) || collision?.(p) || blocked?.has(p.id) && !(datedOnly?.has(p.id) &&
    p.group==='Daily ad hoc' && p.baseline===false && p.available?.trim())).map(p=>p.id);
  return ids.length ? {...day,reliefExclusions:ids} : day;
}

const schoolPeriods=Array.from({length:17},(_,p)=>p);
// Managed timetable evidence is scoped to the read. An empty list means
// verification failed. Retain hand built and archived standalone rosters.
const regularStaff=p=>p.baseline!==false &&
  p.group!=='Daily ad hoc' && p.group!=='Excluded';

const needsEvidence=(day,p)=>regularStaff(p) && (day.reliefDefaults!==undefined || !p.available || p.approvedFor);
function defaultPeriods(day,p,evidence) {
  if (!evidence || evidence.group!==p.group || !regularStaff(p)) return [];
  const restrictions=day.policy.employmentRestrictedPeriods;
  const blocked=new Set([p.group,...(evidence.tags || [])].flatMap(tag=>restrictions[tag] || []));
  return schoolPeriods.filter(n=>!blocked.has(n) &&
    (evidence.lastPeriod==null || (n>0 && n<=evidence.lastPeriod)));
}

export function excludedFromRelief(day,id,period) {
  if (!id) return false;
  if (day.reliefExclusions?.includes(id)) return true;
  if (period!=null && !reliefPeriods(day.policy).includes(period)) return true;
  const person=day.staff?.find(p=>p.id===id);
  if (period!=null && person && needsEvidence(day,person)) {
    const proof=day.reliefDefaults?.find(row=>row.id===id);
    if (!defaultPeriods(day,person,proof).includes(period)) return true;
  }
  return !!person?.contactSupport || person?.active===false || person?.group==='Excluded' || (person?.group==='Daily ad hoc' &&
    period != null && !periods(person.available).includes(period));
}

export function snapshot(day, runId = 'preview') {
  const blocked=new Set(day.reliefExclusions);
  const defaults=new Map(day.reliefDefaults?.map(row=>[row.id,row]));
  const { staff, lessons, absences, date, policy } = day;
  const origin=lessonOrigins(day);
  requireThat(
    /^20\d\d-\d\d-\d\d$/.test(date) && new Date(date).toISOString().slice(0, 10) === date,
    'Invalid date.',
  );
  requireThat(
    staff.length <= 512 &&
      lessons.length <= 5000 &&
      absences.length <= 512 &&
      unique(staff) &&
      unique(lessons) &&
      unique(absences),
    'Invalid or duplicate records.',
  );
  validatePolicy(policy);
  const window=new Set(reliefPeriods(policy));
  requireThat(
    policy.layers.every((l) => Object.keys(l.continuity).every(key=>textFits(key,lessonTextLimit))),
    'Invalid continuity subjects.',
  );
  const staffIds = new Set(staff.map((r) => r.id));
  const occupied = new Map(staff.map((r) => [r.id, []]));
  const levels = new Map(staff.map((r) => [r.id, new Set()]));
  const resolveSubject=subjectRules(policy);
  const subjectKeys=new Map(staff.map(p=>[p.id,new Set()]));
  const timetable = [];
  const seen = new Set();
  const names = new Set();
  for (const l of lessons) {
    requireThat(
      (l.subject === '' || textFits(l.subject,lessonTextLimit)) &&
        (l.className === '' || textFits(l.className,combinedLabelLimit)) &&
        ((l.groupOnly === undefined && l.className.length<=classListLimit) || validMembership(l)) &&
        (l.venue === undefined || l.venue === '' || textFits(l.venue,lessonTextLimit)) &&
        Array.isArray(l.teachers) &&
        l.teachers.length &&
        l.teachers.every((id) => staffIds.has(id)),
      'Check lesson subject, class, venue and teachers.',
    );
    const groupName=membership(l)[1];
    const rule=resolveSubject(l);
    const taught = l.groupOnly ? [] : [...new Set(classNames(l).map(name =>
      Number(name.match(/^(?:P(?:ri(?:mary)?)?\s*)?([1-6])(?!\d)/i)?.[1]) || 0).filter(Boolean))];
    for (const period of periods(l.periods, false)) {
      if (l.suspended === true) continue;
      for (const id of l.teachers) {
        const key = id + ':' + period;
        requireThat(!seen.has(key), 'Teacher already timetabled in period ' + period + '.');
        seen.add(key);
        occupied.get(id).push({ period, subject: l.subject });
        if (rule.key) subjectKeys.get(id).add(rule.key);
        for (const level of taught) levels.get(id).add(level);
      }
      const lessonId=origin(l.id,period);
      timetable.push({
        id: lessonId + '_' + period,
        lessonId,
        subject: l.subject,
        classId: l.className,
        ...(groupName && {groupName}),
        venueId: l.venue || null,
        level: taught[0] || 0,
        levels: taught,
        ...(l.groupOnly ? {groupOnly:true} : {}),
        period,
        staffIds: l.teachers,
      });
    }
  }
  const unavail = absences.map((a) => {
    requireThat(staffIds.has(a.staff) && (!a.note || label(a.note)), 'Check absence teacher and note.');
    return { staffId: a.staff, periods: periods(a.periods, false) };
  });
  const absentPeriods = new Map(unavail.map((a) => [a.staffId, new Set()]));
  for (const u of unavail) for (const n of u.periods) absentPeriods.get(u.staffId).add(n);
  const people = staff.map((p) => {
    requireThat(
      label(p.name) &&
        !names.has(titleKey(p.name)) &&
        groups.includes(p.group) &&
        number(p.quota, 100) &&
        number(p.annual ?? '', 10000) &&
        number(p.given ?? '', 100000) &&
        number(p.entitlement ?? '', 100000) &&
        (p.baseline === undefined || typeof p.baseline === 'boolean'),
      'Check unique teacher name, group, weekly R and annual utilisation.',
    );
    names.add(titleKey(p.name));
    const adhoc = p.group === 'Daily ad hoc';
    requireThat(!adhoc || !occupied.get(p.id).length, 'Daily ad hoc staff cannot have baseline lessons.');
    requireThat(
      (p.employmentCapRequired === undefined || typeof p.employmentCapRequired === 'boolean') &&
        [p.actualWeeklyCap, p.actualWeeklyOccupied].every(v => v == null || (Number.isFinite(v) && v >= 0)),
      'Check weekly employment cap and workload.',
    );
    const active=!p.contactSupport && p.active!==false && !blocked.has(p.id);
    const match=defaults.get(p.id);
    const profile = {
      staffId: p.id,
      active,
      eo: active && p.group !== 'Excluded',
      dailyAdhoc: adhoc,
      adhocEligible: active && adhoc,
      hasBaseline: !adhoc && p.baseline !== false,
      employment: p.group,
      ...(match?.group===p.group && match.tags && {employmentTags:match.tags}),
      occupied: occupied
        .get(p.id)
        .map((o) => ({ ...o, occupied: !absentPeriods.get(p.id)?.has(o.period) })),
      available: (needsEvidence(day,p) ? defaultPeriods(day,p,match) : periods(p.available)).filter(n=>window.has(n)),
      subjectKeys:[...subjectKeys.get(p.id)],
      subjects: occupied.get(p.id).map((o) => o.subject).filter(Boolean),
      levels: [...levels.get(p.id)],
    };
    // A legacy UT row with a manually entered R still needs verified cap evidence.
    if (p.group === 'UT' || p.employmentCapRequired || p.actualWeeklyCap != null) {
      profile.employmentCapRequired = true;
      profile.actualWeeklyCap = p.actualWeeklyCap ?? null;
      profile.actualWeeklyOccupied = p.actualWeeklyOccupied ?? null;
    }
    if (+p.entitlement > 0 && p.given !== '' && p.given != null) {
      profile.annualGiven = +p.given;
      profile.annualEntitlement = +p.entitlement;
      profile.annualPercent = (100 * p.given) / p.entitlement;
    } else if (p.annual !== '' && p.annual != null) profile.annualPercent = Number(p.annual);
    if (p.rotation !== undefined && p.rotation !== '') {
      requireThat(number(p.rotation, 1000000), 'Invalid rotation rank.');
      profile.rotation = +p.rotation;
    }
    if (p.quota !== '' && !match?.reviewR) profile.weekly = { quality: 'verified', remaining: Number(p.quota) };
    return profile;
  });
  // Subject exclusions may be changed later. Existing commitments retain
  // their original scope until an editor deliberately clears them.
  // Keep all unavailable periods, including free periods, for candidate checks.
  // Only teachers on this date's timetable can generate new cover. A shared
  // group still needs cover when everyone in the room is away.
  const eligible = new Set(staff.filter(p => timetableTeacher(day, p)).map(p => p.id));
  function matchTeachers(demand) {
    const listed = demand.absentStaffIds.filter(id => eligible.has(id));
    if (!listed.length) return false;
    if (listed.length !== demand.absentStaffIds.length) {
      // Anyone returning to a shared class cancels its need for cover,
      // including a co-teacher without a baseline of their own.
      demand.releaseStaffIds = demand.absentStaffIds;
      demand.absentStaffIds = listed;
    }
    return true;
  }
  const manualNoCover = day.manualNoCover ?? [];
  requireThat(Array.isArray(manualNoCover) && manualNoCover.length <= 2000, 'Check periods marked No relief.');
  const manualBlank=day.manualBlank ?? [];
  requireThat(Array.isArray(manualBlank),'Check manually held periods.');
  const decisions = new Set([...day.assignments.map((a) => a.demandId), ...manualNoCover,...manualBlank]);
  const demands = deriveDemands(timetable, unavail, policy, decisions).filter(matchTeachers);
  const missing = new Set(decisions);
  for (const d of demands) missing.delete(d.id);
  if (missing.size) {
    for (const sharedCoverSubjects of [[], [...new Set(timetable.map((l) => l.subject))]]) {
      const original = deriveDemands(timetable, unavail, {
        ...policy,
        noReliefSubjects: [],
        sharedCoverSubjects,
      }, decisions);
      for (const d of original)
        if (missing.delete(d.id)) {
          const redundant = demands.findIndex(
            (x) =>
              x.lessonId === d.lessonId &&
              x.period === d.period &&
              x.absentStaffIds.some((id) => d.absentStaffIds.includes(id)),
          );
          if (redundant >= 0) demands.splice(redundant, 1);
          if (d.sharedKey)
            for (let k = demands.length - 1; k >= 0; k--) {
              const other = demands[k];
              if (
                other.period === d.period &&
                other.venueId === d.venueId &&
                other.subject === d.subject &&
                other.absentStaffIds.every((id) => d.absentStaffIds.includes(id))
              )
                demands.splice(k, 1);
            }
          // Match the restored group too, after checking its original scope.
          // Decisions with no eligible teacher remain fixed until released.
          if (!matchTeachers(d)) d.retainedOnly = true;
          demands.push(d);
        }
    }
  }
  if (day.recess) {
    validateRecess(day.recess);
    for (const slot of recessSlots(day.recess, day)) {
      demands.push({
        id: slot.id,
        lessonId: slot.id.slice(0, slot.id.lastIndexOf(':')),
        classId: slot.className,
        period: slot.period,
        subject: slot.subject,
        level: slot.level,
        venueId: slot.venue,
        recessGroup: slot.group,
        absentStaffIds: [],
      });
    }
  }
  // A changed window cannot silently release a commitment or a deliberate
  // no cover decision. Keep it visible and protected until explicitly cleared.
  const required=demands.filter(d=>{
    if (window.has(d.period)) return true;
    if (!decisions.has(d.id)) return false;
    d.retainedOnly=true;
    return true;
  });
  const demandIds = new Set(required.map((d) => d.id));
  requireThat(new Set(manualNoCover).size === manualNoCover.length &&
    manualNoCover.every((id) => demandIds.has(id)), 'Check the periods marked No relief.');
  requireThat(new Set(manualBlank).size===manualBlank.length &&
    manualBlank.every(id=>demandIds.has(id) && !manualNoCover.includes(id)),
    'Check manually held periods.');
  const peerReservations = day.peerReservations ?? [];
  requireThat(Array.isArray(peerReservations) && peerReservations.length <= 2000 &&
    peerReservations.every((r) => staffIds.has(r.staffId) && r.status === 'pending' &&
      Array.isArray(r.periods) && r.periods.length > 0 && r.periods.length <= 40 &&
      (r.holds===undefined || (Array.isArray(r.holds) && r.holds.every(h=>
        typeof h.demandId==='string' && Number.isSafeInteger(h.until) && r.periods.includes(h.period)))) &&
      r.periods.every((p) => Number.isInteger(p) && p >= 0 && p < 40)), 'Check pending peer requests.');
  return {
    schemaVersion: 1,
    schoolId: 'gsps',
    runId,
    date,
    observedAt: Date.parse(date),
    inputDigest: runId,
    staff: people,
    manualNoCover,
    ...(manualBlank.length && {manualBlank}),
    peerReservations,
    absences: unavail,
    demands: required.sort((a, b) => a.period - b.period),
    assignments: [],
    startedPeriods: periods(day.started),
  };
}
// A timetabled activity may have a subject and venue but no class name.
// Keep V2's reserved subject families and exclude duty labels in any order.
export function combinableLesson(lesson) {
  return !!lesson && !lesson.suspended && !!(lesson.subject?.trim() || classNames(lesson).length) &&
    !/duty/i.test(lesson.subject) && !matches(lesson.subject, ['BLK*','BLOCK','PD*','IMP']);
}

export function combineBase(day,staffId,period) {
  return day.lessons.find(l=>!l.suspended && l.teachers.includes(staffId) && periods(l.periods).includes(period));
}

export function schedule(day, runId) {
  const s = snapshot(day, runId);
  const demand = new Map(s.demands.map((d) => [d.id, d]));
  const persons = new Map(s.staff.map((p) => [p.staffId, p]));
  const regular = new Set(day.staff.filter(regularStaff).map(p=>p.id));
  const original = new Map(day.staff.map(p=>[p.id,p]));
  const skipped = new Set([...s.manualNoCover,...(s.manualBlank || [])]);
  const used = new Set();
  const booked = new Set();
  for (const a of day.assignments) {
    const d = demand.get(a.demandId),
      p = persons.get(a.staffId);
    requireThat(
      d && p && !used.has(a.demandId) && !skipped.has(a.demandId) &&
        ['automatic', 'manual', 'peer', 'smc'].includes(a.origin),
      'An existing assignment no longer matches. Clear its cover first.',
    );
    used.add(a.demandId);
    const combined = a.charge === 0;
    const base = p.occupied.find((o) => o.period === d.period);
    const key = a.staffId + ':' + d.period;
    requireThat((a.charge === undefined || a.charge === 1 || combined) &&
      (a.protected === undefined || typeof a.protected === 'boolean'), 'Invalid cover flags.');
    if (combined)
      requireThat(['manual', 'smc'].includes(a.origin) && base?.occupied && a.overrideReason?.trim() &&
        !matches(base.subject, ['BLK*', 'BLOCK', 'PD*', 'DUTY*', 'IMP']),
      'Combine needs a timetabled lesson and a reason.');
    requireThat(
      // A later directory change must not make an existing day unreadable.
      // New choices and publication are checked separately at save time.
      p.employment !== 'Excluded' &&
        // Raw history has no derived eligibility. A later change in the
        // dated source must not erase an accepted commitment. Save and
        // publication recheck the current evidence for each new decision.
        (p.available.includes(d.period) || (regular.has(a.staffId) && d.period<=16) ||
          (d.retainedOnly && periods(original.get(a.staffId).available).includes(d.period))) &&
        (combined || !base) &&
        !s.absences.some((u) => u.staffId === a.staffId && u.periods.includes(d.period)) &&
        !booked.has(key),
      'Assigned teacher is unavailable or already booked in period ' + d.period + '.',
    );
    booked.add(key);
    s.assignments.push({
      ...a,
      ...(d.retainedOnly ? { protected: true } : {}),
      id: a.demandId,
      period: d.period,
      subject: d.subject,
      lessonId: d.lessonId,
      classId: d.classId,
      venueId: d.venueId,
      blockKey: blockKey(d),
      status: 'draft',
    });
  }
  // An absence reported after an assignment must not make the day
  // unreadable. Keep it available for an explicit review and correction.
  if (day.reportedAway?.length) {
    const known = new Set(s.staff.map(p => p.staffId));
    for (const entry of day.reportedAway) {
      requireThat(known.has(entry.staffId) && Array.isArray(entry.periods) &&
        entry.periods.every(p => Number.isInteger(p) && p >= 0 && p < 40),
      'Check reported periods for this date.');
      s.absences.push({staffId:entry.staffId, periods:entry.periods, reportOnly:true});
    }
  }
  return s;
}

export function reportedConflict(day, staffId, period) {
  return !!staffId && !!day.reportedAway?.some(r => r.staffId === staffId && r.periods.includes(period));
}

// An unchanged duty already visible when it started is historical. A new
// choice, a hidden publication or a manually marked "started" period is not.
export function sameVisibleStartedRow(date, row, visibleRows, starts, now = Date.now()) {
  const clock = starts?.[row.period] ?? starts?.['P' + row.period];
  if (!visibleRows || !/^\d\d:\d\d$/.test(clock) ||
      !(Date.parse(date + 'T' + clock + ':00+08:00') <= now)) return false;
  const prior = visibleRows.find(r => r.id === row.id);
  return !!prior && JSON.stringify(prior) === JSON.stringify(row);
}

export function display(day, s = schedule(day)) {
  const names = new Map(day.staff.map((p) => [p.id, p.name]));
  const name = (id) => names.get(id) || '';
  const byDemand = new Map(s.assignments.map((a) => [a.demandId, a]));
  const skipped = new Set(s.manualNoCover);
  return s.demands.map((d) => {
    const a = byDemand.get(d.id);
    return {
      id: d.id,
      period: d.period,
      className: d.classId,
      ...(d.members ? {members:d.members} : {}),
      ...(d.groupOnly ? {groupOnly:true} : {}),
      subject: d.subject,
      venue: d.venueId || '',
      absent: d.absentStaffIds.map(name).join(', '),
      cover: name(a?.staffId),
      coverStaffId: a?.staffId || null,
      origin: a?.origin || (skipped.has(d.id) || d.subjectRule?.reliefRequired===false ? 'No relief' : s.manualBlank?.includes(d.id) ? 'Manual blank' : 'Unfilled'),
      ...(a?.charge === 0 ? { charge: 0 } : {}),
    };
  });
}
// A publication can establish the agreed R charge, never completion.
// Retain each disputed record for review. A second claim invalidates both
// records, even when their charges agree or the order changes.
export function publishedEvidence(rows) {
  const duties=[], byReceipt=new Map(), byPeriod=new Map();
  function unique(index,key,item,reason) {
    const prior=index.get(key);
    if (!prior) index.set(key,item);
    else prior.reason=item.reason=reason;
  }
  for (const row of Array.isArray(rows) ? rows : [null]) {
    if (!row || typeof row!=='object' || Array.isArray(row)) {
      duties.push({reason:'Invalid record'});
      continue;
    }
    const pending=row.accountingUnconfirmed || row.actualReviewRequired || row.status==='unconfirmed';
    const empty=!row.cover && !row.coverStaffId && !pending && row.charge===undefined &&
      !['manual','automatic','peer','smc'].includes(row.origin);
    const id=code(row.coverStaffId) ? row.coverStaffId : undefined;
    const period=Number.isInteger(row.period) && row.period>=0 && row.period<=39 ? row.period : undefined;
    // Early snapshots can lack a duty ID. They still need a valid, unique
    // staff ID and period. An explicitly broken ID is conflicting evidence.
    const receipt=typeof row.id==='string' && row.id.trim();
    const reason=!id || !label(row.cover) ? 'Missing teacher' : period===undefined ? 'Invalid period' :
      pending ? 'Review required' : row.id!==undefined && !receipt ? 'Invalid duty ID' :
      row.charge!==undefined && ![0,1].includes(row.charge) ? 'Invalid R charge' : '';
    const item={row,id,period,reason};
    // An unfilled row cannot also be the receipt for an assigned duty.
    if (receipt) unique(byReceipt,receipt,item,'Duplicate duty ID');
    if (empty) continue;
    if (id && period!==undefined) unique(byPeriod,id+'/'+period,item,'Duplicate teacher period');
    duties.push(item);
  }
  return duties;
}

export function publishedCounts(rows, { includeCombined = false } = {}) {
  const charges = new Map();
  for (const {id,row,reason} of publishedEvidence(rows)) {
    if (reason) return null;
    charges.set(id,(charges.get(id) ?? 0)+(includeCombined ? 1 : row.charge ?? 1));
  }
  return Object.fromEntries(charges);
}

export function reconcileDuties(draft, published) {
  const counts = publishedCounts(published, { includeCombined: true });
  const key = (r) => JSON.stringify([r.id, r.period, r.className, r.subject, r.venue, r.origin, r.charge ?? 1,
    r.groupOnly===true, r.members?.map(m=>[m.className,m.groupOnly===true])]);
  const duties = (rows, id) => rows.filter((r) => r.coverStaffId === id).map(key).sort();
  return (id) => {
    if (!published) return { published: '', comparison: 'Unpublished' };
    if (!counts) return { published: '', comparison: 'Check published IDs and periods' };
    const before = duties(published, id), after = duties(draft, id);
    return {
      published: Object.hasOwn(counts, id) ? counts[id] : 0,
      comparison: before.length === after.length && before.every((item, i) => item === after[i])
        ? 'Matches' : 'Draft differs',
    };
  };
}
// Both browser and server derive fixed duties from school time. An officer
// can exclude extra periods early but cannot restart a lesson by editing a box.
export function freezeStarted(day, starts, now = Date.now()) {
  if (!starts) return day;
  const fixed = new Set(periods(day.started));
  const before = fixed.size;
  for (const [key,clock] of Object.entries(starts)) {
    const n = Number(key.replace(/^P/,''));
    if (!Number.isInteger(n) || n < 0 || n > 39 || !/^\d\d:\d\d$/.test(clock)) continue;
    if (Date.parse(day.date + 'T' + clock + ':00+08:00') <= now) fixed.add(n);
  }
  if (before === fixed.size) return day;
  return {...day,started:[...fixed].sort((a,b)=>a-b).join(',')};
}

// Group rule failures without disclosing whose timetable, absence or
// employment status removed a candidate. One check can fail several rules.
function selectionChecks(checks) {
  if (!checks) return 'Eligibility counts not recorded for this choice';
  const groups=new Set();
  for (const rule of Object.keys(checks.rules)) {
    if (rule==='schedule conflict' || rule==='missing baseline') groups.add('timetable');
    else if (rule==='continuity requirement') groups.add('continuity');
    else if (rule.includes('period')) groups.add('period restrictions');
    else groups.add('workload or allowance');
  }
  const failures=checks.rejected ? checks.rejected+(checks.rejected===1 ? ' check' : ' checks')+
    ' failed the eligibility rules in this layer ('+[...groups].join(', ')+')' : 'No failed checks recorded in this layer';
  return failures+(checks.unchecked ? ' · '+checks.unchecked+(checks.heldPeriods ?
    ' outside the comparison to keep consecutive lessons together' : ' unchecked') : '');
}

export function includeWeeklyDuties(day,s,countsForDate) {
  // Opening R accounts for earlier publications. Reserve later duties only
  // against the hard cap, never against R or the saved opening a second time.
  if (countsForDate && s.staff.some(p=>p.employmentCapRequired)) {
    const start = Date.parse(day.date);
    const monday = start - ((new Date(start).getUTCDay()+6)%7) * 86400000;
    for (let t=monday;t<monday+7*86400000;t+=86400000) {
      if (t===start) continue;
      const counts = countsForDate(new Date(t).toISOString().slice(0,10));
      if (counts === undefined) continue;
      for (const p of s.staff) {
        if (!p.employmentCapRequired || !Number.isFinite(p.actualWeeklyOccupied)) continue;
        if (!counts) p.actualWeeklyOccupied=null;
        else if (t>start && Object.hasOwn(counts,p.staffId)) p.actualWeeklyOccupied+=counts[p.staffId];
      }
    }
  }
}

export function run(day, id, mode, at, countsForDate) {
  const s = schedule(day, id);
  // Fill gaps may replace a future automatic proposal after a late report.
  // Never change a protected, manual, peer or already started commitment.
  if (day.reportedAway?.length) s.assignments = s.assignments.filter(a =>
    a.origin !== 'automatic' || a.protected || s.startedPeriods.includes(a.period) ||
    !reportedConflict(day, a.staffId, a.period));
  includeWeeklyDuties(day,s,countsForDate);
  requireThat(s.demands.length, 'No lessons need cover for this date.');
  const policy = validatePolicy(day.policy);
  const result = runEngine(s, policy, { mode, review:true });
  // Preserve the exact metadata of fixed duties, including peer arrangements,
  // publication protection and zero-charge combined lessons.
  const fixed = new Set(result.retained.map((a) => a.demandId));
  const assignments = [
    ...day.assignments.filter((a) => fixed.has(a.demandId)),
    ...result.assignments.map(({ demandId, staffId, origin }) => ({ demandId, staffId, origin })),
  ];
  const next = { ...day, assignments };
  const lines = [
    'GSiS Roster • Auto relief',
    day.date + ' | ' + at + ' | ' + mode,
    'Run ' + id + ' | ' + ENGINE_VERSION,
    result.assignments.length +
      ' allocated | ' +
      result.retained.length +
      ' retained | ' +
      result.unresolved.length +
      ' unfilled',
    'Search ' + result.search.status + ' | ' + result.search.comparisons + ' checks',
    '',
    'Period | Class or TG | Subject | Venue | Absent | Cover | Source',
  ];
  const decisions=new Map(s.demands.filter(d=>d.subjectRule).map(d=>[d.id,subjectDecision(d.subjectRule)]));
  for (const r of display(next))
    lines.push(
      [r.period, r.className, r.subject, r.venue, r.absent, recordedCover(r), r.origin+(decisions.has(r.id) ? ' · '+decisions.get(r.id) : '')].join(' | '),
    );
  lines.push(
    '',
    'Given today by employment layer',
    'Layer | Staff | Group | Given today | Weekly R remaining | Annual R utilisation',
  );
  for (const layer of result.layers) {
    for (const staffId of layer.staffIds) {
      const p = s.staff.find((p) => p.staffId === staffId);
      const duties = assignments.filter((a) => a.staffId === staffId);
      const n = duties.length;
      if (!n) continue;
      const charges = duties.reduce((sum, a) => sum + (a.charge ?? 1), 0);
      const annual = p.annualEntitlement
        ? ((100 * (p.annualGiven + charges)) / p.annualEntitlement).toFixed(2) + '%'
        : Number.isFinite(p.annualPercent)
          ? p.annualPercent + '% opening'
          : 'unknown';
      lines.push(
        [
          layer.layer,
          day.staff.find((p) => p.id === staffId).name,
          p.employment,
          n,
          p.dailyAdhoc ? 'ad hoc' : p.weekly ? p.weekly.remaining - charges : 'unknown',
          annual,
        ].join(' | '),
      );
    }
  }
  if (result.unresolved.length) {
    lines.push('', 'Unfilled periods');
    for (const gap of result.unresolved) {
      const d = s.demands.find((d) => d.id === gap.demandId);
      lines.push([d.period, d.classId, d.subject, gap.reason].join(' | '));
    }
  }
  lines.push(
    '',
    'Selection policy',
    policy.ranking === 'gap'
      ? 'Employment layers first. Largest remaining R gap then rotation. Daily ad hoc staff level Given first.'
      : 'Employment layers first. Daily capacity mode uses the saved preferences within each layer.',
  );
  for (const l of policy.layers)
    lines.push(
      l.groups.join(', ') +
        (policy.ranking === 'gap' ? ' | R gap then rotation' : l.spiral ? ' | Spiral rounds' : ' | Saved order') +
        ' | daily ' +
        l.maxTotal +
        ' | relief ' +
        l.maxRelief +
        ' | consecutive ' +
        l.maxConsecutive +
        ' | ' +
        l.preferences.join(', '),
    );
  lines.push('', 'Candidate exclusions across comparisons');
  const counts = new Map();
  for (const c of result.comparisons)
    for (const reason of c.reasons ?? []) counts.set(reason, (counts.get(reason) || 0) + 1);
  for (const [reason, n] of counts) lines.push(reason + ' ' + n);
  // Freeze only the actual winners. Retained duties still refer to the run
  // that chose them. A backfill supersedes the original greedy choice.
  const picks = new Map();
  for (const c of result.comparisons)
    if (c.selected) for (const key of c.demandIds) picks.set(key, c);
  const moved = new Set(result.backfill.flatMap((b) => [b.fromDemandId, b.toDemandId]));
  const selections = result.assignments.map(({ demandId, staffId, layer }) => {
    const rule = policy.layers.find((l) => l.id === layer);
    const c = picks.get(demandId);
    const tie = c?.tieBreak === 'staff ID' ? c.tieBreak : c?.tieBreak?.replace(/([A-Z])/g, ' $1').toLowerCase();
    const why = moved.has(demandId)
      ? 'Backfill to cover a gap while preserving higher priority relief.'
      : [
          c.gap === null ? 'Daily ad hoc, ' + c.round + ' duties before selection' : 'Remaining R ' + c.gap +
            (policy.ranking === 'gap' ? ' (largest eligible gap first)' : ''),
          ...(policy.ranking === 'gap'
            ? ['rotation ' + (c.turn || 'unused') + ' (least recently used first)']
            : [c.occupied + ' occupied, capacity ranking score ' + c.feasible,
                ...(rule.spiral ? ['Spiral round ' + (c.round + 1)] : [])]),
          c.eligible + ' in the final comparison',
          c.blockJump + ' period(s)',
          ...(tie ? ['tie with next candidate decided by ' + tie] : []),
        ].join(' | ');
    // Only aggregate counts and the limits at selection are for staff.
    // Candidate identities and individual checks stay in the editor review.
    const checks = !moved.has(demandId) && c?.pool?.checks;
    const limits = [rule.maxTotal,rule.maxRelief,rule.maxConsecutive].map(n=>n ?? 'none');
    return {
      demandId, staffId,
      why: ENGINE_VERSION + ' | priority ' + (policy.layers.indexOf(rule) + 1) +
        ' (' + rule.groups.join(', ') + ') | ' + why +
        ' | Limits (total, relief, consecutive) ' + limits.join(', ') + ' | ' + selectionChecks(checks),
    };
  });
  const review = decisionReview(day,s.demands,result,picks,policy);
  return { day: next, report: { id, at, date: day.date, mode, selections, review, text: lines.join('\n') + '\n' } };
}
export { inspectCapacity, PREFERENCES };
