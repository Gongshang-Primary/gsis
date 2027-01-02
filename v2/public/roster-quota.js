import { pd as isPD, isDevelopment, developmentGroups, placedGroup } from './development.js';
// Roster owns these preferences. Never read a saved relief calculation from Deploy.
import { ftSubject, tgLoad } from './ip-policy.js';
import { normalLoad } from './load-policy.js';
import { canDeploy, ids, groupIds, shortName, rolesOf } from './teacher-policy.js';
import { dutyTotals } from './safety-policy.js';
import { effectiveOffload, teacherOffload } from './offloads.js';

const specialistNames = ['PE', 'Art', 'Music'];
const nonnegative = (n) => Number.isFinite(n) && n >= 0;
const code = (item) =>
  String(shortName(item) ?? '')
    .trim()
    .toUpperCase();
const record = (x) => x && typeof x === 'object' && !Array.isArray(x);
const budgetMatch = /^(4\/5|PTES|FAJT|CAJT)$/;

// A Deploy cap is separate from weekly R. The baseline alone cannot prove
// how many periods have already been covered when a teacher joins the day.
export function openingCap(row, given = null) {
  const cap = row.cap ?? row.actualWeeklyCap;
  const ut = row.employment === 'UT' || row.group === 'UT' || row.employmentTags?.includes('UT');
  if (!ut && !row.employmentCapRequired && cap == null) return {};
  const verified = nonnegative(cap) && !row.reason && nonnegative(row.capWorkload) &&
    Number.isSafeInteger(given) && given >= 0;
  return {
    employmentCapRequired: true,
    actualWeeklyCap: nonnegative(cap) ? cap : null,
    actualWeeklyOccupied: verified ? row.capWorkload + given : null,
  };
}

export function defaultQuotaSettings() {
  return {
    weeklyPeriods: 84,
    fourFifthsFraction: 0.8,
    fajtWeeklyPeriods: 65,
    timetablePeriods: 60,
    siuePercent: 190,
    siuePercentBySpecialism: { PE: 90, Art: 90, Music: 90 },
  };
}

export function validateQuotaSettings(value) {
  const defaults = defaultQuotaSettings();
  if (!record(value) || Object.keys(value).some((k) => !Object.hasOwn(defaults, k)))
    throw Error('Check the relief calculation settings.');
  for (const key of ['weeklyPeriods', 'timetablePeriods', 'fajtWeeklyPeriods']) {
    if (!nonnegative(value[key]) || !value[key])
      throw Error('Enter positive weekly budgets and timetable periods.');
  }
  if (value.timetablePeriods > value.weeklyPeriods)
    throw Error('Timetable periods cannot exceed the full weekly budget.');
  if (value.timetablePeriods > 100 || value.fajtWeeklyPeriods > 100)
    throw Error('The roster accepts at most 100 relief periods per week.');
  if (!nonnegative(value.fourFifthsFraction) || !value.fourFifthsFraction || value.fourFifthsFraction > 1)
    throw Error('Use a part time fraction greater than zero and at most one.');
  if (!nonnegative(value.siuePercent)) throw Error('Use a nonnegative general SIUE percentage.');
  const rates = value.siuePercentBySpecialism;
  if (!record(rates) || Object.keys(rates).some((k) => !specialistNames.includes(k)))
    throw Error('Specialist SIUE applies to PE, Art and Music.');
  const normalized = {};
  for (const k of specialistNames) {
    const rate = rates[k];
    if (rate != null && rate !== '' && !nonnegative(rate))
      throw Error('Enter a nonnegative ' + k + ' SIUE percentage or leave it blank.');
    normalized[k] = rate === '' ? null : (rate ?? null);
  }
  return { ...value, siuePercentBySpecialism: normalized };
}

function specialistTags(plan, teacher) {
  const selected = new Set(ids(teacher.subjectIds)),
    matches = new Set();
  for (const subject of plan.subjects) {
    const s = plan.specifics?.[subject.id];
    if (!selected.has(subject.id) || !s?.specialist) continue;
    for (const token of [
      code(subject),
      String(s.suffix || '')
        .trim()
        .toUpperCase(),
    ]) {
      if (token === 'PHE') matches.add('PE');
      else matches.add(token);
    }
  }
  return specialistNames.filter((k) => matches.has(k.toUpperCase()));
}

// Layer membership comes from published IDs. A timetable name, a custom
// suffix and the amount of offload are never evidence of a role.
function appointmentGroup(plan, teacher) {
  const selected = new Set(ids(teacher.appointmentId));
  const appointments = plan.appointments.filter(a => selected.has(a.id));
  const linked = new Set(appointments.flatMap(a => plan.memberships?.[a.id] || []));
  const groups = plan.groups.filter(g => linked.has(g.id)).map(code);
  const titles = appointments.map(code);
  if (groups.includes('HOD') || titles.some(t => /^HOD\b/.test(t))) return 'HOD';
  if (groups.includes('BT') || titles.includes('BT')) return 'BT';
}

// Weekly budgets and caps still use employment. Only new staff rows need
// this allocation group. Existing dates retain their reviewed group.
export function rosterGroup(row) {
  if (row.employment !== 'Full time') return row.employment;
  if (row.employmentTags?.includes('BT')) return 'BT';
  if (row.employmentTags?.includes('HOD')) return 'HOD';
  return row.appointmentGroup || 'EO';
}

function employmentFor(plan, t) {
  const groups = groupIds(t, plan),
    appointments = ids(t.appointmentId);
  const tags = new Set(plan.groups.filter((g) => groups.has(g.id) && g.employment).map(code));
  for (const item of plan.appointments)
    if (appointments.includes(item.id) && /^(4\/5|PTES|FAJT|CAJT|SRE|UT)$/.test(code(item)))
      tags.add(code(item));
  const part = tags.has('4/5') || tags.has('PTES');
  const adjunct = tags.has('FAJT') || tags.has('CAJT');
  const employment = part
    ? '4/5'
    : tags.has('FAJT')
      ? 'FAJT'
      : tags.has('CAJT')
        ? 'CAJT'
        : tags.has('SRE')
          ? 'SRE'
          : tags.has('UT')
            ? 'UT'
            : 'Full time';
  return { employment, employmentTags: [...tags], ambiguous: part && adjunct, full: !part && !adjunct };
}

function offloadBasis(plan, teacher, periods, percent, cap) {
  const labels = [];
  const automatic = (teacher.manualOffload ?? 'auto') === 'auto';
  if (!automatic) labels.push(teacher.manualOffload === '' ? 'Cleared offload' : 'Custom ' + percent + '%');
  const roles = { ...rolesOf(teacher), groups: ids(teacher.employmentIds) };
  for (const rule of plan.offloads) {
    const match = teacherOffload({ ...plan, offloads: [rule] }, roles);
    if (!(automatic && match.percent) && match.cap == null) continue;
    const role = rule.targets.startsWith('a:');
    const id = rule.targets.slice(2);
    const item = (role ? plan.appointments : plan.groups).find((x) => x.id === id);
    if (!item) continue;
    const acting = role
      ? roles.acting.includes(id)
      : !roles.groups.includes(id) && !roles.appointments.some((a) => plan.memberships?.[a]?.includes(id));
    const name = (acting ? 'Ag. ' : '') + shortName(item);
    if (automatic && match.percent) labels.push(name + ' ' + match.percent + '%');
    if (match.cap != null && match.cap === cap) labels.push(name + ' cap ' + cap);
  }
  for (const s of plan.subjects) {
    const rule = plan.specifics?.[s.id]?.offload;
    if (!rule || !(periods.get(s.id) > 0)) continue;
    if (rule.endsWith('%') && automatic) labels.push(shortName(s) + ' ' + rule);
    if (!rule.endsWith('%') && parseFloat(rule) === cap) labels.push(shortName(s) + ' cap ' + cap);
  }
  return labels.join(', ');
}

// Use the published assignment ledger. No personal data apart from the roster ID,
// timetable name and the categories required to explain the quota leaves this step.
export function quotaInputs(plan) {
  if (!plan)
    return { staff: [], demand: 0, headcount: 0, average: null, reason: 'No published Deploy plan.' };
  const source = { appointments: [], groups: [], subjects: [], teachers: [], loads: [], ...plan };
  const development = developmentGroups(source);
  const subjects = new Map(source.subjects.map((s) => [s.id, s]));
  const rows = new Map((source.ip?.rows || []).map((row) => [row.id, row]));
  const duties = dutyTotals(source.safety || []);
  const ledger = new Map(
    source.teachers
      .filter(canDeploy)
      .map((t) => [t.id, { t, periods: new Map(), teaching: 0, form: 0, other: 0, pd: 0, missing: new Set() }]),
  );
  let teachingMissing = false;
  for (const a of source.ip?.assignments || []) {
    const person = ledger.get(a.teacherId);
    const subject = subjects.get(a.subjectId);
    if (!person || !subject) {
      teachingMissing = true;
      continue;
    }
    const row = rows.get(a.rowId) || a;
    if (placedGroup(development.get(a.teacherId)?.groups, subject, row)) continue;
    const category = isDevelopment(source, subject) ? 'pd' :
      ftSubject(subject) || code(subject) === 'FORM'
        ? 'form'
        : (source.specifics?.[subject.id]?.teaching ?? !isPD(subject)) === false
          ? 'other'
          : 'teaching';
    const raw =
      row.weeklyPeriods !== '' && row.weeklyPeriods != null
        ? normalLoad(row.weeklyPeriods)
        : tgLoad(source, row.levels ?? [row.level], subject.id, row.referenceLevel);
    if (raw == null || raw === '' || raw === 'n/a') {
      person.missing.add(shortName(subject));
      if (category === 'teaching') teachingMissing = true;
      continue;
    }
    const load = Number(raw);
    person[category] += load;
    person.periods.set(subject.id, (person.periods.get(subject.id) || 0) + load);
  }
  // The scaled employment budgets already account for reduced working time.
  // Preserve weekly caps and the teacher's explicit override.
  const budgetRules = new Set(
    [...source.groups, ...source.appointments]
      .filter((item) => budgetMatch.test(code(item)))
      .map((item) => item.id),
  );
  const rules = {
    ...source,
    offloads: (source.offloads || []).map((r) =>
      budgetRules.has(r.targets.slice(2)) ? { ...r, rate: '0', acting: '0' } : r,
    ),
  };
  let total = 0,
    headcount = 0,
    employmentMissing = false;
  const staff = [];
  for (const { t, periods, teaching, form, other, pd: assignedPD, missing } of ledger.values()) {
    const { employment, employmentTags, ambiguous, full } = employmentFor(source, t);
    if (ambiguous) employmentMissing = true;
    if (full) headcount++;
    total += teaching;
    const { percent, cap } = effectiveOffload(rules, t, periods);
    const groups = development.get(t.id);
    const pd = assignedPD + (groups?.periods ?? 0);
    const reason = missing.size ? 'Missing weekly load for ' + [...missing].join(', ') + '.' : '';
    staff.push({
      id: t.staffId || t.id,
      name: t.ttbName,
      teaching,
      form,
      pd,
      duties: duties.get(t.id) || 0,
      other: other + (groups?.other ?? 0),
      offload: percent / 100,
      cap,
      employment,
      employmentTags,
      appointmentGroup: appointmentGroup(source,t),
      specialists: specialistTags(source, t),
      reason,
      details: offloadBasis(rules, t, periods, percent, cap),
    });
  }
  const reason = teachingMissing
    ? 'Assigned teaching demand is incomplete.'
    : employmentMissing
      ? 'Resolve conflicting employment tags.'
      : headcount
        ? ''
        : 'No eligible full time teachers.';
  return {
    staff,
    demand: teachingMissing ? null : total,
    headcount,
    average: reason ? null : total / headcount,
    reason,
  };
}

const show = (n) => Number(n.toFixed(5));
export function calculateQuotas(inputs, settings = defaultQuotaSettings()) {
  const cfg = validateQuotaSettings(settings);
  const average = inputs.average;
  return inputs.staff.map((t) => {
    const { teaching, form, pd, duties, other, offload, cap } = t;
    const tags = new Set([...(t.employmentTags || []), t.employment]);
    const sre = tags.has('SRE');
    const adjunct = tags.has('FAJT') || tags.has('CAJT') || (sre && teaching > 0);
    const budget = adjunct
      ? cfg.fajtWeeklyPeriods
      : cfg.weeklyPeriods * (tags.has('4/5') ? cfg.fourFifthsFraction : 1);
    const factor = adjunct ? 1 : cfg.timetablePeriods / cfg.weeklyPeriods;
    const rates = cfg.siuePercentBySpecialism;
    const chosen = specialistNames
      .filter((k) => t.specialists?.includes(k) && rates[k] != null)
      .sort((a, b) => rates[a] - rates[b])[0];
    const siuePercent = rates[chosen] ?? cfg.siuePercent;
    const capBasis = tags.has('UT') ? 'total' : 'teaching';
    const base = { ...t, budget, factor, siuePercent, siueBasis: chosen || 'general', capBasis };
    const missing = (reason) => ({
      ...base,
      reason,
      details: reason,
      quota: null,
      weight: null,
      allowance: null,
      siuePeriods: null,
      rawQuota: null,
      normalQuota: null,
      capWorkload: null,
      capHeadroom: null,
      capApplied: false,
    });
    if (t.reason) return missing(t.reason);
    if (sre && teaching === 0) return missing('Daily SRE has no weekly relief quota.');
    if (!nonnegative(average)) return missing(inputs.reason || 'Teaching average unavailable.');
    if (![teaching, form, pd, duties, other, offload].every(nonnegative) || offload > 1)
      return missing('Workload data is incomplete.');
    if (cap != null && !nonnegative(cap)) return missing('Invalid weekly cap.');
    const capWorkload = form + teaching + (capBasis === 'total' ? pd + duties + other : 0);
    const capHeadroom = cap == null ? null : Math.max(0, cap - capWorkload);
    const allowance = offload * average;
    const siuePeriods = ((teaching + allowance) * siuePercent) / 100;
    // Keep the V1 operation order, including a single final floor after applying the cap.
    const weight = form + pd + duties + other + teaching + allowance + siuePeriods;
    const rawQuota = factor * (budget - weight);
    if (!nonnegative(weight) || !Number.isFinite(rawQuota))
      return missing('Workload exceeds the calculation range.');
    const normalQuota = Math.floor(Math.max(0, rawQuota));
    const quota = Math.floor(Math.max(0, Math.min(rawQuota, capHeadroom ?? Infinity)));
    const details =
      (t.details ? t.details + '. ' : '') +
      'SIUE ' +
      siuePercent +
      '% (' +
      (chosen || 'general') +
      '). OF allowance = ' +
      show(offload * 100) +
      '% × ' +
      show(average) +
      ' = ' +
      show(allowance) +
      '. W = ' +
      form +
      ' + ' +
      pd +
      ' + ' +
      duties +
      ' + ' +
      other +
      ' + (1 + ' +
      siuePercent +
      '%) × (' +
      teaching +
      ' + ' +
      show(allowance) +
      ') = ' +
      show(weight) +
      '. Normal R = floor(max(0, ' +
      (adjunct ? '1' : '('+cfg.timetablePeriods+' / '+cfg.weeklyPeriods+')') +
      ' × (' +
      budget +
      ' − ' +
      weight +
      '))) = ' +
      normalQuota +
      '.' +
      (cap == null
        ? ''
        : ' Cap headroom = max(0, ' + cap + ' − ' + capWorkload + ') = ' + capHeadroom + '.') +
      (tags.has('UT') && cap == null ? ' Missing UT cap in Deploy. Auto relief is unavailable.' : '') +
      ' Weekly R = ' +
      quota +
      '.';
    return {
      ...base,
      reason: '',
      weight,
      allowance,
      siuePeriods,
      rawQuota,
      normalQuota,
      capWorkload,
      capHeadroom,
      capApplied: quota < normalQuota,
      offloadDescription: t.details || '',
      missingUtCap: tags.has('UT') && cap == null,
      quota,
      details,
    };
  });
}
