// Legacy plans represent professional development through PLT memberships.
// A teacher with two roles in one group receives only one allocation.
export const pd = s => s.id === 'da7a0002-0000-4000-8000-000000000030' ||
  (s.short || s.name || '').trim().toUpperCase() === 'PD';
export const imp = s => (s.short || s.name || '').trim().toUpperCase() === 'IMP';

export const isDevelopment = (plan, subject) => plan.specifics?.[subject.id]?.staffDevt ?? pd(subject);

export function developmentGroups(plan, placements = plan.placements?.plts) {
  const regular = plan.subjects?.find(pd);
  const induction = plan.subjects?.find(imp);
  const people = new Map();
  for (const group of plan.plts || []) {
    const subject = group.imp && induction ? induction : regular;
    const enabled = !subject || isDevelopment(plan, subject);
    for (const id of new Set(Object.values(placements?.[group.id] || {}).flat())) {
      if (!people.has(id)) people.set(id, { groups: [], periods: 0, other: 0 });
      const person = people.get(id);
      person.groups.push(group);
      person[enabled ? 'periods' : 'other'] += plan.pdPeriods ?? 2;
    }
  }
  return people;
}

// A class PD marker is a fallback for staff without PLT placements. A named
// IP group is separate unless the same group is already in the placement list.
export function placedGroup(groups, subject, row) {
  if (!groups?.length || (!pd(subject) && !imp(subject))) return false;
  return groups.some(group => Boolean(group.imp) === imp(subject) &&
    ((pd(subject) && !row.name) || group.id === row.id ||
      (group.name && row.name && group.name.trim().toLowerCase() === row.name.trim().toLowerCase())));
}
