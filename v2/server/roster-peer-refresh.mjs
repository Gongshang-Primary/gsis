// Ordinary calendar reports do not read a timetable. For an active proposal
// or request, remember only the affected dates in the private report receipt.
// Rebuild views at read time using the current account, clock and permissions.
import { uniqueAccounts } from './roster-duty-accounts.mjs';
import {inReview,validReview} from '../public/roster-review-scope.js';
import { contacts } from './wa-directory.mjs';
import { preferences } from './wa-settings.mjs';
import { providerAvailability } from './roster-availability.mjs';
import { exchangeView, withPeerReservations } from './roster-exchange.mjs';
import { confirmationDay, readRoster } from './suite-roster-storage.mjs';

export function affectedPeers(sql, data, changed, audience) {
  const {proposals=[],requests=[]}=data.exchange || {};
  if (!proposals.length && !requests.length) return [];
  // A private reason or general note alone does not affect eligibility.
  if (changed.length===2 && changed[0].id===changed[1].id &&
      ['date','email','periods','start','end','reliefRequired','plan'].every(key=>
        JSON.stringify(changed[0][key])===JSON.stringify(changed[1][key]))) return [];
  const rows=new Map(), dates=new Set(), today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  for (const row of changed) {
    if (row.date<today) continue;
    if (!rows.has(row.date)) rows.set(row.date,new Set());
    rows.get(row.date).add(row.email);
  }
  let accounts;
  function include(date,email,id) {
    dates.add(date);
    if (!email || !id) return;
    accounts ??= uniqueAccounts(contacts(sql));
    if (accounts.get(email)===id) audience.add(email);
  }
  const byId=new Map(), released=new Map();
  for (const p of proposals) {
    byId.set(p.id,p);
    const emails=rows.get(p.date);
    if (emails && (emails.has(p.reportEmail) || emails.has(p.recipientEmail)))
      include(p.date,p.reportEmail,p.from);
  }
  for (const r of requests) {
    const emails=rows.get(r.date);
    if (!emails || r.status!=='pending') continue;
    const p=byId.get(r.proposalId);
    const from=r.proposalId ? p?.reportEmail : r.fromEmail;
    const to=r.proposalId ? p?.recipientEmail : r.toEmail;
    if (!emails.has(from) && !emails.has(to)) continue;
    include(r.date,from,r.from);
    include(r.date,to,r.to);
    // Other proposals for the same recipient can become ready as soon as
    // this reservation ends. Notify only their verified owners.
    if (!released.has(r.date)) released.set(r.date,new Set());
    released.get(r.date).add(r.to);
  }
  if (released.size) for (const p of proposals)
    if (released.get(p.date)?.has(p.staffId)) include(p.date,p.reportEmail,p.from);
  return [...dates];
}

export function peerUpdates(sql, data, user, dates, scope={}) {
  if (!dates?.length || (scope.brief && !validReview(scope))) return {};
  const updates={};
  const {proposals=[],requests=[]}=data.exchange || {};
  const mine=new Set(), incoming=new Set();
  for (const p of proposals) {
    if (p.reportEmail===user.email) mine.add(p.date);
    if (p.recipientEmail===user.email) incoming.add(p.id);
  }
  for (const r of requests)
    if (r.toEmail===user.email || r.fromEmail===user.email || incoming.has(r.proposalId)) mine.add(r.date);
  let profiles,starts,all;
  const now=Date.now();
  for (const date of dates) {
    const duty=user.role==='admin' || data.onDuty?.[date]?.includes(user.email);
    if (scope.reviewDate && (!duty || !inReview(scope,date))) continue;
    if (!duty && !mine.has(date)) continue;
    profiles ??= contacts(sql);
    starts ??= preferences(sql).timing.periodStarts;
    const partial=!all && (scope.reviewDate || dates.length<=4) && confirmationDay(sql,date);
    // Fall back to a single private read for older manifests or batch changes.
    const source=partial?.data ?? (all ??= readRoster(sql));
    if (!source.days?.[date]) continue;
    const project=providerAvailability(sql,source.absenceCalendar || [],profiles);
    const dated=withPeerReservations({...source,days:{[date]:source.days[date]}},starts,now,project);
    const visible=exchangeView(dated,profiles,user,starts,now,project,sql,date)[date];
    if (!visible && !duty) continue;
    const exchange=scope.reviewDate ? (visible?.proposals?.length ? {proposals:visible.proposals} : null) : visible || null;
    updates[date]={exchange,...(duty && {reservations:dated.days[date].peerReservations || []})};
  }
  return Object.keys(updates).length ? {peerUpdates:updates} : {};
}

export function changedPeers(sql,data,user,base,revision,scope) {
  if (!Number.isSafeInteger(base) || (!data.exchange?.requests?.length && !data.exchange?.proposals?.length) ||
      (scope.brief && !scope.reviewDate)) return {};
  const dates=new Set();
  for (const {days} of sql.exec("SELECT json_extract(payload,'$.peerDates') AS days FROM roster_report_receipts WHERE revision>? AND revision<=?",base,revision))
    if (days) for (const date of JSON.parse(days)) dates.add(date);
  return peerUpdates(sql,data,user,[...dates],scope);
}
