import { rolesOf, ids, shortName } from './teacher-policy.js';
export const offloadFields = {
  targets: 'Applies to',
  rate: 'Offload %',
  acting: 'Acting offload %',
  cap: 'Weekly cap',
  notes: 'Notes',
};
export const emptyFactor = { targets: '', rate: '', acting: '', cap: '', notes: '' };
export function optionsFor(plan) {
  return [
    ...plan.appointments.map((a) => ['Appointment', a, 'a:']),
    ...plan.groups.map((g) => [g.employment ? 'Employment' : 'Group', g, 'g:']),
  ]
    .filter(([, r]) => r.short || r.name)
    .map(([kind, r, prefix]) => ({
      key: prefix + r.id,
      kind,
      short: r.short || r.name,
      label: kind + ': ' + (r.short || r.name),
      name: r.name,
    }));
}
export function targetText(value, options) {
  return options.find((o) => o.key === value)?.label ?? (value ? 'Unavailable' : '');
}
export function factorErrors(rows, plan) {
  const allowed = new Set(optionsFor(plan).map((o) => o.key));
  const issues = [],
    seen = new Map();
  rows.forEach((row, i) => {
    function issue(key, message) {
      issues.push({ id: row.id, key, label: 'Row ' + (i + 1) + ' · ' + message });
    }
    const key = row.targets;
    if (!allowed.has(key)) issue('targets', 'Choose a saved appointment or group.');
    if (key && seen.has(key)) issue('targets', 'Already used in row ' + seen.get(key) + '.');
    seen.set(key, i + 1);
    for (const field of ['rate', 'acting']) {
      const v = row[field].trim();
      if (v && (!/^\d+(?:\.\d+)?%?$/.test(v) || parseFloat(v) > 100))
        issue(field, offloadFields[field] + ' must be between 0 and 100.');
    }
    const cap = row.cap.trim();
    if (cap && (!/^\d+(?:\.(?:0|5)0*)?$/.test(cap) || !Number.isSafeInteger(Number(cap) * 2)))
      issue('cap', 'Use whole or half periods for Weekly cap.');
    if (row.notes.length > 4000 || row.notes.includes('\0'))
      issue('notes', 'Use up to 4000 characters for Notes.');
  });
  return issues;
}
export function importFactors(matrix, rows, plan, other) {
  const options = optionsFor(plan);
  const next = structuredClone(rows),
    seen = new Set();
  for (const [targets, rate, acting, cap, notes] of matrix) {
    const matches = options.filter((o) => o.label.toLowerCase() === targets.trim().toLowerCase());
    if (matches.length !== 1) throw Error('Check Applies to: ' + targets);
    const ids = matches[0].key;
    if (seen.has(ids)) throw Error('Duplicate Applies to: ' + targets);
    seen.add(ids);
    const existing = next.find((r) => r.targets === ids);
    const row = { targets: ids, rate, acting, cap, notes };
    if (existing) {
      for (const field of Object.keys(row))
        if (row[field] !== existing[field] && other(existing.id, field))
          throw Error('Cell in use: ' + targets);
      Object.assign(existing, row);
    } else next.push({ id: crypto.randomUUID(), ...row });
  }
  if (next.length > 500) throw Error('Maximum of 500 rows.');
  const [problem] = factorErrors(next, plan);
  if (problem) throw Error(problem.label);
  return next;
}

// Each appointment or group can contribute at most once, even via several memberships.
export function teacherOffload(plan, { appointments = [], acting = [], groups = [], custom = null }, breakdown) {
  if (custom !== null) return { ...custom, custom: true };
  const direct = new Set(groups);
  const actingGroups = new Set();
  for (const id of appointments) for (const group of plan.memberships?.[id] ?? []) direct.add(group);
  for (const id of acting) for (const group of plan.memberships?.[id] ?? []) actingGroups.add(group);
  let retained = 1,
    cap = null;
  for (const rule of plan.offloads ?? []) {
    const id = rule.targets.slice(2);
    const role = rule.targets.startsWith('a:');
    const regular = role ? appointments.includes(id) : direct.has(id);
    const temporary = role ? acting.includes(id) : actingGroups.has(id);
    if (!regular && !temporary) continue;
    let rate = rule.rate;
    if (!regular) {
      const item = (role ? plan.appointments : plan.groups)?.find((x) => x.id === id);
      const title = item ? shortName(item).trim().toUpperCase() : '';
      const fallback = /^HOD\b/.test(title) ? 20 : /^(SH|JNR KP)/.test(title) ? 0 : rule.rate;
      rate = rule.acting || fallback;
    }
    if (breakdown) {
      const item = (role ? plan.appointments : plan.groups)?.find((x) => x.id === id);
      const label = (regular ? '' : 'Acting ') + (role ? 'appointment' : 'group');
      breakdown.push({ label: label + ' · ' + (item ? shortName(item) : 'Unnamed'), rate: parseFloat(rate) || 0, cap: rule.cap });
    }
    retained *= 1 - (parseFloat(rate) || 0) / 100;
    if (rule.cap != null && rule.cap !== '') cap = Math.min(cap ?? Infinity, Number(rule.cap));
  }
  return { percent: +((1 - retained) * 100).toFixed(10), cap, custom: false };
}

// Apply each eligible subject once. A manual percentage replaces the combined rate.
// An explicitly cleared percentage stays blank until a role or employment edit.
export function effectiveOffload(plan, teacher, periods = new Map(), breakdown) {
  const base = teacherOffload(plan, { ...rolesOf(teacher), groups: ids(teacher.employmentIds) }, breakdown);
  let retained = 1 - base.percent / 100;
  for (const [id, count] of periods) {
    const rule = plan.specifics?.[id]?.offload;
    if (!rule || !(count > 0)) continue;
    if (breakdown) {
      const subject = plan.subjects.find((s) => s.id === id);
      const label = 'Subject · ' + (subject ? shortName(subject) : 'Unnamed');
      breakdown.push(rule.endsWith('%') ? { label, rate: parseFloat(rule) } : { label, cap: parseFloat(rule) });
    }
    if (rule.endsWith('%')) retained *= 1 - parseFloat(rule) / 100;
    else base.cap = Math.min(base.cap ?? Infinity, parseFloat(rule));
  }
  const value = teacher.manualOffload ?? 'auto';
  const custom = value !== 'auto';
  return {
    percent: custom ? parseFloat(value) || 0 : +((1 - retained) * 100).toFixed(10),
    cap: base.cap,
    custom,
  };
}
