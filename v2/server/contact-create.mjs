// The caller owns access checks, validation and the surrounding transaction.
// The receipt records the identity, never a copy of the personal fields.
export function createContact(sql,actor,requestId,profile,{
  action='add-contact',now=Date.now(),staffId=crypto.randomUUID()
}={}) {
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)',staffId,
    JSON.stringify({...profile,directoryId:crypto.randomUUID()}));
  sql.exec('INSERT INTO contact_receipts VALUES(?,?,?,?,?)',
    requestId,actor,action,now,JSON.stringify([staffId]));
  return staffId;
}
