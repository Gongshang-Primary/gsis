import { compareContacts, preserveInactive, publishPreferences, publishedContacts } from './contact-pull.mjs';
import { contactsVersion, directoryTeachers, recordDirectoryChange } from './contacts-source.mjs';
import { Problem, uuid } from './classes.mjs';
import { venueImpact, applyImpact } from './publication-impact.mjs';
import { venueFields, venueErrors } from '../public/venue-fields.js';

export function setupPublications(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_publication_reviews(
    actor TEXT NOT NULL, target TEXT NOT NULL, operation TEXT NOT NULL, token TEXT NOT NULL,
    evidence TEXT NOT NULL, PRIMARY KEY(actor,target))`);
  sql.exec('CREATE TABLE IF NOT EXISTS publications(data TEXT NOT NULL)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS deploy_room_bindings(edition INTEGER PRIMARY KEY, data TEXT NOT NULL)',
  );
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_publication_receipts(
    operation TEXT PRIMARY KEY, actor TEXT NOT NULL, command TEXT NOT NULL, receipt TEXT NOT NULL)`);
}

// Bind the operation to one confirmation. A browser connection ID may
// change on reconnect. Do not keep the plan or request body in a receipt.
export function publicationRequest(sql, actor, action, body) {
  if (action !== 'publish' && action !== 'republish') return;
  if (action === 'republish' && (!Number.isSafeInteger(body.edition) || body.edition < 1))
    throw new Problem('Choose a publication to restore.');
  for (const review of [body.venueReview, body.contactsReview]) {
    if (review?.token !== undefined && !uuid(review.token))
      throw new Problem('Invalid publication review. Review the changes again.', 409);
  }
  const { operationId, venueReview } = body;
  if (
    venueReview &&
    (!Number.isSafeInteger(venueReview.count) ||
      (venueReview.acknowledged !== undefined && typeof venueReview.acknowledged !== 'boolean'))
  )
    throw new Problem('Invalid booking review. Check the room changes again.', 409);
  if (!uuid(operationId)) throw new Problem('Reload Deploy and confirm the publication again.', 409);
  const target = JSON.stringify(
    action === 'publish' ? [action, body.id, body.revision] : [action, body.edition],
  );
  const command = JSON.stringify([
    target,
    venueReview?.token,
    venueReview?.count,
    venueReview?.acknowledged,
    body.contactsReview?.token,
  ]);
  const [row] = sql.exec('SELECT * FROM deploy_publication_receipts WHERE operation=?', operationId);
  if (!row)
    return { operationId, actor, command, target, edition: action === 'republish' ? body.edition : null };
  if (row.actor !== actor || row.command !== command)
    throw new Problem('This operation was already used for a different publication request.', 409);
  const publicationReceipt = JSON.parse(row.receipt);
  const [latest] = sql.exec('SELECT rowid AS edition FROM publications ORDER BY rowid DESC LIMIT 1');
  return {
    replay: {
      publicationReceipt,
      publicationReplay: true,
      publicationCurrent: latest?.edition === publicationReceipt.edition,
    },
  };
}

// Keep only the most recent review per planner and target. Never return
// booking identifiers, purposes or account details to Deploy.
export function checkPublication(sql, request, body, source, preview) {
  const { actor, target, operationId } = request;
  const rooms = source.venues;
  if (
    source.venueSchema !== 1 ||
    !Array.isArray(rooms) ||
    rooms.some((r) => !uuid(r?.id) || venueFields.some((field) => typeof r[field] !== 'string')) ||
    new Set(rooms.map((r) => r.id)).size !== rooms.length ||
    venueErrors(rooms).length
  )
    throw new Problem(
      'This version has no valid room register. Review the rooms in a saved draft before publishing.',
      409,
    );
  const sourceVersion = contactsVersion(sql);
  const comparison = compareContacts(sql, source, request.edition, sourceVersion);
  if (!comparison.fresh) {
    if (preview) return { contactsRevision: sourceVersion.revision, contacts: comparison };
    throw new Problem(
      'Contacts changed or have not been checked. Review a complete pull before publishing.',
      409,
    );
  }
  const [active] = sql.exec('SELECT rowid AS edition FROM publications ORDER BY rowid DESC LIMIT 1');
  const impact = venueImpact(sql, rooms, Date.now());
  const evidence = JSON.stringify([sourceVersion, impact.evidence, active?.edition]);
  if (preview) {
    const token = crypto.randomUUID();
    sql.exec(
      'INSERT OR REPLACE INTO deploy_publication_reviews VALUES(?,?,?,?,?)',
      actor,
      target,
      operationId,
      token,
      evidence,
    );
    return {
      venueReview: { token, ...impact.summary },
      contactsRevision: sourceVersion.revision,
      contacts: comparison,
    };
  }
  const [prior] = sql.exec(
    'SELECT token,evidence FROM deploy_publication_reviews WHERE actor=? AND target=? AND operation=?',
    actor,
    target,
    operationId,
  );
  const checked = prior && JSON.parse(prior.evidence)[0];
  if (prior && (checked?.epoch !== sourceVersion.epoch || checked.revision !== sourceVersion.revision))
    throw new Problem('Contacts changed after review. Check the latest directory before publishing.', 409);
  const review = body.venueReview;
  if (
    !prior ||
    prior.token !== review?.token ||
    prior.evidence !== evidence ||
    Object.entries(impact.summary).some(([field, value]) => review[field] !== value) ||
    (impact.summary.count && review.acknowledged !== true)
  )
    throw new Problem(
      'Review the latest room and booking changes before publishing. Close and reopen this window.',
      409,
    );
  request.impact = impact;
}

// The caller owns one transaction for the plan, audit, edition and receipt.
export function recordPublication(sql, request, snapshot, notify) {
  const { bindings } = request.impact;
  const before = directoryTeachers(sql);
  preserveInactive(sql,snapshot);
  if (!request.edition) publishPreferences(sql, snapshot);
  const [row] = sql.exec(
    'INSERT INTO publications(data) VALUES(?) RETURNING rowid AS edition',
    JSON.stringify(snapshot),
  );
  recordDirectoryChange(sql, before);
  publishedContacts(sql, snapshot, row.edition, !request.edition);
  sql.exec('DELETE FROM deploy_room_bindings');
  sql.exec('INSERT INTO deploy_room_bindings VALUES(?,?)', row.edition, JSON.stringify([...bindings]));
  const { operationId, actor, command } = request;
  applyImpact(sql, request.impact, actor, Date.parse(snapshot.publishedAt), row.edition, notify);
  sql.exec('DELETE FROM deploy_publication_reviews WHERE actor=? AND target=?', actor, request.target);
  const receipt = {
    cancellations: request.impact.summary.count,
    operationId,
    edition: row.edition,
    planId: snapshot.id,
    revision: snapshot.revision,
    at: snapshot.publishedAt,
  };
  sql.exec(
    'INSERT INTO deploy_publication_receipts VALUES(?,?,?,?)',
    operationId,
    actor,
    command,
    JSON.stringify(receipt),
  );
  return receipt;
}
