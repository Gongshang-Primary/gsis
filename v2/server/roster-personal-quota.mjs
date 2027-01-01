import { Problem } from './classes.mjs';
import { verifiedContacts } from './roster-duty-accounts.mjs';
import { rosterPublication } from './roster-operations.mjs';
import { quotaPublications, publicationRows } from './suite-roster-storage.mjs';
import { calculateQuotas, quotaInputs } from '../public/roster-quota.js';
import { publishedCounts } from '../public/suite-roster-policy.js';

function weekOf(date) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0,10);
}

// The timetable ID fallback in quotaInputs is useful to a planner. It is
// never sufficient to identify a staff account for personal disclosure.
function workedResult(sql,staff,settings) {
  const {plan,revision} = rosterPublication(sql);
  const matches = plan?.teachers?.filter(t => (t.staffId || t.id) === staff);
  if (matches?.length !== 1 || matches[0].staffId !== staff || matches[0].status !== 'Deploy' ||
      plan.teachers.filter(t => t.id === matches[0].id).length !== 1) return null;
  const inputs = quotaInputs(plan);
  const people = inputs.staff.filter(t => t.id === staff);
  if (people.length !== 1) return null;
  const [row] = calculateQuotas({...inputs,staff:people},settings);
  if (row.reason || !Number.isFinite(row.quota)) return null;
  // No names, free text from Deploy, appointment labels or directory rows.
  const fields = ['teaching','form','pd','duties','other','offload','budget','factor','siuePercent',
    'siueBasis','cap','capWorkload','capHeadroom','allowance','siuePeriods','weight','quota','missingUtCap'];
  return {edition:revision,average:inputs.average,calculation:Object.fromEntries(fields.map(k=>[k,row[k]]))};
}

function linkedHistory(sql,publications,date,staff,email) {
  const selected = weekOf(date), year = date.slice(0,4);
  const week = [], weeks = new Set();
  let coverage = null;
  if (![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_personal_links'")].length)
    return {week,coverage};
  const dates = publications.filter(r => r.date.startsWith(year) || weekOf(r.date) === selected)
    .sort((a,b) => a.date.localeCompare(b.date));
  // At most one calendar year of link metadata, plus either end of a
  // cross-year week. Only that week's immutable snapshots are read.
  for (let i=0; i<dates.length; i+=80) {
    const batch = dates.slice(i,i+80);
    const links = new Map();
    const query = 'SELECT publication,detail FROM roster_personal_links WHERE staff=? AND email=? AND publication IN (' +
      batch.map(() => '?').join(',') + ')';
    for (const row of sql.exec(query,staff,email,...batch.map(r => r.id))) links.set(row.publication,JSON.parse(row.detail));
    for (const record of batch) {
      const link = links.get(record.id);
      if (!link) continue;
      const opening = Number.isFinite(link.openingR) && link.openingR >= 0 && link.openingR <= 100 ? link.openingR : null;
      const monday = weekOf(record.date);
      if (record.date.startsWith(year)) {
        weeks.add(monday);
        coverage ??= {from:record.date,dates:0,openings:0};
        coverage.through = record.date;
        coverage.dates++;
        if (opening !== null) coverage.openings++;
        coverage.weeks = weeks.size;
      }
      if (monday !== selected) continue;
      const rows = publicationRows(sql,record.date,record.id);
      const counts = publishedCounts(rows);
      const charges = !counts ? null : Object.hasOwn(counts,staff) ? counts[staff] : 0;
      const duties = !counts ? null : rows.filter(r => r.coverStaffId === staff).length;
      week.push({date:record.date,opening,charges,duties});
    }
  }
  return {week,coverage};
}

export function personalQuota(sql,user,body,revision) {
  const {date} = body;
  if (body.expectedActor !== user.email || body.expectedRole !== user.role ||
      !['admin','power','user'].includes(user.role) ||
      Object.keys(body).some(k => !['date','revision','expectedActor','expectedRole'].includes(k)))
    throw new Problem('Open your own relief calculations.',403);
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    throw new Problem('Choose a valid date.');
  if (revision !== body.revision) throw new Problem('Roster changed. Refresh before reviewing your calculation.',409);
  const staff = verifiedContacts(sql).get(user.email);
  if (!staff) return {date,calculation:null,week:[],coverage:null};
  const {quotaSettings,publications} = quotaPublications(sql);
  return {
    date,
    ...(workedResult(sql,staff,quotaSettings) ?? {calculation:null}),
    ...linkedHistory(sql,publications,date,staff,user.email),
  };
}
