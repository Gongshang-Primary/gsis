import { Problem } from './classes.mjs';

// Store only checked pairs. Labels and order always come from the Plan's two HR lists.
export function mergeMemberships(plan, edits, checkLock) {
  if (!Array.isArray(edits) || edits.length > plan.appointments.length)
    throw new Problem('Invalid membership changes.');
  const appointments = new Map(plan.appointments.map((row) => [row.id, row.short || row.name]));
  const groups = new Map(plan.groups.map((row) => [row.id, row.short || row.name]));
  const rows = structuredClone(plan.memberships ?? {});
  const changes = [];
  for (const edit of edits) {
    if (
      !appointments.has(edit?.id) ||
      edit.added ||
      !edit.values ||
      typeof edit.values !== 'object' ||
      Array.isArray(edit.values)
    )
      throw new Problem('Check appointment rows. Reload Group Membership.');
    const { id, values } = edit;
    const selected = new Set(rows[id]);
    for (const [group, value] of Object.entries(values)) {
      if (!groups.has(group) || typeof value !== 'boolean')
        throw new Problem('Check group columns and checkbox values.');
      checkLock(id, group);
      if (selected.has(group) === value) continue;
      if (value) selected.add(group);
      else selected.delete(group);
      changes.push(appointments.get(id) + ' · ' + groups.get(group) + ' → ' + (value ? 'Yes' : 'No'));
    }
    if (selected.size) rows[id] = [...selected];
    else delete rows[id];
    appointments.delete(id);
  }
  return { rows, changes };
}

export function removeMemberships(plan, action, id, removed) {
  if (action === 'appointments' && plan.memberships[id]) {
    removed.push('Removed group links: ' + plan.memberships[id].join(', '));
    delete plan.memberships[id];
  }
  if (action === 'groups') {
    for (const [appointment, groups] of Object.entries(plan.memberships)) {
      if (!groups.includes(id)) continue;
      removed.push('Removed appointment link: ' + appointment + ' → ' + id);
      plan.memberships[appointment] = groups.filter((group) => group !== id);
      if (!plan.memberships[appointment].length) delete plan.memberships[appointment];
    }
  }
}
