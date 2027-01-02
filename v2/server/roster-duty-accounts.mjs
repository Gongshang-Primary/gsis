// A staff ID can move to another account. Never use a display name or
// a phone number to infer access to a previously published duty.
import { contacts } from './wa-directory.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';

export function uniqueAccounts(directory) {
  const byEmail = new Map();
  for (const row of directory) {
    if (typeof row.email!=='string') continue;
    const email = row.email.trim().toLowerCase();
    if (!email || !/^[^@\s]+@gsps\.edu\.sg$/.test(email)) continue;
    byEmail.set(email, byEmail.has(email) ? null : row.id);
  }
  return byEmail;
}

export function verifiedContacts(sql) {
  const tables = [...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contact_profiles','publications')")];
  return tables.length===2 ? uniqueAccounts(contacts(sql)) : new Map();
}

export function setupPersonalLinks(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_personal_links(
    publication TEXT NOT NULL, staff TEXT NOT NULL, email TEXT NOT NULL, detail TEXT NOT NULL,
    PRIMARY KEY(publication,staff))`);
}

// A release with no eligible accounts must still be distinguishable from
// an old publication. PR390 can also have links without the explicit flag.
export const linkedPublication = `(EXISTS(SELECT 1 FROM roster_personal_links p WHERE p.publication=s.publication)
  OR CASE WHEN l.id IS NULL THEN 0 WHEN json_valid(l.detail) THEN coalesce(json_extract(l.detail,'$.accountLinks'),0)=1 ELSE 1 END)`;

// Run during the Suite startup transaction before accepting Contacts writes.
// This is a restriction on later account changes, never a claim that the
// original publisher verified the account. No prior publication is modified.
export function freezeLegacyAccounts(sql) {
  // Creating this table is the migration marker, even for an empty school.
  // The transaction either stores the complete restriction or rolls it back.
  const tables = new Set([...sql.exec(`SELECT name FROM sqlite_master WHERE type='table'
    AND name IN ('suite_roster_data','contact_legacy_accounts')`)].map(row=>row.name));
  if (tables.has('contact_legacy_accounts')) return;
  sql.exec('CREATE TABLE contact_legacy_accounts(staff TEXT PRIMARY KEY, email TEXT NOT NULL)');
  if (!tables.has('suite_roster_data')) return;
  const assigned = new Set();
  let part, chunks = [];
  function collect() {
    // A damaged snapshot must not prevent startup of unrelated modules.
    // Never recover assignments from partial or unparsable data.
    if (!part || !chunks) return;
    let record;
    try { record=JSON.parse(chunks.join('')); }
    catch { return; }
    if (part!=='snapshot/'+record?.id || !Array.isArray(record?.rows)) return;
    for (const row of record.rows) {
      if (typeof row?.coverStaffId==='string' && row.coverStaffId) assigned.add(row.coverStaffId);
      // Match the persisted release keys, never the displayed teacher names.
      // Recess rows have no absent teacher. Shared lessons record the list.
      const match=/^[a-zA-Z0-9_-]+_[0-9]+:(?:subset:(?=shared$))?([a-zA-Z0-9_-]{1,54})$/.exec(row?.id);
      if (!match) continue;
      if (match[1]!=='shared') assigned.add(match[1]);
      else {
        const shared=record.sharedAbsences?.[row.id];
        if (Array.isArray(shared)) for (const id of shared)
          if (typeof id==='string' && id) assigned.add(id);
      }
    }
  }
  // Stream older immutable publications, including hidden dates that can
  // be revealed later. Keep at most one snapshot in memory at a time.
  for (const row of sql.exec(`WITH s AS (SELECT part,seq,content,substr(part,10) AS publication
      FROM suite_roster_data WHERE part GLOB 'snapshot/*')
      SELECT part,seq,content FROM s LEFT JOIN roster_logs l ON l.id=s.publication
      WHERE NOT ${linkedPublication} ORDER BY part,seq`)) {
    if (row.part!==part) {
      collect();
      part=row.part;
      chunks=[];
    }
    if (row.seq!==chunks?.length) chunks=null;
    else chunks.push(row.content);
  }
  collect();
  if (!assigned.size) return;
  const accounts = verifiedContacts(sql);
  const emails = new Map([...accounts].map(([email,id])=>[id,email]));
  // Missing, inactive or duplicated addresses stay unavailable even if a
  // later import adds a new person using the same staff ID.
  const ids = [...assigned];
  for (let i=0; i<ids.length; i+=40) {
    const batch=ids.slice(i,i+40);
    sql.exec('INSERT INTO contact_legacy_accounts VALUES '+batch.map(()=>'(?,?)').join(','),
      ...batch.flatMap(id=>[id,emails.get(id) || '']));
  }
}

// My Lessons and self-service absence release share the same account check.
// A staff state can omit hidden snapshots. In that case consult only the
// publication headers, once, and never expose them in the response.
export function absenceOwner(sql,data,staff,email) {
  let headers;
  return date=>{
    if (!sql || !staff) return true;
    let id=data.archive?.findLast(row=>row.date===date)?.id;
    if (!id) {
      // The headers-only projection returns every date in noticeIndex.latest,
      // including hidden dates. The date bounds apply to day contents only.
      headers ??= new Map(noticeRoster(sql,date,date,true).archive?.map(row=>[row.date,row.id]));
      id=headers.get(date);
    }
    if (!id) return true;
    const [saved]=sql.exec(`WITH s(publication,staff) AS (VALUES (?,?))
      SELECT ${linkedPublication} AS linked, p.email, old.email AS legacyEmail,
        EXISTS(SELECT 1 FROM contact_legacy_accounts) AS frozen
      FROM s LEFT JOIN roster_logs l ON l.id=s.publication
      LEFT JOIN roster_personal_links p ON p.publication=s.publication AND p.staff=s.staff
      LEFT JOIN contact_legacy_accounts old ON old.staff=s.staff`,id,staff);
    return saved.linked ? saved.email===email : !saved.frozen || saved.legacyEmail===email;
  };
}

// Read only the account decision, never the private timetable or absences.
export function dutyAccounts(sql, publication) {
  if (!publication) return null;
  const [state] = sql.exec(`WITH s(publication) AS (VALUES (?))
    SELECT ${linkedPublication} AS linked, l.id IS NOT NULL AS logged FROM s LEFT JOIN roster_logs l ON l.id=s.publication`,publication);
  const linked = !!state.linked;
  const rows = linked ? sql.exec('SELECT staff,email FROM roster_personal_links WHERE publication=?',publication)
    : sql.exec('SELECT staff,email FROM contact_legacy_accounts');
  const emails = new Map([...rows].map(row=>[row.staff,row.email]));
  // Old callers may provide rows with no publication log or school account
  // restrictions. Never apply that fallback to a logged publication.
  return {linked,emails,legacyOpen:!linked && !state.logged && !emails.size};
}

export function sameDutyAccount(prior,current,staff) {
  if (!prior || !current || prior.linked!==current.linked) return false;
  if (prior.legacyOpen && current.legacyOpen) return true;
  const original=prior.emails.get(staff);
  return !!original && current.emails.get(staff)===original;
}

// For a new release the logged-in staff list is checked at preview and again
// in the publication transaction. A cancellation belongs to the prior account.
export function dutyAudience(sql, directory, publication, previous) {
  const accounts=uniqueAccounts(directory);
  const prior = dutyAccounts(sql,previous);
  const current = publication ? dutyAccounts(sql,publication) : {
    linked:true, emails:new Map([...accounts].map(([email,id])=>[id,email])),
  };
  function matches(record,id) {
    if (!record) return false;
    if (record.legacyOpen) return true;
    return accounts.get(record.emails.get(id))===id;
  }
  return {
    legacyAccount: !current.linked,
    canNotifyDuty:(id,assigned)=>matches(assigned ? current : prior,id),
    // A manually issued ad hoc grant may use an independent mobile check
    // only when no school account was saved for the assignee.
    canUsePrivateLink(id,assigned=true) {
      const record=assigned ? current : prior;
      return (record?.linked && !record.emails.has(id)) || matches(record,id);
    },
    // Treat a newly bound teacher as a fresh assignment. Never send the
    // replaced account's lessons as part of a change or cancellation.
    priorRows(rows,nextRows) {
      const active = new Set(nextRows.map(row=>row.coverStaffId));
      return rows.filter(({coverStaffId:id})=>!id || !active.has(id) || sameDutyAccount(prior,current,id));
    },
  };
}
