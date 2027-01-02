import { uniqueAccounts } from './roster-duty-accounts.mjs';

// One lookup per synchronous Suite request. Only school aliases and IDs
// enter this projection. An ambiguous link must not move a saved report.
const binding=Symbol('report accounts');
export function reportReader(sql,user) {
  let accounts;
  return Object.defineProperty({...user},binding,{get:()=>accounts ??= reportAccounts(sql)});
}

export function reportAccounts(sql,user) {
  if (user?.[binding]) return user[binding];
  if (![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='contact_profiles'")].length)
    return new Map();
  return uniqueAccounts(sql.exec("SELECT staff AS id,json_extract(data,'$.email') AS email FROM contact_profiles"));
}

export function ownReport(user,row) {
  return user.email===row.email && (!row.reportedStaffId ||
    user[binding]?.get(user.email)===row.reportedStaffId);
}

export function reportStaff(user) {
  return user?.[binding]?.get(user.email);
}
