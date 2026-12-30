import { emptyTeacher, normal } from '../public/teacher-policy.js';
import { Problem, string, uuid } from './classes.mjs';

// Directory IDs are selection handles only. Resolve the permanent staff ID
// again inside the plan write transaction. No phone numbers or email leave it.
export function linkChoices(profiles, plan, published) {
  if (published?.id === plan.id) return [];
  const occupied = new Set([...(published?.teachers ?? []), ...plan.teachers].map(t => t.staffId));
  return [...profiles].flatMap(([staffId, p]) =>
    p.directoryName && uuid(p.directoryId) && !occupied.has(staffId)
      ? [{ id: p.directoryId, name: p.directoryName, basicName: p.directoryBasicName || p.directoryName, status: p.directoryStatus || 'Active' }]
      : []);
}

export function linkTeacher(sql, plan, published, body) {
  if (plan.id === published?.id) throw new Problem('Use an unpublished plan.', 409);
  if (plan.teachers.length >= 500) throw new Problem('Maximum of 500 teachers.');
  const profiles = new Map([...sql.exec('SELECT staff,data FROM contact_profiles')]
    .map(row => [row.staff, JSON.parse(row.data)]));
  const matches = [...profiles].filter(([, p]) => p.directoryId === body.contactId);
  const choice = linkChoices(profiles, plan, published).find(c => c.id === body.contactId);
  if (!choice || matches.length !== 1 || choice.name !== body.expectedName ||
      choice.basicName !== body.expectedBasicName ||
      choice.status !== body.expectedStatus || !['Active', 'Inactive'].includes(choice.status))
    throw new Problem('Contact changed or already linked. Reopen the contact list.', 409);
  const [staffId, profile] = matches[0];
  if (!uuid(staffId) || [...profiles].some(([key, p]) => key !== staffId &&
    ((profile.email && p.email && normal(profile.email) === normal(p.email)) ||
      (p.directoryName && normal(p.directoryName) === normal(choice.name)))))
    throw new Problem('Resolve the duplicate contact in Contacts first.', 409);
  const basicName = string(body.basicName, 160);
  const names = new Set([normal(choice.name), normal(choice.basicName), normal(basicName)]);
  if (!basicName || plan.teachers.some(t => [t.ttbName, t.basicName].some(n => n && names.has(normal(n)))))
    throw new Problem('Check the Basic Name. An existing teacher cannot be replaced.', 409);
  plan.teachers.push({ ...emptyTeacher, id: crypto.randomUUID(), staffId, basicName, status: choice.status });
  return 'Added existing contact ' + choice.name + ' as ' + basicName + ' · ' + choice.status;
}
