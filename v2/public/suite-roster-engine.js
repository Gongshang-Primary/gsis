import {subjectRules} from './roster-subjects.js';
import { peerHolds,validPeerCutoff } from './roster-peer-clock.js';
import {lessonTextLimit} from './roster-membership.js';
import {countRejection} from './roster-allocation-checks.js';

// V2 SRC 072 gap ranking and the V1 §8 daily capacity alternative.
/** Pure, versioned relief allocator. Inputs and time are explicit; no storage or credentials. */
export const ENGINE_VERSION = 'gsis-layered/9';
export const PREFERENCES = Object.freeze([
  'dailyCapacity',
  'alternatives',
  'weeklyRemaining',
  'rotation',
  'subjectMatch',
  'levelMatch',
]);
const clone = (x) => structuredClone(x);
const fail = (message) => {
  throw Object.assign(new Error(message), {
    code: 'ALLOCATION_INPUT_INVALID',
    status: 400,
  });
};
const integer = (x, min = 0, max = 1000000) => Number.isSafeInteger(x) && x >= min && x <= max;
const identity = (x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.\/-]{0,127}$/.test(x);
const normal = (x) =>
  String(x ?? '')
    .normalize('NFKC')
    .trim()
    .toUpperCase();
export function matches(subject, patterns = []) {
  const name = normal(subject);
  if (!name) return false;
  return patterns.some((p) => {
    const value = normal(typeof p === 'string' ? p : p.value);
    const wildcard = (typeof p === 'string' || p.type === 'wildcard') && value.includes('*');
    if (!wildcard) return name === value;
    // Match literal chunks linearly. Avoid exponential regular expressions
    // for long, editable patterns that contain many repeated * characters.
    const pieces = value.split('*'),
      prefix = pieces.shift(),
      suffix = pieces.pop();
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) return false;
    let at = prefix.length;
    for (const piece of pieces) {
      const found = name.indexOf(piece, at);
      if (found < 0) return false;
      at = found + piece.length;
    }
    return at + suffix.length <= name.length;
  });
}
export function defaultPolicy() {
  const layer = (id, groups, spiral) => ({
    id,
    groups,
    spiral,
    maxTotal: 8,
    maxRelief: 3,
    maxConsecutive: 5,
    continuity: { PAL: 3, FORM: 2 },
    preferences: [...PREFERENCES],
    preferenceOrder: [...PREFERENCES],
  });
  return {
    schemaVersion: 1,
    version: 'initial/2',
    ranking: 'gap',
    layers: [
      layer(1, ['dailyAdhoc'], true),
      layer(2, ['FAJT', 'CAJT', 'SRE'], true),
      layer(3, ['EO', 'HOD', 'JnrKP', 'TLs', 'BT', 'UT', '4/5'], false),
    ],
    noReliefSubjects: ['PD*', 'BLK*', 'BLOCK', 'IMP', 'RRP', 'SDR', 'CCE-EL'],
    consecutiveBreakSubjects: ['BLK'],
    sharedCoverSubjects: ['FORM', 'PAL'],
    sharedCoverOff: [],
    employmentRestrictedPeriods: {
      FAJT: [0, 13, 14, 15, 16],
      CAJT: [0, 13, 14, 15, 16],
      SRE: [0, 13, 14, 15, 16],
    },
    maxComparisons: 50000,
  };
}
export function validatePolicy(value) {
  const p = clone(value ?? defaultPolicy());
  try { subjectRules(p); } catch(error) { fail(error.message); }
  if (p.ranking === undefined) p.ranking = 'gap';
  if (!['gap', 'capacity'].includes(p.ranking)) fail('Choose a supported ranking rule.');
  if (
    p.schemaVersion !== 1 ||
    !identity(p.version) ||
    !Array.isArray(p.layers) ||
    p.layers.length < 1 ||
    p.layers.length > 9
  )
    fail('Supply one to nine versioned layers.');
  const ids = new Set(),
    groups = new Set();
  for (const l of p.layers) {
    // Old dates retain their saved limits. Annual utilisation is for reporting.
    for (const key of ['preferenceOrder', 'preferences'])
      if (Array.isArray(l[key])) l[key] = l[key].filter((v) => v !== 'annualUtilisation');
    if (!integer(l.id, 1, 9) || ids.has(l.id) || !Array.isArray(l.groups) || typeof l.spiral !== 'boolean')
      fail('Each layer must have a unique identity and groups.');
    ids.add(l.id);
    for (const g of l.groups) {
      if (!identity(g) || groups.has(g)) fail('A group may belong to only one layer.');
      groups.add(g);
    }
    for (const key of ['maxTotal', 'maxRelief', 'maxConsecutive'])
      if (l[key] !== null && !integer(l[key], 1, 40))
        fail('Limits must be enabled positive period counts or null.');
    if (
      !l.continuity ||
      typeof l.continuity !== 'object' ||
      Object.entries(l.continuity).some(([s, n]) => !s || !integer(n, 1, 40))
    )
      fail('Invalid continuity rules.');
    if (
      l.preferenceOrder !== undefined &&
      (!Array.isArray(l.preferenceOrder) ||
        l.preferenceOrder.length !== PREFERENCES.length ||
        !PREFERENCES.every((k) => l.preferenceOrder.includes(k)))
    )
      fail('Invalid stored preference order.');
    if (
      !Array.isArray(l.preferences) ||
      new Set(l.preferences).size !== l.preferences.length ||
      l.preferences.some((x) => !PREFERENCES.includes(x))
    )
      fail('Invalid preference order.');
  }
  for (const k of [
    ...(p.sharedCoverOff === undefined ? [] : ['sharedCoverOff']),
    'noReliefSubjects',
    'consecutiveBreakSubjects',
    'sharedCoverSubjects',
  ])
    if (
      !Array.isArray(p[k]) ||
      p[k].length > 500 ||
      p[k].some((x) =>
        typeof x === 'string'
          ? !x.trim() || x.length > lessonTextLimit
          : !x || typeof x.value !== 'string' || !x.value.trim() || x.value.length > lessonTextLimit,
      )
    )
      fail('Invalid subject rules.');
  if (
    !p.employmentRestrictedPeriods ||
    Object.values(p.employmentRestrictedPeriods).some(
      (ps) => !Array.isArray(ps) || ps.some((x) => !integer(x, 0, 39)),
    )
  )
    fail('Invalid employment restrictions.');
  if (p.peerCutoff!==undefined && !validPeerCutoff(p.peerCutoff))
    fail('Enter the peer reservation cutoff as HH:MM in Singapore time.');
  if (p.reliefPeriods!==undefined && (!Array.isArray(p.reliefPeriods) ||
      p.reliefPeriods.length>40 || p.reliefPeriods.some(n=>!integer(n,0,39)) ||
      new Set(p.reliefPeriods).size!==p.reliefPeriods.length)) fail('Invalid relief periods.');
  if (!integer(p.maxComparisons, 1, 1000000)) fail('Invalid search budget.');
  return p;
}
export function resolveLayer(person, policy) {
  if (person.dailyAdhoc === true && person.hasBaseline === false)
    return policy.layers.find((l) => l.groups.includes('dailyAdhoc'))?.id ?? null;
  const employment = policy.layers.filter((l) =>
    l.groups.some((group) => [person.employment, ...(person.employmentTags || [])].includes(group)),
  );
  if (employment.length > 1) fail('A person resolves to conflicting employment layers.');
  if (employment.length) return employment[0].id;
  const appointments = policy.layers.filter((l) =>
    (person.appointments || []).some((a) => l.groups.includes(a)),
  );
  if (appointments.length > 1) fail('A person resolves to conflicting appointment layers.');
  if (appointments.length) return appointments[0].id;
  return person.eo === true ? (policy.layers.find((l) => l.groups.includes('EO'))?.id ?? null) : null;
}
function validateSnapshot(s) {
  if (
    !s ||
    s.schemaVersion !== 1 ||
    !identity(s.schoolId) ||
    !identity(s.runId) ||
    typeof s.inputDigest !== 'string' ||
    !s.inputDigest ||
    !/^20\d\d-\d\d-\d\d$/.test(s.date) ||
    !integer(s.observedAt, 0, Number.MAX_SAFE_INTEGER)
  )
    fail('Invalid allocation snapshot identity.');
  if (
    !Array.isArray(s.staff) ||
    s.staff.length > 512 ||
    !Array.isArray(s.demands) ||
    s.demands.length > 2000 ||
    !Array.isArray(s.assignments) ||
    s.assignments.length > 4000
  )
    fail('Allocation snapshot bounds exceeded.');
  const staff = new Set(),
    demands = new Set();
  for (const p of s.staff) {
    if (
      !identity(p.staffId) ||
      staff.has(p.staffId) ||
      typeof p.active !== 'boolean' ||
      typeof p.eo !== 'boolean' ||
      !Array.isArray(p.occupied) ||
      !Array.isArray(p.available) ||
      p.available.some((n) => !integer(n, 0, 39)) ||
      p.occupied.some((x) => !integer(x.period, 0, 39))
    )
      fail('Invalid or duplicate staff evidence.');
    staff.add(p.staffId);
  }
  for (const d of s.demands) {
    if (
      !identity(d.id) ||
      demands.has(d.id) ||
      !integer(d.period, 0, 39) ||
      typeof d.subject !== 'string' ||
      !d.lessonId
    )
      fail('Invalid or duplicate demand.');
    demands.add(d.id);
  }
  for (const a of s.assignments)
    if (!identity(a.id) || !staff.has(a.staffId) || !integer(a.period, 0, 39) || !identity(a.demandId) ||
        (a.charge !== undefined && ![0, 1].includes(a.charge)))
      fail('Invalid assignment.');
  return clone(s);
}
// Only one physical room can support a shared supervision decision.
export function physicalVenue(value) {
  const venue = normal(value);
  return venue && !/^(?:[-–—]|N\/?A|NIL|TBC|TBD|UNKNOWN|UNASSIGNED|NONE|\?)$/.test(venue) &&
    !/[,;\r\n/]/.test(venue);
}
export function deriveDemands(lessons, absences, policy = defaultPolicy(), decisions = new Set()) {
  if (!Array.isArray(lessons) || lessons.length > 20000 || !Array.isArray(absences))
    fail('Invalid demand sources.');
  const recorded = new Map();
  for (const a of absences) {
    if (a.deletedAt) continue;
    if (!recorded.has(a.staffId)) recorded.set(a.staffId, new Set());
    for (const n of a.periods) recorded.get(a.staffId).add(n);
  }
  const absent = (id, p) => recorded.get(id)?.has(p) === true;
  // With no active absence there is no cover to classify. Empty staff
  // lists still need the usual shared lesson handling.
  const checkOnly = !recorded.size && lessons.every(l => l.staffIds?.length);
  // A single effective lesson may be entered as one row per period. Follow
  // V1 lessonIdentity across identical timetable cells, including the full
  // co-teacher set. Keep individual lesson and demand IDs for saved decisions.
  const continuous = new Set((policy.layers || []).flatMap(layer =>
    Object.entries(layer.continuity || {}).filter(([, n]) => n > 1).map(([subject]) => normal(subject))));
  const sequences = new Map();
  function sourceCell(rows) {
    const first = rows[0];
    // A blank imported class cannot establish continuity across lesson rows.
    if (first.classId === '' || first.groupOnly || !continuous.has(normal(first.subject)) ||
        !rows.some(row => row.staffIds.some(id => recorded.has(id)))) return;
    const key = rows.map(row => JSON.stringify([
      row.subject, row.classId || null, row.groupId || null, row.venueId || null,
      row.sharedGroupId || null, [...row.staffIds].sort(),
    ])).sort().join('\n');
    if (!sequences.has(key)) sequences.set(key, []);
    const demands = [];
    sequences.get(key).push({ period:first.period, id:first.id, demands });
    return demands;
  }
  const groups = new Map(), out = [];
  function individual(l) {
    const cell = sourceCell([l]);
    for (const id of l.staffIds.filter(id => absent(id, l.period))) {
      const demand = {
        ...clone(l), id: l.id + ':' + id, lessonId: l.lessonId || l.id, absentStaffIds: [id],
      };
      cell?.push(demand);
      out.push(demand);
    }
  }
  const resolve=subjectRules(policy);
  for (const lesson of lessons) {
    if (!identity(lesson.id) || !integer(lesson.period, 0, 39) || !Array.isArray(lesson.staffIds))
      fail('Invalid effective lesson.');
    if (checkOnly) continue;
    if (matches(lesson.subject, policy.noReliefSubjects)) continue;
    // A family exemption is an individual manual option. A flat exclusion
    // above omits the lesson entirely. Keep the original subject and key.
    const rule=resolve(lesson);
    const l=rule.familyId || rule.groupId ? {...lesson,subjectRule:rule} : lesson;
    if (!l.classId || l.groupOnly || !matches(l.subject, policy.sharedCoverSubjects) || !l.venueId) {
      individual(l);
      continue;
    }
    const key = JSON.stringify([l.period, l.venueId, normal(l.subject), l.sharedGroupId || null]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }
  for (const cohort of groups.values()) {
    // Keep existing row keys across source reordering. New shared duties always
    // use the same anchor. One individual commitment keeps the cohort separate.
    const whole = cohort.find(l=>decisions.has(l.id+':shared'));
    // A saved shared assignment covers the entire original cohort. Only a
    // fresh group may split off individual lessons exempt from automatic cover.
    const rows=whole ? cohort : cohort.filter(l=>{
      if (l.subjectRule?.reliefRequired!==false) return true;
      individual(l);
      return false;
    });
    if (!rows.length) continue;
    // A new partial duty must not become a whole cohort on readback. Preserve
    // the shared suffix for release identity, absence links and venue checks.
    const suffix=rows.length===cohort.length ? ':shared' : ':subset:shared';
    const anchor=whole || rows.find(l=>decisions.has(l.id+suffix));
    const reviewVenue = !physicalVenue(rows[0].venueId);
    if (!anchor && (reviewVenue || rows.some(l => l.staffIds.some(id => decisions.has(l.id + ':' + id))))) {
      rows.forEach(individual);
      continue;
    }
    rows.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const l = anchor || rows[0];
    const cell = sourceCell(rows);
    const staff = [...new Set(rows.flatMap(r => r.staffIds))].sort();
    if (staff.some(id => !absent(id, l.period))) continue;
    const demand = {
      ...clone(l),
      id: l.id + suffix,
      lessonId: l.lessonId || l.id,
      sharedKey: JSON.stringify([l.venueId, l.sharedGroupId || null]),
      absentStaffIds: staff,
      ...(reviewVenue ? {reviewVenue:true, retainedOnly:true} : {}),
    };
    if (rows.length > 1) {
      demand.members = rows.map(r => ({className:r.classId}));
      demand.classId = [...new Set(rows.map(r => r.classId))].join(' + ');
      demand.levels = [...new Set(rows.flatMap(r => r.levels ?? [r.level]).filter(Boolean))].sort();
    }
    cell?.push(demand);
    out.push(demand);
  }
  for (const sequence of sequences.values()) {
    let previous, start;
    for (const cell of sequence.sort((a, b) => a.period - b.period)) {
      if (!previous || cell.period !== previous.period + 1) start = cell.id;
      for (const demand of cell.demands) demand.sourceBlock = start;
      previous = cell;
    }
  }
  return out;
}
function fixed(a, s, mode) {
  return (
    mode === 'fill-only' ||
    a.protected === true ||
    ['manual', 'smc', 'peer', 'mutual'].includes(a.origin) ||
    ['published', 'completed'].includes(a.status) ||
    s.startedPeriods?.includes(a.period) ||
    a.endAt <= s.observedAt
  );
}
export function blockKey(d) {
  // The full set of matching classes, groups and teachers determined the
  // sequence above. A different first row in a shared room is still one block.
  if (d.sourceBlock)
    return JSON.stringify(['source', d.sourceBlock, d.sharedKey || null, d.absentStaffIds]);
  return JSON.stringify([
    d.lessonId,
    d.classId || null,
    d.groupId || null,
    normal(d.subject),
    d.sharedKey || null,
    d.absentStaffIds?.length === 1 && !d.sharedKey ? d.absentStaffIds[0] : null,
  ]);
}
function consecutive(occupied, breaks) {
  let max = 0,
    run = 0,
    last = -2;
  for (const p of [...occupied].sort((a, b) => a - b)) {
    if (breaks.has(p)) {
      run = 0;
      last = p;
      continue;
    }
    run = p === last + 1 ? run + 1 : 1;
    max = Math.max(run, max);
    last = p;
  }
  return max;
}
function stateFor(p, assignments, policy) {
  const rel = assignments.filter((a) => a.staffId === p.staffId),
    occupied = new Set(p.occupied.filter((x) => x.occupied !== false).map((x) => x.period));
  rel.forEach((a) => occupied.add(a.period));
  const breaks = new Set(
    p.occupied.filter((x) => matches(x.subject, policy.consecutiveBreakSubjects)).map((x) => x.period),
  );
  return { rel, occupied, breaks };
}
// Manual decisions use the same occupied periods and break subjects as Auto.
// Keep negative balances visible. Never turn an unverified opening into zero.
export function manualLoad(p, assignments, policy) {
  const {rel,occupied,breaks}=stateFor(p,assignments,policy);
  const id=resolveLayer(p,policy);
  const layer=policy.layers.find(l=>l.id===id);
  const charged=rel.reduce((n,a)=>n+(a.charge ?? 1),0);
  const remaining=p.dailyAdhoc ? null : Number.isFinite(p.weekly?.remaining)
    ? p.weekly.remaining-charged : null;
  const total=occupied.size, relief=rel.length, streak=consecutive(occupied,breaks);
  const warnings=[];
  if (!p.dailyAdhoc && remaining===null) warnings.push('quota-unverified');
  if (remaining<0) warnings.push('quota-exhausted');
  if (!layer) warnings.push('layer-unverified');
  if (layer?.maxTotal!=null && total>layer.maxTotal) warnings.push('daily-total');
  if (layer?.maxRelief!=null && relief>layer.maxRelief) warnings.push('daily-relief');
  if (layer?.maxConsecutive!=null && streak>layer.maxConsecutive) warnings.push('consecutive');
  const weekly=Number.isFinite(p.actualWeeklyOccupied) ? p.actualWeeklyOccupied+charged : null;
  if (p.employmentCapRequired && (weekly==null || p.actualWeeklyCap==null)) warnings.push('employment-cap-unverified');
  if (p.actualWeeklyCap!=null && weekly>p.actualWeeklyCap) warnings.push('employment-cap');
  return {remaining,total,relief,charged,consecutive:streak,weekly,warnings,
    limits:{total:layer?.maxTotal ?? null,relief:layer?.maxRelief ?? null,
      consecutive:layer?.maxConsecutive ?? null,weekly:p.actualWeeklyCap ?? null}};
}
function quotaRemaining(p, state) {
  return p.dailyAdhoc === true && p.hasBaseline === false
    ? 40
    : ['verified', 'estimated'].includes(p.weekly?.quality) && Number.isFinite(p.weekly.remaining)
      ? Math.max(0, p.weekly.remaining - state.rel.reduce((n, a) => n + (a.charge ?? 1), 0))
      : null;
}
function eligibility(p, unit, assignments, s, policy, layer, state = stateFor(p, assignments, policy)) {
  const reasons = [];
  const periods = unit.map((d) => d.period),
    remaining = quotaRemaining(p, state);
  if (p.active !== true && !(p.dateActive === true && p.dailyAdhoc === true && p.adhocEligible === true))
    reasons.push('inactive');
  if (p.eo !== true && !(p.dailyAdhoc === true && p.hasBaseline === false && p.adhocEligible === true))
    reasons.push('not-eligible-EO');
  if (!p.dailyAdhoc && p.hasBaseline === false) reasons.push('no-timetable');
  if (remaining === null) reasons.push('quota-unverified');
  else if (remaining < periods.length) reasons.push('quota-exhausted');
  if (periods.some((n) => !p.available.includes(n) || state.occupied.has(n))) reasons.push('unavailable');
  if (periods.some((n) => s.absences?.some((a) => a.staffId === p.staffId && a.periods.includes(n))))
    reasons.push('absent');
  if (
    periods.some((n) =>
      s.peerReservations?.some(
        (a) => a.staffId === p.staffId && a.periods.includes(n) && a.status === 'pending',
      ),
    )
  )
    reasons.push('peer-reserved');
  if (
    periods.some((n) =>
      [p.employment, ...(p.employmentTags || [])].some((tag) =>
        (policy.employmentRestrictedPeriods[tag] || []).includes(n),
      ),
    )
  )
    reasons.push('employment-period');
  if (periods.some((n) => s.startedPeriods?.includes(n))) reasons.push('started');
  if (p.exempt === true) reasons.push('exempt');
  const final = new Set([...state.occupied, ...periods]);
  if (layer.maxTotal !== null && final.size > layer.maxTotal) reasons.push('daily-total');
  if (layer.maxRelief !== null && state.rel.length + periods.length > layer.maxRelief)
    reasons.push('daily-relief');
  if (layer.maxConsecutive !== null && consecutive(final, state.breaks) > layer.maxConsecutive)
    reasons.push('consecutive');
  if (p.employmentCapRequired === true && !Number.isFinite(p.actualWeeklyCap))
    reasons.push('employment-cap-unverified');
  if (
    p.actualWeeklyCap !== null &&
    p.actualWeeklyCap !== undefined &&
    (!Number.isFinite(p.actualWeeklyOccupied) ||
      p.actualWeeklyOccupied +
        new Set(
          state.rel
            .filter((a) => !p.occupied.some((o) => o.period === a.period && o.occupied !== false))
            .map((a) => a.period),
        ).size +
        periods.length >
        p.actualWeeklyCap)
  )
    reasons.push('employment-cap');
  return { reasons, state, remaining };
}
/** Per-period reserve choices, not additive quota or a promise of whole-lesson cover.
 * Known demand/continuity feasibility is evaluated separately by runEngine.
 * This deliberately shares the allocator's eligibility and quota functions.
 */
export function inspectCapacity(input, rawPolicy, periods) {
  const s = validateSnapshot(input),
    policy = validatePolicy(rawPolicy);
  if (
    !Array.isArray(periods) ||
    periods.length > 40 ||
    periods.some((p) => !integer(p, 0, 39)) ||
    new Set(periods).size !== periods.length
  )
    fail('Invalid capacity periods.');
  const staff = s.staff.map((person) => ({
    person,
    layer: policy.layers.find((l) => l.id === resolveLayer(person, policy)),
  }));
  const balances = staff
    .filter(
      (x) =>
        x.layer &&
        (x.person.active === true ||
          (x.person.dateActive === true &&
            x.person.dailyAdhoc === true &&
            x.person.adhocEligible === true)) &&
        (x.person.eo === true ||
          (x.person.dailyAdhoc === true &&
            x.person.hasBaseline === false &&
            x.person.adhocEligible === true)),
    )
    .map(({ person, layer }) => {
      const state = stateFor(person, s.assignments, policy);
      const usable =
        quotaRemaining(person, state) !== null &&
        !(person.employmentCapRequired && !Number.isFinite(person.actualWeeklyCap)) &&
        !(person.actualWeeklyCap != null && !Number.isFinite(person.actualWeeklyOccupied));
      return {
        staffId: person.staffId,
        remainingR: quotaRemaining(person, state),
        layer: layer.id,
        quality: person.weekly?.quality || 'unavailable',
        usable,
        verified: usable && person.weekly?.quality !== 'estimated',
      };
    });
  return {
    engineVersion: ENGINE_VERSION,
    policyVersion: policy.version,
    balances,
    usable: balances.every((x) => x.usable),
    verified: balances.every((x) => x.usable && x.quality !== 'estimated'),
    quality: !balances.every((x) => x.usable)
      ? 'unavailable'
      : balances.some((x) => x.quality === 'estimated')
        ? 'estimated'
        : 'verified',
    periods: periods.map((period) => {
      const green = [],
        exclusions = {};
      for (const { person, layer } of staff) {
        if (!layer) continue;
        const check = eligibility(person, [{ period }], s.assignments, s, policy, layer);
        if (!check.reasons.length) green.push(person.staffId);
        else for (const reason of check.reasons) exclusions[reason] = (exclusions[reason] || 0) + 1;
      }
      return { period, green, exclusions };
    }),
    note: 'Each green entry is a choice for one period. Choices share R and daily limits; whole-lesson continuity and simultaneous demand are checked by the forecast.',
  };
}

function anchorDetails(retained, snapshot, policy) {
  const staff = new Map(snapshot.staff.map((p) => [p.staffId, p]));
  const demands = new Map(snapshot.demands.map((d) => [d.id, d]));
  return retained.map((a) => {
    const layerId = resolveLayer(staff.get(a.staffId), policy);
    const layer = policy.layers.find((l) => l.id === layerId);
    const d = demands.get(a.demandId);
    return {
      ...a,
      blockKey: a.blockKey ?? (d && blockKey(d)),
      blockLength: a.blockLength ?? layer?.continuity[normal(d?.subject ?? a.subject)] ?? 1,
    };
  });
}
function unitsFor(demands, layer, assignments) {
  const blocks = new Map(),
    units = [];
  // A later layer cannot split an anchored block, even when it has no
  // continuity rule. An unrelated block of the same subject remains free.
  const anchored = new Map();
  for (const a of assignments) {
    if (!a.blockKey || !(a.blockLength > 1)) continue;
    anchored.set(a.blockKey, Math.max(anchored.get(a.blockKey) || 1, a.blockLength));
  }
  for (const d of demands) {
    const key = blockKey(d),
      length = layer.continuity[normal(d.subject)] || 1;
    if (length === 1 && !anchored.has(key)) {
      units.push({ demands: [d], key, anchors: [], length });
      continue;
    }
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(d);
  }
  for (const [key, members] of blocks) {
    const d = members[0],
      length = layer.continuity[normal(d.subject)] || 1,
      span = Math.max(length, anchored.get(key) || 1);
    const byPeriod = new Map(members.map((d) => [d.period, d]));
    const fixed = new Map(
      assignments
        .filter((a) =>
          a.blockKey
            ? a.blockKey === key
            : a.lessonId === d.lessonId &&
              (a.classId || null) === (d.classId || null) &&
              (a.groupId || null) === (d.groupId || null) &&
              normal(a.subject) === normal(d.subject),
        )
        .map((a) => [a.period, a]),
    );
    const periods = [...new Set([...byPeriod.keys(), ...fixed.keys()])].sort((a, b) => a - b);
    let current,
      previous = -2,
      count = 0;
    for (const n of periods) {
      if (n !== previous + 1 || count === span) {
        current = { demands: [], key, anchors: [], length };
        units.push(current);
        count = 0;
      }
      if (byPeriod.has(n)) current.demands.push(byPeriod.get(n));
      if (fixed.has(n)) current.anchors.push(fixed.get(n));
      previous = n;
      count++;
    }
  }
  return units.filter((u) => u.demands.length).flatMap((unit) => {
    if (unit.anchors.length || unit.demands.length <= unit.length) return unit;
    const chunks = [];
    for (let i = 0; i < unit.demands.length; i += unit.length)
      chunks.push({ ...unit, demands: unit.demands.slice(i, i + unit.length) });
    return chunks;
  });
}
function keepsContinuity(s,p,expected,excluded,assignments) {
  // Replay layer boundaries independently. Earlier anchors survive later,
  // weaker block settings. A deliberate No relief cell is not a vacancy.
  const anchors = anchorDetails(expected, s, p);
  const closed = new Set([...excluded, ...expected.map((a) => a.demandId)]);
  for (const layer of p.layers) {
    const proposed = new Map(assignments.filter((a) => a.layer === layer.id)
      .map((a) => [a.demandId, a]));
    if (!proposed.size) continue;
    const pending = s.demands.filter((d) => !closed.has(d.id));
    for (const unit of unitsFor(pending, layer, anchors)) {
      if (unit.length === 1 && !unit.anchors.length) continue;
      const rows = unit.demands.map((d) => proposed.get(d.id)).filter(Boolean);
      if (rows.length && (rows.length !== unit.demands.length ||
          unit.anchors.some((a) => a.blockLength > 1 && a.blockLength !== unit.length) ||
          new Set([...rows, ...unit.anchors].map((a) => a.staffId)).size > 1))
        return false;
    }
    for (const a of proposed.values()) {
      closed.add(a.demandId);
      anchors.push(a);
    }
  }
  return true;
}

const demandOrder=(a,b)=>a.period-b.period || (a.id===b.id ? 0 : a.id<b.id ? -1 : 1);
/** Result includes all bounded comparisons and honest unresolved/search status. */
export function allocate(input, rawPolicy = defaultPolicy(), options = {}) {
  const s = validateSnapshot(input),
    policy = validatePolicy(rawPolicy),
    mode = options.mode || 'auto';
  if (!['auto', 'fill-only'].includes(mode)) fail('Unknown allocation mode.');
  const reserved=peerHolds(s);
  const retained = s.assignments.filter((a) => fixed(a, s, mode) || reserved.has(a.demandId)),
    assigned = anchorDetails(retained, s, policy),
    retainedIds = new Set(retained.map((a) => a.demandId)),
    excluded = [],
    audit = [],
    backfill = [],
    layerRows = [];
  let comparisons = 0,
    exhausted = false,
    capacityCache = new Map();
  const gapFirst = policy.ranking === 'gap';
  const rotation = new Map(s.staff.map((p) => [p.staffId, p.rotation || 0]));
  let pickNumber = Math.max(0, ...rotation.values());
  const maxComparisons = Math.min(policy.maxComparisons, options.maxComparisons ?? policy.maxComparisons);
  const resolve=subjectRules(policy);
  const excludedDemands = s.demands.filter(
    (d) => !resolve(d).reliefRequired || matches(d.subject, policy.noReliefSubjects) || s.manualNoCover?.includes(d.id),
  );
  // A manual blank still needs cover. Show it in unresolved counts and
  // exclude it from every search, including continuity and backfill.
  const held=new Set(s.manualBlank);
  for (const id of reserved.keys()) if (!retainedIds.has(id)) held.add(id);
  const excludedKeys=new Set(excludedDemands.map(d=>d.id));
  const remaining = new Map(
    s.demands
      .filter((d) => !retainedIds.has(d.id) && !held.has(d.id) && !excludedKeys.has(d.id))
      .sort(demandOrder)
      .map((d) => [d.id, d]),
  );
  const staff = s.staff.map((p) => ({
    ...p, layer: resolveLayer(p, policy), subjectSet: new Set(p.subjectKeys ?? (p.subjects || []).map(subject=>resolve({subject}).key).filter(Boolean)),
  }));
  const byStaff = new Map(staff.map((p) => [p.staffId, p]));
  // One representative per outstanding period suffices for capacity. Removing
  // a lesson only affects this index when the last vacancy in that period goes.
  const active = new Map();
  for (const d of remaining.values()) {
    const entry = active.get(d.period);
    if (entry) entry.count++;
    else active.set(d.period, { demand: d, count: 1 });
  }
  function resolveDemand(d) {
    remaining.delete(d.id);
    if (--active.get(d.period).count) return;
    active.delete(d.period);
    for (const entry of capacityCache.values()) entry.eligiblePeriodSet?.delete(d.period);
  }
  // An opening quota is already net of earlier dates. Subtract today's
  // retained and new charges once. Ad hoc has no quota, so rank by fewest
  // duties within its pool. The pool goes first in a mixed priority layer.
  const priority = (p, state) =>
    p.dailyAdhoc && !p.hasBaseline
      ? Number.MAX_SAFE_INTEGER - state.rel.length
      : (quotaRemaining(p, state) ?? 0);
  for (const a of assigned) rotation.set(a.staffId, ++pickNumber);
  const assignedDuty = (p, d, layer, round, key) => ({
    id: `auto:${s.runId}:${d.id}`,
    demandId: d.id,
    staffId: p.staffId,
    period: d.period,
    subject: d.subject,
    lessonId: d.lessonId,
    classId: d.classId || null,
    groupId: d.groupId || null,
    venueId: d.venueId || null,
    blockKey: key,
    origin: 'automatic',
    status: 'draft',
    protected: false,
    charge: 1,
    layer: layer.id,
    round,
  });
  function candidates(unit, layer, list = assigned, members = staff.filter((x) => x.layer === layer.id)) {
    const candidates = [];
    const anchorIds = new Set(unit.anchors.map((a) => a.staffId));
    const demandIds = unit.demands.map((d) => d.id);
    const subjects = unit.demands.map(d=>resolve(d).key);
    if (anchorIds.size > 1) {
      excluded.push({
        demandIds,
        reason: 'incompatible-block-anchors',
      });
      return candidates;
    }
    const requiredLength = Math.max(unit.length, ...unit.anchors.map((a) => a.blockLength || 1));
    if (unit.anchors.some((a) => a.blockLength > 1 && unit.length !== a.blockLength)) {
      excluded.push({
        demandIds,
        reason: 'incompatible-layer-block-rule',
      });
      return candidates;
    }
    for (const p of members) {
      if (++comparisons > maxComparisons) {
        exhausted = true;
        break;
      }
      let cache = list === assigned ? capacityCache.get(p.staffId) : null;
      if (!cache) {
        const state = stateFor(p, list, policy);
        cache = { state, byPeriod: new Map(), eligiblePeriodSet: null };
        if (list === assigned) capacityCache.set(p.staffId, cache);
      }
      const single = (d) => {
        let result = cache.byPeriod.get(d.period);
        if (!result) {
          result = eligibility(p, [d], list, s, policy, layer, cache.state);
          cache.byPeriod.set(d.period, result);
        }
        return result;
      };
      const check =
        unit.demands.length === 1
          ? single(unit.demands[0])
          : eligibility(p, unit.demands, list, s, policy, layer, cache.state);
      const reasons = [...check.reasons];
      if (anchorIds.size && !anchorIds.has(p.staffId)) reasons.push('block-anchor');
      if (reasons.length) {
        audit.push({
          layer: layer.id,
          demandIds,
          staffId: p.staffId,
          reasons,
        });
        continue;
      }
      if (!cache.eligiblePeriodSet) {
        cache.eligiblePeriodSet = new Set();
        for (const { demand: d } of active.values()) {
          if (!cache.byPeriod.has(d.period) && ++comparisons > maxComparisons) {
            exhausted = true;
            break;
          }
          if (!single(d).reasons.length) cache.eligiblePeriodSet.add(d.period);
        }
      }
      if (exhausted) break;
      const { eligiblePeriodSet } = cache;
      const terms = [eligiblePeriodSet.size, check.remaining ?? 0];
      if (layer.maxTotal !== null) terms.push(layer.maxTotal - check.state.occupied.size);
      if (layer.maxRelief !== null) terms.push(layer.maxRelief - check.state.rel.length);
      const values = {
        dailyCapacity: [check.state.occupied.size, -Math.max(0, Math.min(...terms))],
        alternatives: [eligiblePeriodSet.size],
        weeklyRemaining: [-(check.remaining ?? 0)],
        rotation: [rotation.get(p.staffId)],
        subjectMatch: [subjects.every((subject) => p.subjectSet.has(subject)) ? -1 : 0],
        levelMatch: [unit.demands.every((d) => d.classId !== '' && (d.levels || [d.level]).length > 0 &&
          (d.levels || [d.level]).every(level => level && p.levels?.includes(level))) ? -1 : 0],
      };
      audit.push({
        layer: layer.id,
        demandIds,
        staffId: p.staffId,
        reasons: check.reasons,
        values,
        reliefCount: check.state.rel.length,
      });
      if (!check.reasons.length)
        candidates.push({
          p,
          values,
          round: check.state.rel.length,
          gap: priority(p, check.state),
          requiredLength,
        });
    }
    candidates.sort((a, b) => {
      if (gapFirst) {
        if (a.gap !== b.gap) return b.gap - a.gap;
        const turn = rotation.get(a.p.staffId) - rotation.get(b.p.staffId);
        if (turn) return turn;
      } else if (layer.spiral && a.round !== b.round) return a.round - b.round;
      for (const key of layer.preferences) {
        for (let i = 0; i < a.values[key].length; i++) {
          const diff = a.values[key][i] - b.values[key][i];
          if (diff) return diff;
        }
      }
      return a.p.staffId > b.p.staffId ? 1 : a.p.staffId < b.p.staffId ? -1 : 0;
    });
    return candidates;
  }
  // Observe a bounded sample at the decision point, before the winner is
  // added. Never re-rank, warm the search caches or spend allocation checks.
  // A later layer can have a different continuity rule, so count this layer only.
  let reviewBudget = options.review ? Math.min(4096,maxComparisons) : 0;
  let reviewUnits = 64;
  function poolAtSelection(unit, layer, members, cohort, ranked, firstCheck) {
    if (!reviewBudget || !reviewUnits) return;
    reviewUnits--;
    const [winner] = ranked;
    const alternatives = ranked.slice(1,4).map(candidate => ({
      staffId:candidate.p.staffId, compared:true,
      reason:decidingRule(layer,winner,candidate),
    }));
    // Record only this offer, not earlier attempts with a different load.
    // Count existing checks once, including the bounded review below.
    const checks = {rejected:0,rules:{}};
    if (unit.anchors.length) checks.heldPeriods = unit.anchors.map(a=>a.period);
    for (let i=firstCheck; i<audit.length; i++) {
      const {staffId,reasons} = audit[i];
      countRejection(checks,reasons,Number.isFinite(byStaff.get(staffId).actualWeeklyOccupied));
    }
    let eligible = ranked.length;
    const evidence = () => ({...checks,unchecked:members.length - eligible - checks.rejected});
    const considered = new Set(cohort);
    const anchored = unit.anchors[0]?.staffId;
    for (const p of members) {
      if (considered.has(p) || (anchored && anchored !== p.staffId)) continue;
      if (!reviewBudget) return { alternatives, checks:evidence() };
      reviewBudget--;
      const check = eligibility(p,unit.demands,assigned,s,policy,layer,capacityCache.get(p.staffId)?.state);
      if (check.reasons.length) {
        countRejection(checks,check.reasons,Number.isFinite(p.actualWeeklyOccupied));
        continue;
      }
      eligible++;
      if (alternatives.length === 3) continue;
      const adHoc = person => person.dailyAdhoc && !person.hasBaseline;
      const reason = !gapFirst ? 'later spiral round' :
        priority(p,check.state) === winner.gap ? 'later rotation' :
        adHoc(winner.p) ? (adHoc(p) ? 'more duties' : 'daily ad hoc priority') : 'lower remaining R';
      alternatives.push({staffId:p.staffId, compared:false, reason});
    }
    return { eligible, alternatives, checks:evidence() };
  }
  function decidingRule(layer,a,b) {
    return layer.preferences.find(key => a.values[key].some((value,i) => value !== b.values[key][i])) || 'staff ID';
  }
  for (const layer of policy.layers) {
    layerRows.push({
      layer: layer.id,
      staffIds: staff.filter((p) => p.layer === layer.id).map((p) => p.staffId),
    });
    // Each layer exhausts its own opportunities before the next layer runs.
    // Index the units once. Fixed commitments count from the first round.
    // A group's eligibility can only shrink as assignments are added.
    const members = staff.filter((p) => p.layer === layer.id);
    if (!members.length) continue;
    const rank = (p, state) => gapFirst ? priority(p, state) : layer.spiral ? -state.rel.length : 0;
    const ranks = new Map(members.map((p) => [p.staffId, rank(p, stateFor(p, assigned, policy))]));
    const units = unitsFor([...remaining.values()], layer, assigned).sort(
      (a, b) => demandOrder(a.demands[0],b.demands[0]),
    );
    capacityCache.clear();
    const open = new Set(units);
    const blocked = new Map(units.map((u) => [u, new Set()]));
    // Rank the whole pool before choosing a period. In a spiral a teacher
    // with one duty must wait even if a colleague can only cover a later lesson.
    while (open.size && !exhausted) {
      const largest = Math.max(...ranks.values());
      if (!Number.isFinite(largest)) break;
      const tied = members.filter((p) => ranks.get(p.staffId) === largest);
      const turn = Math.min(...tied.map((p) => rotation.get(p.staffId)));
      const cohort = gapFirst ? tied.filter((p) => rotation.get(p.staffId) === turn) : tied;
      let choice;
      for (const unit of open) {
        const skip = blocked.get(unit);
        const firstCheck = audit.length;
        const list = candidates(
          unit,
          layer,
          assigned,
          cohort.filter((p) => !skip.has(p.staffId)),
        );
        if (!list.length) for (const p of cohort) skip.add(p.staffId);
        if (skip.size === members.length) open.delete(unit);
        if (exhausted) break;
        if (list.length) {
          const [candidate, runnerUp] = list;
          const tieBreak = runnerUp && decidingRule(layer,candidate,runnerUp);
          const pool = poolAtSelection(unit,layer,members,cohort,list,firstCheck);
          choice = { unit, candidate, eligible: list.length, tieBreak, pool };
          break;
        }
      }
      if (exhausted) break;
      if (!choice) {
        for (const p of cohort) ranks.set(p.staffId, -Infinity);
        continue;
      }
      const { unit, candidate: c } = choice;
      open.delete(unit);
      for (const d of unit.demands) {
        assigned.push({ ...assignedDuty(c.p, d, layer, c.round, unit.key), blockLength: c.requiredLength });
        resolveDemand(d);
      }
      ranks.set(c.p.staffId, rank(c.p, stateFor(c.p, assigned, policy)));
      const previousTurn = rotation.get(c.p.staffId);
      rotation.set(c.p.staffId, ++pickNumber);
      capacityCache.delete(c.p.staffId);
      audit.push({
        selected: c.p.staffId,
        eligible: choice.eligible,
        ...(choice.pool && { pool:choice.pool }),
        tieBreak: choice.tieBreak,
        gap: c.p.dailyAdhoc && !c.p.hasBaseline ? null : c.gap,
        turn: previousTurn,
        occupied: c.values.dailyCapacity[0],
        feasible: -c.values.dailyCapacity[1],
        layer: layer.id,
        round: c.round,
        demandIds: unit.demands.map((d) => d.id),
        blockJump: unit.demands.length,
      });
    }
  }
  // Find a short exchange path from a gap to an available replacement.
  // Each teacher moves at most once per path. Do not change the schedule
  // until every displaced duty has cover, including the last one.
  if (!exhausted && remaining.size && options.backfill !== false) {
    const demands = new Map(s.demands.map(d=>[d.id,d]));
    const layers = new Map(policy.layers.map((layer,i)=>[layer.id,i]));
    const excludedIds=new Set([...held,...excludedDemands.map(d=>d.id)]);
    // A displaced singleton can become part of an earlier anchored
    // teaching block in its new layer. Check the whole proposed exchange
    // before changing the draft, just as we check the final adapter result.
    function preservesBlocks(steps,last) {
      const displaced=new Set(steps.map(step=>step.old));
      const proposed=assigned.filter(a=>!retainedIds.has(a.demandId) && !displaced.has(a));
      proposed.push(...steps.map(step=>step.moved),last);
      return keepsContinuity(s,policy,retained,excludedIds,proposed);
    }
    const movable = a => a.origin==='automatic' && !retainedIds.has(a.demandId) &&
      a.blockLength===1;
    // A chain adds exactly one duty to its final teacher. No rearrangement
    // can increase the final teacher's R or remove a daily limit.
    // Use all possible periods, including today's gaps. Each exchange
    // changes only the teachers it moves and the final replacement.
    const periods=new Map();
    for (const a of assigned) if (movable(a)) periods.set(a.period,demands.get(a.demandId));
    for (const d of remaining.values()) periods.set(d.period,d);
    function canFinish(p) {
      const layer=policy.layers[layers.get(p.layer)];
      if (exhausted || !layer || !p.available.length) return false;
      const state=stateFor(p,assigned,policy);
      if (!(quotaRemaining(p,state)>=1) ||
          (layer.maxRelief!==null && state.rel.length>=layer.maxRelief) ||
          (layer.maxTotal!==null && state.occupied.size>=layer.maxTotal)) return false;
      for (const period of p.available) {
        if (state.occupied.has(period) || !periods.has(period)) continue;
        if (++comparisons>maxComparisons) {
          exhausted=true;
          return false;
        }
        if (!eligibility(p,[periods.get(period)],assigned,s,policy,layer,state).reasons.length) return true;
      }
      return false;
    }
    function exchange(gap,spare) {
      if (s.startedPeriods?.includes(gap.period)) return;
      const queue=[{vacancy:gap,firstLayer:0,path:[]}];
      const visited=new Set();
      for (const {vacancy,firstLayer,path} of queue) {
        for (const old of assigned) {
          const index=layers.get(old.layer);
          if (!movable(old) || index<firstLayer || visited.has(old.demandId) ||
              path.some(step=>step.old.staffId===old.staffId)) continue;
          const person=byStaff.get(old.staffId), layer=policy.layers[index];
          if (!person.available.includes(vacancy.period) || layer.continuity[normal(vacancy.subject)]>1) continue;
          if (++comparisons>maxComparisons) {
            exhausted=true;
            return;
          }
          // Earlier moves affect other teachers only. Check this teacher
          // against every other assignment, including retained work.
          const rest=assigned.filter(a=>a!==old);
          const check=eligibility(person,[vacancy],rest,s,policy,layer);
          if (check.reasons.length) continue;
          visited.add(old.demandId);
          const moved={...assignedDuty(person,vacancy,layer,check.state.rel.length,blockKey(vacancy)),blockLength:1};
          const steps=[...path,{old,moved}];
          const source=demands.get(old.demandId);
          const unit={demands:[source],key:blockKey(source),anchors:[],length:1};
          for (const lower of policy.layers.slice(index)) {
            if (lower.continuity[normal(source.subject)]>1) continue;
            const members=spare.filter(p=>p.layer===lower.id && !steps.some(step=>step.old.staffId===p.staffId));
            const [choice]=candidates(unit,lower,assigned,members);
            if (exhausted) return;
            if (!choice) continue;
            const last={...assignedDuty(choice.p,source,lower,choice.round,unit.key),blockLength:1};
            if (preservesBlocks(steps,last)) return {steps,last};
          }
          queue.push({vacancy:source,firstLayer:index,path:steps});
        }
      }
    }
    const spareIds=new Set(assigned.some(movable) ? staff.filter(canFinish).map(p=>p.staffId) : []);
    for (const gap of remaining.values()) {
      if (exhausted || !spareIds.size) break;
      const solution=exchange(gap,staff.filter(p=>spareIds.has(p.staffId)));
      if (exhausted) break;
      if (!solution) continue;
      const {steps,last}=solution;
      for (const [i,{old,moved}] of steps.entries()) {
        const replacement=steps[i+1]?.moved || last;
        assigned.splice(assigned.indexOf(old),1,moved,...(i===steps.length-1?[last]:[]));
        backfill.push({
          fromDemandId:old.demandId,toDemandId:moved.demandId,movedStaffId:moved.staffId,
          replacementStaffId:replacement.staffId,reason:'preserve-higher-layer-use',
        });
      }
      resolveDemand(gap);
      capacityCache.clear();
      if (remaining.size) for (const {staffId} of [last,...steps.map(step=>step.moved)]) {
        if (canFinish(byStaff.get(staffId))) spareIds.add(staffId);
        else spareIds.delete(staffId);
      }
    }
  }
  return {
    schemaVersion: 1,
    engineVersion: ENGINE_VERSION,
    schoolId: s.schoolId,
    date: s.date,
    runId: s.runId,
    inputDigest: s.inputDigest,
    revisions: clone(s.revisions || {}),
    policyVersion: policy.version,
    assignments: assigned.filter((a) => !retainedIds.has(a.demandId)),
    retained: clone(retained),
    unresolved: [...remaining.values()].map((d) => ({
      demandId: d.id,
      reason: exhausted ? 'search-budget' : 'no-valid-assignment-found',
    })).concat([...held].map(demandId=>({demandId,reason:reserved.has(demandId)?'pending-peer':'manual-blank'}))),
    noRelief: excludedDemands.map((d) => d.id),
    layers: layerRows,
    comparisons: audit,
    exclusions: excluded,
    backfill,
    search: {
      status: exhausted ? 'bounded' : 'complete-greedy-with-bounded-backfill',
      comparisons: Math.min(comparisons, maxComparisons),
      budget: maxComparisons,
      optimalityProven: false,
    },
  };
}
/** Validate any engine adapter's output independently before it can reach storage. */
export function validateProposal(snapshot, rawPolicy, proposal, options = {}) {
  const s = validateSnapshot(snapshot),
    p = validatePolicy(rawPolicy);
  if (
    !proposal ||
    proposal.schemaVersion !== 1 ||
    proposal.date !== s.date ||
    proposal.policyVersion !== p.version ||
    proposal.schoolId !== s.schoolId ||
    proposal.runId !== s.runId ||
    proposal.inputDigest !== s.inputDigest ||
    JSON.stringify(proposal.revisions) !== JSON.stringify(s.revisions || {}) ||
    !Array.isArray(proposal.assignments) ||
    !Array.isArray(proposal.retained)
  )
    fail('Engine response is not bound to its snapshot.');
  const reserved=peerHolds(s);
  const expected = s.assignments.filter((a) => fixed(a, s, options.mode || 'auto') || reserved.has(a.demandId));
  if (JSON.stringify(proposal.retained) !== JSON.stringify(expected))
    fail('Engine changed a protected commitment.');
  const resolve=subjectRules(p);
  const excluded = new Set(
      s.demands
        .filter((d) => !resolve(d).reliefRequired || matches(d.subject, p.noReliefSubjects) || s.manualNoCover?.includes(d.id))
        .map((d) => d.id),
    ),
    used = new Set(expected.map((a) => a.demandId)),
    list = clone(expected);
  for (const a of proposal.assignments) {
    const d = s.demands.find((d) => d.id === a.demandId),
      person = s.staff.find((p) => p.staffId === a.staffId),
      layer = p.layers.find((l) => l.id === resolveLayer(person || {}, p));
    if (
      !d ||
      !person ||
      !layer ||
      used.has(d.id) ||
      excluded.has(d.id) || s.manualBlank?.includes(d.id) || reserved.has(d.id) ||
      a.subject !== d.subject ||
      a.lessonId !== d.lessonId ||
      a.period !== d.period ||
      a.charge !== 1 ||
      a.origin !== 'automatic' ||
      a.status !== 'draft' ||
      a.protected !== false ||
      (a.classId || null) !== (d.classId || null) ||
      (a.groupId || null) !== (d.groupId || null) ||
      (a.venueId || null) !== (d.venueId || null) ||
      !integer(a.round, 0, 4000) ||
      a.layer !== layer.id ||
      a.blockKey !== blockKey(d) ||
      (a.blockLength ?? 1) !== (layer.continuity[normal(d.subject)] || 1)
    )
      fail('Engine response contains invalid or duplicate cover.');
    if (eligibility(person, [d], list, s, p, layer).reasons.length)
      fail('Engine response violates an allocation limit.');
    used.add(d.id);
    list.push(a);
  }
  if (!keepsContinuity(s,p,expected,new Set([...excluded,...(s.manualBlank || []),...reserved.keys()]),proposal.assignments))
    fail('Engine response split a continuous block.');
  const missing = s.demands
    .filter((d) => !used.has(d.id) && !excluded.has(d.id))
    .map((d) => d.id)
    .sort();
  if (
    !Array.isArray(proposal.unresolved) ||
    JSON.stringify(proposal.unresolved.map((x) => x.demandId).sort()) !== JSON.stringify(missing)
  )
    fail('Engine response omitted an unresolved demand.');
  return proposal;
}
export function runEngine(snapshot, policy, options = {}, engine = allocate) {
  return validateProposal(
    snapshot,
    policy,
    engine(clone(snapshot), clone(policy), clone(options)),
    options,
  );
}
