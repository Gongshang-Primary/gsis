// Legacy plans represent professional development through PLT memberships.
// A teacher with two roles in one group receives only one allocation.
export const pd = s => s.id === 'da7a0002-0000-4000-8000-000000000030' ||
  (s.short || s.name || '').trim().toUpperCase() === 'PD';
export const imp = s => (s.short || s.name || '').trim().toUpperCase() === 'IMP';

export function developmentGroups(plan, placements = plan.placements?.plts) {
  const regular = plan.subjects?.find(pd);
  const induction = plan.subjects?.find(imp);
  const people = new Map();
  for (const group of plan.plts || []) {
    const subject = group.imp && induction ? induction : regular;
    const enabled = !subject || (plan.specifics?.[subject.id]?.staffDevt ?? pd(subject));
    for (const id of new Set(Object.values(placements?.[group.id] || {}).flat())) {
      if (!people.has(id)) people.set(id, { groups: [], periods: 0, other: 0 });
      const person = people.get(id);
      person.groups.push(group);
      person[enabled ? 'periods' : 'other'] += plan.pdPeriods ?? 2;
    }
  }
  return people;
}

// PD comes from group placements. A separate IMP subject may also appear
// in IP. Prefer its group membership where both represent the same duty.
export function hasImpGroup(groups, id, row) {
  return groups.get(id)?.groups.some(g => g.imp &&
    (g.id === row.id || (g.name && row.name && g.name.trim().toLowerCase() === row.name.trim().toLowerCase())));
}
