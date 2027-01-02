import { Problem, uuid } from './classes.mjs';
import { publicationRooms } from './publication-rooms.mjs';

export function setupPublications(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS publications(data TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS deploy_room_bindings(edition INTEGER PRIMARY KEY, data TEXT NOT NULL)');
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
  let operationId = body.operationId;
  if (operationId === undefined && action === 'publish' && uuid(body.id) && Number.isSafeInteger(body.revision)) {
    // An older Publish consumes a draft revision. Republish never does.
    operationId = 'publish:' + body.id + ':' + body.revision;
  } else if (!uuid(operationId)) {
    throw new Problem('Reload Deploy and confirm the publication again.', 409);
  }
  const target = action === 'publish' ? [body.id, body.revision] : [body.edition];
  const command = JSON.stringify([action, ...target, body.venueReview?.token, body.contactsReview?.token]);
  const [row] = sql.exec('SELECT * FROM deploy_publication_receipts WHERE operation=?', operationId);
  if (!row) return { operationId, actor, command };
  if (row.actor !== actor || row.command !== command)
    throw new Problem('This operation was already used for a different publication request.', 409);
  const publicationReceipt = JSON.parse(row.receipt);
  const [latest] = sql.exec('SELECT rowid AS edition FROM publications ORDER BY rowid DESC LIMIT 1');
  return { replay: { publicationReceipt, publicationReplay: true, publicationCurrent: latest?.edition === publicationReceipt.edition } };
}

// The caller owns one transaction for the plan, audit, edition and receipt.
export function recordPublication(sql, request, snapshot) {
  const bindings = publicationRooms(sql, snapshot.venues || [], Date.parse(snapshot.publishedAt));
  const [row] = sql.exec('INSERT INTO publications(data) VALUES(?) RETURNING rowid AS edition', JSON.stringify(snapshot));
  sql.exec('DELETE FROM deploy_room_bindings');
  sql.exec('INSERT INTO deploy_room_bindings VALUES(?,?)', row.edition, JSON.stringify([...bindings]));
  const { operationId, actor, command } = request;
  const receipt = {
    operationId, edition: row.edition, planId: snapshot.id,
    revision: snapshot.revision, at: snapshot.publishedAt,
  };
  sql.exec('INSERT INTO deploy_publication_receipts VALUES(?,?,?,?)', operationId, actor, command, JSON.stringify(receipt));
  return receipt;
}
