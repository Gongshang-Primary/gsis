import { groupIds, isActive, normal, shortName } from './teacher-policy.js';

export function officers(plan) {
  const sl = plan.groups.find((g) => normal(shortName(g)) === 'sl');
  const roles = new Map(plan.appointments.map((a) => [a.id, shortName(a)]));
  return new Map(
    plan.teachers
      .filter(isActive)
      .map((t) => [
        t.id,
        {
          id: t.id,
          name: t.ttbName,
          role: (t.acting ? 'Ag. ' : '') + (roles.get(t.appointmentId) || ''),
          leader: !!sl && groupIds(t, plan).has(sl.id),
        },
      ])
      .sort((a, b) => a[1].name.localeCompare(b[1].name, 'en', { numeric: true })),
  );
}

export function spanError(staff, links) {
  if (!links || typeof links !== 'object' || Array.isArray(links)) return 'Invalid reporting lines.';
  for (const [person, ro] of Object.entries(links)) {
    if (!staff.has(person) || !staff.has(ro)) return 'Choose current officers from this Plan.';
    if (staff.get(person).leader) return 'School Leaders belong in Layer 1.';
  }
  const checked = new Set();
  for (const person of Object.keys(links)) {
    const path = new Set();
    for (let id = person; id && !checked.has(id); id = links[id]) {
      if (path.has(id)) return 'An officer cannot report to themselves or a member of their own team.';
      path.add(id);
    }
    for (const id of path) checked.add(id);
  }
  return '';
}

export function hierarchy(staff, links) {
  const children = new Map(Array.from(staff.keys(), (id) => [id, []]));
  const leaders = [],
    pool = [];
  for (const officer of staff.values()) {
    if (officer.leader) leaders.push(officer);
    else if (links[officer.id]) children.get(links[officer.id]).push(officer);
    else pool.push(officer);
  }
  const layers = [];
  for (let layer = leaders; layer.length; layer = layer.flatMap((o) => children.get(o.id)))
    layers.push(layer);
  return { children, layers, pool };
}
