import { reportStorageBytes } from '../public/roster-report-size.js';
import { reportStaff } from './roster-report-identity.mjs';

// The caller's synchronous transaction includes the report, receipt, revision
// and manifest. Never write a subset as if it were a complete calendar.
// Settings and notification reads load the manifest even when they need no
// reports. Long notes can make a short calendar large. Measure incrementally
// so converting older data never requires another whole copy in memory.
function fitsInline(rows) {
  if (rows.length>=512) return false;
  const encoder=new TextEncoder();
  let size=2; // JSON array brackets
  for (const [i,row] of rows.entries()) {
    size+=encoder.encode(JSON.stringify(row)).length+(i ? 1 : 0);
    if (size>=reportStorageBytes) return false;
  }
  return true;
}

function scope(reader, other) {
  if (reader?.role !== 'user') return null;
  const dates = new Set(Object.entries(other.onDuty || {})
    .filter(([,staff])=>staff.includes(reader.email)).map(([date])=>date));
  const staff=reportStaff(reader);
  return {email:reader.email,dates,staff,allows:row=>row.email===reader.email || dates.has(row.date) ||
    !!staff && row.reportedStaffId===staff};
}

function checkCount(sql, count) {
  if (!Number.isSafeInteger(count) || count < 0 ||
      [...sql.exec('SELECT count(*) AS n FROM roster_absence_rows')][0].n !== count)
    throw Error('Incomplete Roster absence history.');
}

function reportRows(sql,permitted) {
  const all = 'SELECT rowid,email,date,content FROM roster_absence_rows';
  if (!permitted) return sql.exec(all+' ORDER BY rowid');
  const dates=[...permitted.dates];
  if (!dates.length && !permitted.staff) return sql.exec(all+' WHERE email=? ORDER BY rowid',permitted.email);
  // Read the owner's reports once and each duty date once. Keep row order
  // across batches and avoid repeating own reports on covered dates.
  const result=[...sql.exec(all+' WHERE email=?',permitted.email)];
  if (permitted.staff) {
    // A change of school email does not create a second staff member.
    // Only the server compares earlier coverage. view() still checks the
    // original reporting account before returning any private text.
    for (const row of sql.exec(all+" WHERE json_extract(content,'$.reportedStaffId')=? AND email<>?",
        permitted.staff,permitted.email)) if (!permitted.dates.has(row.date)) result.push(row);
  }
  for (let i=0;i<dates.length;i+=80) {
    const batch=dates.slice(i,i+80);
    const datesWhere='date IN ('+batch.map(()=>'?').join(',')+')';
    for (const item of sql.exec(all+' WHERE '+datesWhere+' AND email<>?',...batch,permitted.email)) result.push(item);
  }
  return result.sort((a,b)=>a.rowid-b.rowid);
}

export function indexedCalendar(sql, index, reader, date) {
  if (!Object.hasOwn(index,'reportCount')) return;
  if (Object.hasOwn(index.other,'absenceCalendar')) throw Error('Conflicting Roster absence history.');
  checkCount(sql,index.reportCount);
  const permitted = scope(reader,index.other);
  const rows = date === undefined ? reportRows(sql,permitted) :
    sql.exec('SELECT email,date,content FROM roster_absence_rows WHERE date=? ORDER BY rowid',date);
  const results = [];
  for (const item of rows) {
    const row = JSON.parse(item.content);
    if (permitted && !permitted.allows(row)) continue;
    if (item.email!==row.email || item.date!==row.date) throw Error('Check Roster absence ownership.');
    results.push(row);
  }
  return results;
}

// Existing small calendars remain inline. First conversion is a complete,
// ordered copy inside a successful save. Writes update only reviewed rows.
export function persistCalendar(sql, index, next, reader=null, before=null) {
  const indexed = Object.hasOwn(index, 'reportCount');
  if (!indexed && (!next || fitsInline(next))) {
    if (next !== undefined) index.other.absenceCalendar = next;
    return;
  }
  if (!Array.isArray(next)) throw Error('Missing Roster absence history.');
  if (!indexed) {
    sql.exec('CREATE TABLE IF NOT EXISTS roster_absence_rows (id TEXT NOT NULL UNIQUE,email TEXT NOT NULL,date TEXT NOT NULL,content TEXT NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS roster_absence_owner ON roster_absence_rows(email)');
    sql.exec('CREATE INDEX IF NOT EXISTS roster_absence_date ON roster_absence_rows(date)');
    checkCount(sql,0);
  }
  const owner = indexed && scope(reader,index.other);
  sql.exec("CREATE INDEX IF NOT EXISTS roster_absence_person ON roster_absence_rows(json_extract(content,'$.reportedStaffId'))");
  const prior = indexed ? before ?? indexedCalendar(sql,index,reader) : [];
  const old = new Map(prior.map(r=>[r.id, r]));
  const added = [], seen = new Set();
  for (const row of next) {
    if (!row.id || !row.email || !row.date || (owner && !owner.allows(row)) || seen.has(row.id))
      throw Error('Check Roster absence identity.');
    seen.add(row.id);
    const existing = old.get(row.id);
    if (!existing) {
      added.push(row);
    } else if (existing !== row && JSON.stringify(existing) !== JSON.stringify(row)) {
      sql.exec('UPDATE roster_absence_rows SET email=?,date=?,content=? WHERE id=?',row.email,row.date,JSON.stringify(row),row.id);
    }
  }
  for (const id of old.keys()) if (!seen.has(id)) sql.exec('DELETE FROM roster_absence_rows WHERE id=?',id);
  // Keep each statement below the SQL parameter limit. SQLite rowid retains
  // insertion order across edits. A duplicate key must abort the transaction.
  for (let i=0; i<added.length; i+=20) {
    const batch=added.slice(i,i+20);
    sql.exec('INSERT INTO roster_absence_rows (id,email,date,content) VALUES '+batch.map(()=>'(?,?,?,?)').join(','),
      ...batch.flatMap(r=>[r.id,r.email,r.date,JSON.stringify(r)]));
  }
  index.reportCount=(index.reportCount || 0) + next.length - prior.length;
  checkCount(sql,index.reportCount);
  delete index.other.absenceCalendar;
}
