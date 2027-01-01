// The saved calendar, assignment rows and receipts intentionally omit
// colleague logins. Keep their reviewed identity in the same SQL transaction.
import { Problem } from './classes.mjs';
import { periods } from '../public/suite-roster-policy.js';
import { noticeRoster } from './suite-roster-storage.mjs';
import { uniqueAccounts, verifiedContacts } from './roster-duty-accounts.mjs';
import { contacts } from './wa-directory.mjs';
import { sharedStaff } from './roster-shared-sources.mjs';

const reviews = new WeakMap();
export function retainReview(row, view, replacements) {
  const shared=new Map((row.plan || []).map(({period})=>[period,sharedStaff(view,period)]));
  reviews.set(row,{staffId:view.staffId,locked:view.locked,shared,replacements});
}

// Reads are bounded to one report. A later edit cannot take ownership of a
// note that was already confirmed, even if the calendar entry is cancelled.
export function arrangementLinks(sql, report, through=Number.MAX_SAFE_INTEGER) {
  const links = new Map();
  if (!sql || ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_arrangement_links'")].length)
    return links;
  for (const {period,detail} of sql.exec(`SELECT period,detail FROM roster_arrangement_links
    WHERE report=? AND revision<=? ORDER BY period,revision`,report,through))
    links.set(period,JSON.parse(detail));
  return links;
}

export function saveArrangementLinks(sql, rows, before, revision, withdrawn=[]) {
  if (!rows.some(row=>reviews.has(row) && row.plan?.length)) return;
  const accounts=uniqueAccounts(contacts(sql));
  const byId=new Map([...accounts].filter(([,id])=>id).map(([email,id])=>[id,email]));
  const changes=[];
  for (const row of rows) {
    const view=reviews.get(row);
    if (!view || !row.plan?.length) continue;
    const source=accounts.get(row.email);
    if (!source || !view.staffId)
      throw new Problem('Check the teacher’s school account before saving instructions.',409);
    const previous=before?.id===row.id ? arrangementLinks(sql,row.id) : new Map();
    for (const item of row.plan) {
      const {period,staffId:recipient}=item;
      // A proposal edit can rebind only the periods verified by that command.
      // Never refresh another period's proof from the current directory.
      const replacement=view.replacements?.has(period);
      if (view.locked?.includes(period) || (view.replacements && !replacement)) continue;
      const email=recipient && byId.get(recipient);
      if (recipient && !item.combine && !email)
        throw new Problem('Choose a colleague with a unique active school account.',409);
      const binding={date:row.date,teacher:view.staffId,source,owner:row.email,
        ...(recipient ? {recipient,email:email || null} : {}),
        shared:view.shared.get(period)};
      const prior=previous.get(period);
      if (before?.plan?.some(p=>p.period===period) && !withdrawn.includes(period) &&
          (!prior || prior.source!==source || prior.owner!==row.email || prior.teacher!==view.staffId ||
            prior.date!==row.date || (recipient && !replacement && (prior.recipient!==recipient || prior.email!==binding.email)) ||
            JSON.stringify(prior.shared)!==JSON.stringify(binding.shared)))
        throw new Problem('The original teacher or colleague account cannot be verified. Withdraw the old arrangement and review again.',409);
      if (JSON.stringify(binding)!==JSON.stringify(prior))
        changes.push([row.id,period,JSON.stringify(binding)]);
    }
  }
  if (!changes.length) return;
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_arrangement_links(
    report TEXT,period INTEGER,revision INTEGER,detail TEXT,PRIMARY KEY(report,period,revision))`);
  for(let i=0; i<changes.length; i+=128)
    sql.exec(`INSERT INTO roster_arrangement_links SELECT json_extract(value,'$[0]'),
      json_extract(value,'$[1]'),?,json_extract(value,'$[2]') FROM json_each(?)`,
      revision,JSON.stringify(changes.slice(i,i+128)));
}

// Save only new confirmed or manually added absences. Never infer the
// historical owner of an older draft from the present Contacts directory.
// A missing account is an explicit restriction on later self service.
export function recordAbsenceAccounts(sql,previous,data,profiles) {
  const added=[];
  for (const [date,day] of Object.entries(data.days || {})) {
    const before=previous.days?.[date]?.absences || [];
    if (!day.absences?.length || day.absences.length<=before.length) continue;
    const existing=new Set(before.map(a=>a.id));
    for (const row of day.absences) if (!existing.has(row.id)) added.push([date,row.id,row.staff]);
  }
  if (!added.length) return;
  const accounts=profiles ? uniqueAccounts(profiles) : verifiedContacts(sql);
  const emails=new Map([...accounts].map(([email,id])=>[id,email]));
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_absence_accounts(
    date TEXT,id TEXT,staff TEXT,email TEXT,PRIMARY KEY(date,id))`);
  for (let i=0;i<added.length;i+=128) {
    const links=added.slice(i,i+128).map(row=>[...row,emails.get(row[2]) || '']);
    sql.exec(`INSERT OR REPLACE INTO roster_absence_accounts SELECT json_extract(value,'$[0]'),
      json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') FROM json_each(?)`,
      JSON.stringify(links));
  }
}

// An officer can correct an absence independently. Self service requires
// the original account even before publication or after calendar removal.
export function confirmationOwner(sql, data, email, project) {
  const {exchange}=data;
  const owners=new Map();
  let recorded, publications;
  function publishedOwner(row,date) {
    // Staff projections may omit a hidden publication. Only the published
    // account and its actual absent periods can establish earlier ownership.
    let id=data.archive?.findLast(r=>r.date===date)?.id;
    if (!id) {
      publications ??= new Map(noticeRoster(sql,date,date,true).archive?.map(r=>[r.date,r.id]));
      id=publications.get(date);
    }
    if (!id) return false;
    const [link]=sql.exec(`SELECT detail FROM roster_personal_links
      WHERE publication=? AND staff=? AND email=?`,id,row.staff,email);
    if (!link) return false;
    const {absent}=JSON.parse(link.detail);
    return periods(row.periods).every(p=>absent?.includes(p));
  }
  const source=(item,row,date)=>item.date===date && item.from===row.staff &&
    !item.retiredAt && (item.absenceId ? item.absenceId===row.id : !item.bindings ||
      item.bindings.some(([staff,ids])=>staff===row.staff && ids.includes(row.id)));
  function verify(row,date) {
    let verified=!sql;
    if (sql) {
      recorded ??= [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_absence_accounts'")].length;
      if (recorded) {
        const [owner]=sql.exec('SELECT staff,email FROM roster_absence_accounts WHERE date=? AND id=?',date,row.id);
        if (owner && (owner.staff!==row.staff || owner.email!==email)) return false;
        verified=!!owner;
      }
    }
    if (!exchange) return verified || publishedOwner(row,date);
    const record=exchange.confirmations?.find(c=>c.absenceId===row.id && c.date===date);
    if (record) {
      const saved=arrangementLinks(sql,record.reportId,record.revision);
      if (record.from!==row.staff || !record.periods.every(p=>saved.get(p)?.owner===email)) return false;
      verified=true;
    }
    for (const note of exchange.notes || []) {
      if (!source(note,row,date)) continue;
      if (note.senderRevision) {
        const sender=sql && [...sql.exec("SELECT actor FROM suite_history WHERE module='roster' AND revision=?",note.senderRevision)];
        if (sender?.length!==1 || sender[0].actor!==email) return false;
        if (note.bindings) verified=true;
      } else if (!record || note.absenceId!==record.absenceId) {
        // Older report notes have no confirmation link. Require the original
        // calendar row. A legacy direct note has no trustworthy owner.
        const reportId=note.source?.reportId || note.reportId;
        if (!reportId) return false;
        const report=project?.reportFor ? project.reportFor(date,reportId)
          : data.absenceCalendar?.find(r=>r.date===date && r.id===reportId);
        if (report?.email!==email) return false;
      }
    }
    for (const request of exchange.requests || []) {
      if (!source(request,row,date)) continue;
      const owner=request.proposalId ? exchange.proposals?.find(p=>p.id===request.proposalId)?.reportEmail : request.fromEmail;
      if (owner!==email) return false;
      if (request.bindings) verified=true;
    }
    for (const proposal of exchange.proposals || []) {
      if (!source(proposal,row,date)) continue;
      if (proposal.reportEmail!==email) return false;
      verified=true;
    }
    return verified || publishedOwner(row,date);
  }
  return (row,date)=>{
    if (!owners.has(row)) owners.set(row,verify(row,date));
    return owners.get(row);
  };
}
