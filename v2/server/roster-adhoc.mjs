import { Problem } from './classes.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';
import { contactDirectory } from './stapler-contacts.mjs';
import { excludedRole, reliefExclusions } from './roster-eligibility.mjs';
import { phone } from './stapler-staff.mjs';
import { prepareInactiveContact } from './inactive-contact.mjs';

const changed = () => new Problem('Contacts changed. Refresh and select the teacher again.', 409);

// The date picker may include an inactive teaching profile. This list must
// never replace the active directory used to address WhatsApp messages.
function choices(sql) {
  const { source, edition, rows } = contactDirectory(sql, undefined, { includeDeploy: true });
  const { blocked, datedOnly } = reliefExclusions(sql);
  const mobile = new Set();
  for (const row of sql.exec("SELECT staff,json_extract(data,'$.mobile') AS mobile FROM contact_profiles")) {
    if (phone(row.mobile)) mobile.add(row.staff);
  }
  const people = rows
    .filter((p) => mobile.has(p.id) && (!blocked.has(p.id) || datedOnly.has(p.id)))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { source, edition, people };
}

export function adHocContact(sql, user, body, revision, now) {
  const { date, operation, provisional } = body;
  const today = new Date(now + 480 * 60000).toISOString().slice(0, 10);
  if (
    typeof date !== 'string' ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    !new Date(date).toISOString().startsWith(date) ||
    date < today
  )
    throw new Problem('Choose today or a later date.');
  const data = noticeRoster(sql, date, date, true);
  if (user.role !== 'admin' && !data.onDuty?.[date]?.includes(user.email))
    throw new Problem('Only the duty officer or administrator can change this date.', 403);
  if (body.revision !== revision)
    throw new Problem('Roster changed. Refresh and review the date again.', 409);
  if (operation === 'choices' && provisional === undefined) return choices(sql);
  if (
    operation !== 'create' ||
    !provisional ||
    excludedRole(provisional.modifier) ||
    Object.keys(provisional).some(
      (k) => !['requestId', 'name', 'mobile', 'modifier', 'confirmDistinct'].includes(k),
    )
  )
    throw new Problem('Review the teaching contact and employment modifier.');
  const request = prepareInactiveContact(
    sql,
    provisional,
    user.email,
    'adhoc-contact:' + date,
    now,
    body,
    () => contactDirectory(sql),
  );
  if (!request.recorded) request.save();
  const current = choices(sql);
  const created = current.people.find((p) => p.id === request.id);
  if (!created || created.status !== 'Inactive') throw changed();
  return { ...current, created };
}

// Unrelated changes to a saved day do not revalidate historical identities.
// A new or edited activation must still refer to the same eligible person.
export function checkAdHocChanges(sql, previous, next, review) {
  let current,
    eligibility,
    reviewed = false;
  for (const day of Object.values(next.days || {})) {
    const prior = previous.days?.[day.date];
    if (prior === day) continue;
    const rows = day.staff.filter((p) => p.group === 'Daily ad hoc');
    if (!rows.length) continue;
    const before = new Map(prior?.staff.map((p) => [p.id, p]));
    for (const person of rows) {
      const old = before.get(person.id);
      if (old?.group === person.group && old.name === person.name && old.available === person.available)
        continue;
      eligibility ??= reliefExclusions(sql);
      if (eligibility.collision(person)) throw changed();
      const explicit = review?.date === day.date && review.id === person.id;
      // Older rows may have no mobile and are still valid for manual
      // planning. Check the real name and role independently of messaging.
      if (!explicit) {
        if (!old && eligibility.blocked.has(person.id) && !eligibility.datedOnly.has(person.id))
          throw changed();
        continue;
      }
      current ??= choices(sql);
      if (
        review.source?.epoch !== current.source.epoch ||
        review.source?.revision !== current.source.revision ||
        review.edition !== current.edition ||
        !current.people.some((p) => p.id === person.id && p.name === person.name)
      )
        throw changed();
      reviewed = true;
    }
  }
  if (review !== undefined && !reviewed) throw changed();
}
