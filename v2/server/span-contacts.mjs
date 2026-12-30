import { isActive, normal, roleLabel, groupIds, shortName } from '../public/teacher-policy.js';
import { Problem, uuid } from './classes.mjs';
import { linkedContacts } from './contacts-projection.mjs';

const visible = ({ id, name, role, leader }) => ({ id, name, role, leader });
const same = (a, b) => a.id === b.id && a.name === b.name && a.role === b.role && a.leader === b.leader;

export function overlapsTeacher(plan, contact) {
  return plan.teachers.filter(isActive).some((t) => t.staffId === contact.staffId ||
    [t.ttbName, t.basicName].some((name) => name && normal(name) === normal(contact.name)));
}

// Read the effective published status and independent directory entries in the
// same transaction. Never return profile details or a private staff key.
function choices(store, plan, published) {
  const profiles = new Map([...store.sql.exec('SELECT staff,data FROM contact_profiles')]
    .map((r) => [r.staff, JSON.parse(r.data)]));
  const linked = linkedContacts(store, profiles);
  const linkedIds = new Set(linked.map((t) => t.staffId));
  const sl = published?.groups?.find((g) => normal(shortName(g)) === 'sl');
  const candidates = linked.filter(isActive).map((t) => ({
    staffId: t.staffId, id: 'contact:' + t.id, name: t.ttbName,
    role: roleLabel(t, published.appointments ?? []),
    leader: !!sl && groupIds(t, published).has(sl.id),
  }));
  for (const [staffId, p] of profiles) {
    if (linkedIds.has(staffId) || !p.directoryName || !uuid(p.directoryId) ||
        (p.directoryStatus ?? 'Active') !== 'Active') continue;
    candidates.push({
      staffId, id: 'contact:' + p.directoryId, name: p.directoryName,
      role: p.directoryRole || '', leader: normal(p.directoryEoLevel || '') === 'sl',
    });
  }
  // Keep a saved officer's reporting key even if their directory source changes.
  const saved = new Map((plan.spanContacts ?? []).map((r) => [r.staffId, r.id]));
  for (const r of candidates) r.id = saved.get(r.staffId) ?? r.id;
  return candidates.filter((r) => uuid(r.staffId) && r.name && !overlapsTeacher(plan, r) &&
    !candidates.some((other) => other !== r && (other.id === r.id || other.staffId === r.staffId ||
      normal(other.name) === normal(r.name))));
}

export function reportingChoices(store, user, body) {
  if (user.role !== 'admin' || body?.expectedActor !== user.email)
    throw new Problem('Deploy administrator access required.', 403);
  const { plans, published } = store.read(user, true);
  const plan = plans.find((p) => p.id === body.id);
  if (!plan || plan.revision !== body.revision) throw new Problem('Reload the latest Plan.', 409);
  return { rows: choices(store, plan, published).map(visible) };
}

export function resolveReporting(store, user, plan, published, requested) {
  if (user.role !== 'admin') throw new Problem('Deploy administrator access required.', 403);
  if (!Array.isArray(requested) || requested.length > 500)
    throw new Problem('Choose up to 500 reporting contacts.');
  const available = new Map(choices(store, plan, published).map((r) => [r.id, r]));
  const result = requested.map((entry) => {
    const current = available.get(entry?.id);
    if (!current || !same(current, entry))
      throw new Problem('A reporting contact changed or is unavailable. Review Reporting contacts.', 409);
    available.delete(current.id);
    return current;
  });
  const before = plan.spanContacts ?? [];
  const audit = [];
  for (const r of before) if (!result.some((next) => next.id === r.id)) audit.push('Removed from Span: ' + r.name);
  for (const r of result) if (!before.some((prev) => same(r, prev)))
    audit.push('Reporting only: ' + r.name + (r.leader ? ' (SL)' : ''));
  plan.spanContacts = result;
  return audit;
}
