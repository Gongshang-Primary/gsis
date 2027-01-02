import { groupIds, normal, rolesOf, shortName } from '../public/teacher-policy.js';

export function appointmentRecord(teacher, plan) {
  const { all, acting } = rolesOf(teacher);
  const lookup = new Map((plan.appointments ?? []).map((a) => [a.id, a]));
  return all.map((id) => {
    const item = lookup.get(id);
    return { id, name: item?.name || '', short: item?.short || '', acting: acting.includes(id) };
  });
}

export const sameRoles = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function display(roles) {
  return (
    roles
      .map(
        (r) => (r.acting ? 'Ag. ' : '') + ([r.short, r.name].filter(Boolean).join(' · ') || 'Missing role'),
      )
      .join('; ') || 'None'
  );
}

export function assignmentValues(roles) {
  return {
    appointmentId: roles.map((r) => r.id).join(','),
    acting: false,
    actingIds: roles
      .filter((r) => r.acting)
      .map((r) => r.id)
      .join(','),
  };
}

export function compareAppointments(plan, teacher, source) {
  // A directory only role is a label. It never grants deployment rights.
  if (!source.roles) return;
  const draft = appointmentRecord(teacher, plan);
  if (sameRoles(draft, source.roles)) return;
  const proposed = { ...teacher, ...assignmentValues(source.roles) };
  const compatible = source.roles.every((role) =>
    plan.appointments.some(
      (a) => a.id === role.id && (a.name || '') === role.name && (a.short || '') === role.short,
    ),
  );
  const leader = plan.groups.find((group) => normal(shortName(group)) === 'sl');
  const removes = !!(leader && plan.span?.[teacher.id] && groupIds(proposed, plan).has(leader.id));
  return {
    key: 'appointmentId',
    saved: display(draft),
    incoming: display(source.roles),
    choice: '',
    manual: !compatible,
    removes,
  };
}
