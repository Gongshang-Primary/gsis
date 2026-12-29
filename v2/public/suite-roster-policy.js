import {
  defaultPolicy,
  blockKey,
  deriveDemands,
  inspectCapacity,
  runEngine,
  validatePolicy,
  PREFERENCES,
  ENGINE_VERSION,
} from './suite-roster-engine.js';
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
export function periods(raw, blank = true) {
  const all = new Set();
  const value = String(raw ?? '').trim();
  if (!value && blank) return [];
  for (const item of value.split(',')) {
    const m = item.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/);
    requireThat(
      m && +m[1] <= +(m[2] ?? m[1]) && +(m[2] ?? m[1]) < 40,
      'Use periods 0 to 39, for example 1-3,6.',
    );
    for (let i = +m[1]; i <= +(m[2] ?? m[1]); i++) all.add(i);
  }
  return [...all].sort((a, b) => a - b);
}
const code = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,54}$/.test(v);
const label = (v) => typeof v === 'string' && !!v.trim() && v.length <= 120 && !/[\x00-\x1F]/.test(v);
const number = (v, max) =>
  v === '' || (v != null && /^\d+(\.\d+)?$/.test(String(v)) && +v >= 0 && +v <= max);
const titleKey = (s) => s.trim().toLowerCase();
const unique = (rows) =>
  new Set(rows.map((r) => r.id)).size === rows.length && rows.every((r) => code(r.id));
export function snapshot(day, runId = 'preview') {
  const { staff, lessons, absences, date, policy } = day;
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
  requireThat(
    policy.layers.every((l) => Object.keys(l.continuity).every(label)),
    'Invalid continuity subjects.',
  );
  const staffIds = new Set(staff.map((r) => r.id));
  const occupied = new Map(staff.map((r) => [r.id, []]));
  const timetable = [];
  const seen = new Set();
  const names = new Set();
  for (const l of lessons) {
    requireThat(
      label(l.subject) &&
        label(l.className) &&
        (!l.venue || label(l.venue)) &&
        Array.isArray(l.teachers) &&
        l.teachers.length &&
        l.teachers.every((id) => staffIds.has(id)),
      'Check lesson subject, class and teachers.',
    );
    for (const period of periods(l.periods, false)) {
      if (l.suspended === true) continue;
      for (const id of l.teachers) {
        const key = id + ':' + period;
        requireThat(!seen.has(key), 'Teacher already timetabled in period ' + period + '.');
        seen.add(key);
        occupied.get(id).push({ period, subject: l.subject });
      }
      timetable.push({
        id: l.id + '_' + period,
        lessonId: l.id,
        subject: l.subject,
        classId: l.className,
        venueId: l.venue || null,
        level: Number(l.className.match(/[1-6]/)?.[0]) || 0,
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
    const profile = {
      staffId: p.id,
      active: true,
      eo: p.group !== 'Excluded',
      dailyAdhoc: adhoc,
      adhocEligible: adhoc,
      hasBaseline: !adhoc && p.baseline !== false,
      employment: p.group,
      occupied: occupied
        .get(p.id)
        .map((o) => ({ ...o, occupied: !absentPeriods.get(p.id)?.has(o.period) })),
      available: periods(p.available),
      subjects: occupied.get(p.id).map((o) => o.subject),
      levels: timetable.filter((l) => l.staffIds.includes(p.id)).map((l) => l.level),
    };
    if (+p.entitlement > 0 && p.given !== '' && p.given != null) {
      profile.annualGiven = +p.given;
      profile.annualEntitlement = +p.entitlement;
      profile.annualPercent = (100 * p.given) / p.entitlement;
    } else if (p.annual !== '' && p.annual != null) profile.annualPercent = Number(p.annual);
    if (p.rotation !== undefined && p.rotation !== '') {
      requireThat(number(p.rotation, 1000000), 'Invalid rotation rank.');
      profile.rotation = +p.rotation;
    }
    if (p.quota !== '') profile.weekly = { quality: 'verified', remaining: Number(p.quota) };
    return profile;
  });
  // Subject exclusions may be changed later. Existing commitments retain
  // their original scope until an editor deliberately clears them.
  const demands = deriveDemands(timetable, unavail, policy);
  const missing = new Set(day.assignments.map((a) => a.demandId));
  for (const d of demands) missing.delete(d.id);
  if (missing.size) {
    for (const sharedCoverSubjects of [[], [...new Set(timetable.map((l) => l.subject))]]) {
      const original = deriveDemands(timetable, unavail, {
        ...policy,
        noReliefSubjects: [],
        sharedCoverSubjects,
      });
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
          demands.push(d);
        }
    }
  }
  return {
    schemaVersion: 1,
    schoolId: 'gsps',
    runId,
    date,
    observedAt: Date.parse(date),
    inputDigest: runId,
    staff: people,
    absences: unavail,
    demands: demands.sort((a, b) => a.period - b.period),
    assignments: [],
    startedPeriods: periods(day.started),
  };
}
export function schedule(day, runId) {
  const s = snapshot(day, runId);
  const demand = new Map(s.demands.map((d) => [d.id, d]));
  const used = new Set();
  for (const a of day.assignments) {
    const d = demand.get(a.demandId),
      p = s.staff.find((p) => p.staffId === a.staffId);
    requireThat(
      d && p && !used.has(a.demandId) && ['automatic', 'manual', 'peer', 'smc'].includes(a.origin),
      'An existing assignment no longer matches. Clear its cover first.',
    );
    used.add(a.demandId);
    requireThat(
      p.eo &&
        p.available.includes(d.period) &&
        !p.occupied.some((o) => o.period === d.period) &&
        !s.absences.some((u) => u.staffId === a.staffId && u.periods.includes(d.period)) &&
        !s.assignments.some((b) => b.period === d.period && b.staffId === a.staffId),
      'Assigned teacher is unavailable or already booked in period ' + d.period + '.',
    );
    s.assignments.push({
      ...a,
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
  return s;
}
export function display(day, s = schedule(day)) {
  const name = (id) => day.staff.find((p) => p.id === id)?.name || '';
  return s.demands.map((d) => {
    const a = s.assignments.find((a) => a.demandId === d.id);
    return {
      id: d.id,
      period: d.period,
      className: d.classId,
      subject: d.subject,
      venue: d.venueId || '',
      absent: d.absentStaffIds.map(name).join(', '),
      cover: name(a?.staffId),
      coverStaffId: a?.staffId || null,
      origin: a?.origin || 'Unfilled',
    };
  });
}
// Count only the current publication. Never attribute a legacy duty by name
// or count a double booking as two periods of workload.
export function publishedCounts(rows) {
  if (!Array.isArray(rows)) return null;
  const covered = new Map();
  for (const row of rows) {
    if (!row.cover && !row.coverStaffId) continue;
    if (!row.cover || !code(row.coverStaffId) || !Number.isInteger(row.period) ||
        row.period < 0 || row.period > 39) return null;
    if (!covered.has(row.coverStaffId)) covered.set(row.coverStaffId, new Set());
    const used = covered.get(row.coverStaffId);
    if (used.has(row.period)) return null;
    used.add(row.period);
  }
  return Object.fromEntries([...covered].map(([staff, used]) => [staff, used.size]));
}

export function reconcileDuties(draft, published) {
  const counts = publishedCounts(published);
  const key = (r) => JSON.stringify([r.id, r.period, r.className, r.subject, r.venue, r.origin]);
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
export function run(day, id, mode, at) {
  const s = schedule(day, id);
  requireThat(s.demands.length, 'No lessons need cover for this date.');
  const result = runEngine(s, day.policy, { mode });
  const assignments = [...result.retained, ...result.assignments].map(({ demandId, staffId, origin, overrideReason }) => ({
    demandId,
    staffId,
    origin,
    ...(overrideReason ? { overrideReason } : {}),
  }));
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
  for (const r of display(next))
    lines.push(
      [r.period, r.className, r.subject, r.venue, r.absent, r.cover || 'OPEN', r.origin].join(' | '),
    );
  lines.push(
    '',
    'Given today by employment layer',
    'Layer | Staff | Group | Given today | Weekly R remaining | Annual R utilisation',
  );
  for (const layer of result.layers) {
    for (const staffId of layer.staffIds) {
      const p = s.staff.find((p) => p.staffId === staffId);
      const n = assignments.filter((a) => a.staffId === staffId).length;
      if (!n) continue;
      const annual = p.annualEntitlement
        ? ((100 * (p.annualGiven + n)) / p.annualEntitlement).toFixed(2) + '%'
        : Number.isFinite(p.annualPercent)
          ? p.annualPercent + '% opening'
          : 'unknown';
      lines.push(
        [
          layer.layer,
          day.staff.find((p) => p.id === staffId).name,
          p.employment,
          n,
          p.dailyAdhoc ? 'ad hoc' : p.weekly ? Math.max(0, p.weekly.remaining - n) : 'unknown',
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
    'Employment layers first. Largest remaining R gap then rotation. Daily ad hoc staff level Given first.',
  );
  for (const l of day.policy.layers)
    lines.push(
      l.groups.join(', ') +
        ' | R gap then rotation' +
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
    const policy = day.policy.layers.find((l) => l.id === layer);
    const c = picks.get(demandId);
    const tie = c?.tieBreak === 'staff ID' ? c.tieBreak : c?.tieBreak?.replace(/([A-Z])/g, ' $1').toLowerCase();
    const why = moved.has(demandId)
      ? 'Backfill to cover a gap while preserving higher priority relief.'
      : [
          c.gap === null ? 'Daily ad hoc, ' + c.round + ' duties before selection' : 'Remaining R ' + c.gap + ' (largest eligible gap first)',
          'rotation ' + (c.turn || 'unused') + ' (least recently used first)',
          c.eligible + ' eligible in this priority and rotation group',
          c.blockJump + ' period(s)',
          ...(tie ? ['tie with next candidate decided by ' + tie] : []),
        ].join(' | ');
    return {
      demandId, staffId,
      why: ENGINE_VERSION + ' | priority ' + (day.policy.layers.indexOf(policy) + 1) +
        ' (' + policy.groups.join(', ') + ') | ' + why,
    };
  });
  return { day: next, report: { id, at, date: day.date, mode, selections, text: lines.join('\n') + '\n' } };
}
export { inspectCapacity, PREFERENCES };
