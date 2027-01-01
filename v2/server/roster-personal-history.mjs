import { Problem, uuid } from './classes.mjs';
import { verifiedContacts } from './roster-duty-accounts.mjs';
import { publicationSnapshot } from './suite-roster-storage.mjs';
import { readTimes } from './roster-duty-times.mjs';
import { directions, validateCustomInstructions } from '../public/roster-notices.js';
import { lessonLabel } from '../public/roster-arrangements.js';
import { validMembership } from '../public/roster-membership.js';

const validPeriod = p => Number.isInteger(p) && p>=0 && p<40;
const validDate = value => typeof value==='string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
const stamp = value => Number.isSafeInteger(value) && value>0 && value<=8640000000000000;
const stale = () => new Problem('Refresh Roster before reviewing earlier duties.',409);

// Avoid the broad Roster state read. In particular a teacher's old lesson
// instructions cannot be reconstructed from today's exchange or reports.
function part(sql, name) {
  const pieces=[];
  for (const row of sql.exec('SELECT seq,content FROM suite_roster_data WHERE part=? ORDER BY seq',name)) {
    if (row.seq!==pieces.length) return null;
    pieces.push(row.content);
  }
  if (!pieces.length) return null;
  try { return JSON.parse(pieces.join('')); } catch { return null; }
}

// Newest first in append order, even when publication clocks tie. A visible
// edge is necessary at *each* step, including steps with no personal duty.
// Never follow a chain across an unverified or changed account.
function* releases(sql,staff,email) {
  if (![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_roster_data'")].length) return;
  const index=part(sql,'index');
  const ids=index?.archive, dates=index?.noticeIndex?.archiveDates;
  if (!Array.isArray(ids) || !Array.isArray(dates) || ids.length!==dates.length ||
      !Array.isArray(index.published) || new Set(ids).size!==ids.length) return;
  const positions=new Map(ids.map((id,i)=>[id,i]));
  const last=new Map(dates.map((date,i)=>[date,ids[i]]));
  const expected=new Map();
  for (const date of index.published) {
    const latest=index.noticeIndex.latest?.[date];
    if (index.other?.visibility?.[date]===true && validDate(date) &&
        latest?.date===date && latest.id===last.get(date) && uuid(latest.id))
      expected.set(date,latest.id);
  }
  for (let end=ids.length; end>0 && expected.size; end-=64) {
    const start=Math.max(0,end-64);
    const batch=ids.slice(start,end).filter((id,i)=>expected.has(dates[start+i]) && uuid(id));
    if (!batch.length) continue;
    const edges=new Map();
    for (const edge of sql.exec(`SELECT l.id,l.shared,v.day,v.prior,b.publication AS head,p.staff
      FROM roster_logs l
      LEFT JOIN roster_visible_prior v ON v.publication=l.id
      LEFT JOIN roster_duty_basis b ON b.day=v.day
      LEFT JOIN roster_personal_links p ON p.publication=l.id AND p.staff=? AND p.email=?
      WHERE l.id IN (${batch.map(()=>'?')})`,staff,email,...batch)) edges.set(edge.id,edge);
    for (let i=end-1; i>=start; i--) {
      const date=dates[i], id=ids[i], edge=edges.get(id);
      if (!expected.has(date)) continue;
      // Never visible revisions may occur between two issued versions.
      // Do not jump over an intervening shared version, even on a bad edge.
      if (expected.get(date)!==id && edge?.shared===0 && edge.day===null) continue;
      const wanted=expected.get(date);
      expected.delete(date);
      if (wanted!==id || edge?.day!==date || edge.shared!==1 || edge.head!==last.get(date) ||
          edge.staff!==staff) continue;
      const prior=positions.get(edge.prior);
      if (edge.prior!==null && (!(prior<i) || dates[prior]!==date)) continue;
      let rows;
      try { rows=publicationSnapshot(sql,date,id).rows; } catch { continue; }
      const latest=id===edge.head;
      if (latest && JSON.stringify(rows)!==JSON.stringify(part(sql,'publish/'+date))) continue;
      const own=rows.filter(row=>row?.coverStaffId===staff);
      if (own.some(r=>!validPeriod(r.period)) || new Set(own.map(r=>r.period)).size!==own.length) continue;
      if (edge.prior!==null) expected.set(date,edge.prior);
      if (own.length) yield {date,publication:id,latest,rows:own.sort((a,b)=>a.period-b.period)};
    }
  }
}

// Only the rules frozen with this release can support historical directions.
// The receipt covers the publication. It is not evidence of provider delivery.
function* entries(sql,staff,email) {
  for (const {date,publication,latest,rows} of releases(sql,staff,email)) {
    const [saved]=sql.exec(`SELECT
      CASE WHEN json_valid(l.detail) THEN
        CASE WHEN json_type(l.detail,'$.publishedAt')='integer' THEN json_extract(l.detail,'$.publishedAt') END
      END AS publishedAt,
      CASE WHEN json_valid(l.detail) THEN
        CASE WHEN json_type(l.detail,'$.periodTimes')='array' THEN json_extract(l.detail,'$.periodTimes') END
      END AS times, d.rules, a.at AS acknowledgedAt
      FROM roster_logs l LEFT JOIN roster_directions d ON d.publication=l.id
      LEFT JOIN wa_ack a ON a.publication=l.id AND a.staff=? WHERE l.id=? AND l.shared=1`,staff,publication);
    if (!saved) continue;
    const times=readTimes(saved.times);
    let rules=[];
    if (saved.rules) {
      try { rules=validateCustomInstructions(JSON.parse(saved.rules)); }
      catch { /* An invalid rule is not evidence for any recipient. */ }
    }
    for (const row of rows) {
      const {period,subject,venue}=row;
      if (row.members && (!Array.isArray(row.members) ||
          !row.members.every(m=>m && !m.members && validMembership(m)))) continue;
      const name=lessonLabel({className:row.className,groupOnly:row.groupOnly,members:row.members});
      if ([subject,venue,name].some(v=>v!=null && (typeof v!=='string' || v.length>8000))) continue;
      yield {date,publication,latest,period,subject:subject || '',className:name || '',venue:venue || '',
        ...(row.charge===0 && {combined:true}), ...(times?.[period] && {time:times[period]}),
        ...(stamp(saved.publishedAt) && {publishedAt:saved.publishedAt}),
        ...(stamp(saved.acknowledgedAt) && {acknowledgedAt:saved.acknowledgedAt}),
        directions:directions(rules,row)};
    }
  }
}

const encoder=new TextEncoder();
const key = row => row.publication+':'+row.period;
export function personalHistory(sql,user,body,revision) {
  if (!['admin','power','user'].includes(user.role) || body?.expectedRole!==user.role)
    throw new Problem('Refresh Roster to check your access.',403);
  const {after}=body;
  if (Object.keys(body).some(k=>!['expectedActor','expectedRole','revision','after'].includes(k)) ||
      (after!==undefined && (typeof after!=='string' || !uuid(after.slice(0,36)) || !/^:(?:[0-9]|[1-3][0-9])$/.test(after.slice(36)))))
    throw new Problem('Check the duty history request.');
  if (body.revision!==revision) throw stale();
  const staff=verifiedContacts(sql).get(user.email);
  const result={revision,entries:[],next:null};
  let found=after===undefined, bytes=0;
  // A cursor can only resume at a row this account can still see. It does
  // not select a publication or grant access to any unverified predecessor.
  if (staff) for (const row of entries(sql,staff,user.email)) {
    if (!found) {
      found=key(row)===after;
      continue;
    }
    bytes+=encoder.encode(JSON.stringify(row)).length;
    if (result.entries.length>=30 || (result.entries.length && bytes>224*1024)) {
      result.next=key(result.entries.at(-1));
      break;
    }
    result.entries.push(row);
  }
  if (!found) throw stale();
  return result;
}
