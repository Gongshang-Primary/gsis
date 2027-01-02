import { Problem, uuid } from './classes.mjs';
import { contactDirectory } from './stapler-contacts.mjs';
import { prepareInactiveContact } from './inactive-contact.mjs';

// Resolve a retry only against the same actor, dated edit and live profile.
// The same request can never be repurposed to add a person to another date.
export function provisionalContact(sql, body, actor, day, now) {
  const input = body.provisional;
  const guest = body.guestAlias;
  if (
    !uuid(input?.requestId) ||
    !Number.isSafeInteger(body.version) ||
    body.classEdit !== undefined ||
    body.teacher !== undefined ||
    input.guestAlias !== undefined ||
    (guest !== undefined &&
      !(
        typeof guest === 'string' &&
        (uuid(guest) || (guest.startsWith('guest_') && uuid(guest.slice(6))))
      )) ||
    body.link !== undefined ||
    !body.contact
  )
    throw new Problem('Open Create inactive teacher again.');
  // Keep prior add-only receipts valid. A conversion can only replay
  // against the same dated guest, even if the response was lost.
  const action =
    'stapler-contact:' + body.date + ':' + body.version + (guest === undefined ? '' : ':guest:' + guest);
  return prepareInactiveContact(
    sql,
    input,
    actor,
    action,
    now,
    { source: body.contact, edition: body.edition },
    () => contactDirectory(sql, day),
  );
}
