import { schoolDay } from '../public/roster-working-periods.js';
import { schoolInterval } from '../public/roster-period-time.js';
import { calculateQuotas, quotaInputs, rosterGroup } from '../public/roster-quota.js';
import { staffBaseline } from './roster-staff-baseline.mjs';
import { reviewImports } from './roster-baselines.mjs';
import { appliedMembers } from './roster-stapler.mjs';
import { uniqueAccounts } from './roster-duty-accounts.mjs';
import { contacts } from './wa-directory.mjs';
import { preferences } from './wa-settings.mjs';
import { quotaPublications } from './suite-roster-storage.mjs';

// Only Apply R establishes that an opening came from the calculation.
// Keep prior unmarked balances and deliberate Staff edits as entered.
// The marker never authorises a duty and cannot be changed by a client.
export function markCalculatedOpenings(previous,next,review) {
  for(const [date,day] of Object.entries(next.days || {})) {
    const old=previous.days?.[date];
    if (old?.staff===day.staff) continue;
    const prior=new Map(old?.staff?.map(p=>[p.id,p]));
    for(const p of day.staff) {
      const before=prior.get(p.id);
      if (p===before) continue;
      const calculated=before?.quota===p.quota ? before?.calculatedR :
        review?.date===date && p.quota!=='' && p.quota!=null;
      if (calculated) p.calculatedR=true;
      else delete p.calculatedR;
    }
  }
}

// Resolve only verified, current, permanent IDs. Neither a matching label
// nor the baseline flag on a teacher added by Apply R proves membership.
function directory(plan,inputs,profiles,settings) {
  const accounts=new Set(uniqueAccounts(profiles).values());
  const ids=new Map(),rows=new Map();
  for (const person of plan.teachers || []) {
    const id=person.staffId;
    if (!id) continue;
    ids.set(id,!ids.has(id) && person.status==='Deploy' && !person.directoryOnly &&
      accounts.has(id));
  }
  // Use the canonical workload checks, without replacing the saved R.
  // A former opening cannot establish that a daily SRE is still teaching.
  for (const row of calculateQuotas(inputs,settings)) {
    if (!ids.get(row.id)) continue;
    const tags=row.employmentTags || [];
    const ambiguous=tags.some(t=>t==='4/5'||t==='PTES') && tags.some(t=>t==='CAJT'||t==='FAJT');
    rows.set(row.id,rows.has(row.id) || ambiguous ? null : row);
  }
  return rows;
}

// Dated proof lives only for the duration of the current Suite operation.
// The browser receives eligible IDs and employment rules for authorised dates.
// No default is written as contractual hours, an override or a quota.
export function regularDefaults(sql,context={}) {
  let people,review;
  const sources=new Map();
  function initialise() {
    const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('publications','contact_profiles','wa_preferences')")].map(r=>r.name));
    if (!tables.has('publications') || !tables.has('contact_profiles')) return new Map();
    const plan=context.plan ?? JSON.parse([...sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1')][0]?.data || 'null');
    if (!plan?.teachers?.length) return new Map();
    const starts=context.periodStarts ?? (tables.has('wa_preferences') && preferences(sql).timing.periodStarts);
    for (let p=0;p<=16;p++) if (!schoolInterval(starts,p)) return new Map();
    const settings=Object.hasOwn(context,'settings') ? context.settings : quotaPublications(sql).quotaSettings;
    return directory(plan,context.inputs ?? quotaInputs(plan),context.profiles ?? contacts(sql),settings);
  }
  return function defaults(day,blocked) {
    if (!schoolDay(day) || !day.staff?.length) return;
    const rows=[];
    for (const p of day.staff) {
      if ((!p.available && p.approvedFor) || p.active===false || p.baseline===false ||
          blocked.has(p.id) || p.group==='Daily ad hoc' || p.group==='Excluded') continue;
      const row=(people ??= initialise()).get(p.id);
      if (!row || row.name?.trim()!==p.name || rosterGroup(row)!==p.group) continue;
      const hold=!Number.isFinite(row.quota) || (p.calculatedR && Number(p.quota)>row.quota);
      const evidence={id:p.id,group:p.group,...(row.employmentTags.length && {tags:row.employmentTags}),
        ...(hold && {reviewR:true})};
      if (p.available) {
        // An override limits hours. It cannot cancel a second employment rule.
        if (hold || row.employmentTags.some(tag=>tag!==p.group)) rows.push(evidence);
        continue;
      }
      const {date}=day;
      if (!sources.has(date)) {
        if (context.dates?.size>1 && !review) review=reviewImports(sql,context.dates);
        const ids=day.staplerDate===date ? appliedMembers(sql,date) ?? new Set() :
          new Set(staffBaseline(sql,date,false,review?.get(date))?.day.staff.map(p=>p.id));
        sources.set(date,ids);
      }
      if (sources.get(date).has(p.id)) rows.push(evidence);
    }
    if (rows.length) return rows;
  };
}
