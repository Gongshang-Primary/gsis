import { Problem, uuid } from './classes.mjs';

export const receiptSchema = 'CREATE TABLE IF NOT EXISTS lord_requests(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, response TEXT NOT NULL, at INTEGER NOT NULL)';
const token = Symbol('request');
// Responses never include a photo or the identity of the person handing over.
// A stale revision is legitimate after a lost acknowledgement. The remainder
// of the command and the caller must still be identical.
export async function requestReceipt(db, input, actor) {
  if (input?.requestId == null) return null;
  const {requestId,revision,...fields} = input;
  if (!uuid(requestId)) throw new Problem('Invalid request identifier.');
  const raw = new TextEncoder().encode(JSON.stringify([actor,fields]));
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),
    n=>n.toString(16).padStart(2,'0')).join('');
  const prior = await db.prepare('SELECT fingerprint,response FROM lord_requests WHERE id=?').bind(requestId).first();
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new Problem('This request has already been used. Reload before retrying.',409);
    return {replay:true,response:JSON.parse(prior.response)};
  }
  return {attach(command,response={ok:true}) {
    command[token] = {requestId,fingerprint,response};
  }};
}
export function receiptWrites(db,command,operation) {
  const item = command[token];
  if (!item) return [];
  return [db.prepare('INSERT INTO lord_requests SELECT ?,?,?,? WHERE (SELECT operation FROM equipment_version WHERE id=1)=?')
    .bind(item.requestId,item.fingerprint,JSON.stringify(item.response),Date.now(),operation)];
}
