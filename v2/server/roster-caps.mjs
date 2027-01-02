import { calculateQuotas, openingCap, quotaInputs } from '../public/roster-quota.js';
import { publishedCounts } from '../public/suite-roster-policy.js';
import { Problem } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';

const guarded = (p) => p?.group === 'UT' || p?.employmentCapRequired === true || p?.actualWeeklyCap != null;
const sameEvidence = (p, old) => old && p.group === old.group &&
  p.employmentCapRequired === old.employmentCapRequired &&
  p.actualWeeklyCap === old.actualWeeklyCap &&
  p.actualWeeklyOccupied === old.actualWeeklyOccupied;

function currentStaff(sql, settings) {
  const [publication] = sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
  const inputs = quotaInputs(publication && JSON.parse(publication.data));
  const byId = new Map();
  for (const row of calculateQuotas(inputs, settings))
    byId.set(row.id, byId.has(row.id) ? null : row);
  return byId;
}

// Opening R is net of earlier publications only. A future commitment still
// consumes a hard cap slot. Today's roster replaces today's publication.
function otherDates(date, later) {
  const start = Date.parse(date);
  const weekday = (new Date(start).getUTCDay() + 6) % 7;
  const keys = [];
  for (let n = later ? 1 : -weekday; n <= (later ? 6 - weekday : -1); n++)
    keys.push(new Date(start + n * 86400000).toISOString().slice(0,10));
  return keys;
}

function weekCounts(date, published, cache, previous, user) {
  const totals = new Map();
  return (id, later = false) => {
    if (!totals.has(later)) {
      const sum = new Map();
      for (const key of otherDates(date,later)) {
        if (!Object.hasOwn(published, key)) continue;
        // Do not reveal withheld counts through trial submissions.
        if (user && user.role !== 'admin' && previous.visibility?.[key] !== true &&
            !previous.onDuty?.[key]?.includes(user.email))
          throw new Problem('Ask an administrator to check this week’s publications and apply R.', 403);
        if (!cache.has(key)) cache.set(key, publishedCounts(published[key]));
        const counts = cache.get(key);
        if (!counts) throw new Problem('Check staff IDs and periods in published duties before applying R.', 409);
        for (const [staffId, count] of Object.entries(counts)) sum.set(staffId, (sum.get(staffId) || 0) + count);
      }
      totals.set(later,sum);
    }
    return totals.get(later).get(id) ?? 0;
  };
}

// The saved opening is evidence, never permission to exceed the current cap.
// Return the effective hard-limit occupancy without changing the daily R balance.
function checkedOccupancy(person, prior, source, given, assigning) {
  if (source === null) throw new Problem('Check duplicate staff IDs in published Deploy.', 409);
  const required = source ? openingCap(source).employmentCapRequired : guarded(prior);
  if (required && !guarded(person))
    throw new Problem('Keep the weekly employment cap. Check Deploy and apply R again.', 409);
  if (!guarded(person) && person.actualWeeklyOccupied == null) return null;

  // A baseline import or new-week copy can be deliberately unverified.
  if (!assigning && person.actualWeeklyCap == null && person.actualWeeklyOccupied == null) return null;
  if (!source || person.employmentCapRequired !== true || person.actualWeeklyCap == null ||
      person.actualWeeklyCap !== source.cap || (person.group === 'UT' && source.capBasis !== 'total'))
    throw new Problem('Weekly employment cap does not match published Deploy. Reload and apply R.', 409);
  if (!assigning && person.actualWeeklyOccupied == null) return null;
  const expected = openingCap(source, given(person.id));
  if (expected.actualWeeklyOccupied == null || person.actualWeeklyOccupied !== expected.actualWeeklyOccupied)
    throw new Problem('Weekly workload changed. Reload and apply R before assigning cover.', 409);
  return expected.actualWeeklyOccupied + (assigning ? given(person.id,true) : 0);
}

// Check all charged cover at a run or publication. For ordinary edits check
// only recipients of new duties, so removals and unrelated dates remain editable.
function charges(day, before, review) {
  const totals = new Map();
  if (!review && before?.assignments === day.assignments) return totals;
  const prior = new Map((before?.assignments || []).filter(a=>a.charge !== 0).map(a=>[a.demandId,a.staffId]));
  const changed = new Set(), manual = new Map();
  const saved = new Map((before?.assignments || []).map(a=>[a.demandId,a]));
  for (const a of day.assignments || []) {
    if (a.charge === 0) continue;
    if (prior.get(a.demandId) !== a.staffId) changed.add(a.staffId);
    if (review && a.origin==='smc' && a.manualReceiptId &&
        saved.get(a.demandId)?.manualReceiptId===a.manualReceiptId && prior.get(a.demandId)===a.staffId)
      manual.set(a.staffId,(manual.get(a.staffId) || 0)+1);
    totals.set(a.staffId,(totals.get(a.staffId) || 0) + 1);
  }
  // Count every commitment against new proposals. Merely publishing or
  // retaining an officer's completed exception must not undo that decision.
  for (const [id,count] of totals) if (!changed.has(id)) {
    if (!review || count===manual.get(id)) totals.delete(id);
    else if (manual.has(id)) totals.set(id,count-manual.get(id));
  }
  return totals;
}

// Each save has already validated the new publication and the run's inputs.
export function verifyCaps(sql, previous, next, user = null) {
  const added = next.archive?.[previous.archive?.length || 0];
  const run = next.runs?.[previous.runs?.length || 0];
  const published = added ? {...previous.published,[added.date]:added.rows} : previous.published || {};
  const cache = new Map();
  let staff;
  for (const [date, day] of Object.entries(next.days || {})) {
    const before = previous.days?.[date];
    const duties = charges(day,before,run?.date === date || added?.date === date);
    if (before?.staff === day.staff && !duties.size) continue;
    const old = new Map((before?.staff || []).map(p => [p.id, p]));
    const given = weekCounts(date,published,cache,previous,user);
    for (const person of day.staff) {
      const prior = old.get(person.id), count = duties.get(person.id) || 0;
      if (!count && sameEvidence(person, prior)) continue;
      staff ??= currentStaff(sql, previous.quotaSettings);
      const occupied = checkedOccupancy(person,prior,staff.get(person.id),given,count > 0);
      if (count && occupied != null && occupied + count > person.actualWeeklyCap)
        throw new Problem('Weekly employment cap exceeded. Check published duties and choose another teacher.',409);
    }
  }
}

// The alarm reads at most six other publications, never the school's archive.
// A missing chunk is a storage failure, not an empty day.
function scheduledWeek(sql,date,publishedDates,visible) {
  const published = {};
  for (const key of [...otherDates(date,false),...otherDates(date,true)]) {
    if (!publishedDates.includes(key)) continue;
    // A peer choice is shared with other teachers. Do not let hidden
    // publication counts determine which of them appear available.
    if (visible && visible[key] !== true) {
      // Unverified for the whole batch. Never fetch the hidden rows.
      published[key]=null;
      continue;
    }
    const chunks = [];
    for (const {seq,content} of sql.exec('SELECT seq,content FROM suite_roster_data WHERE part=? ORDER BY seq','publish/'+key)) {
      if (seq !== chunks.length) throw Error('Incomplete weekly publication.');
      chunks.push(content);
    }
    published[key] = JSON.parse(chunks.join(''));
  }
  return published;
}

export function scheduledCaps(sql,day) {
  return capReader(sql)(day);
}

// Cache the Deploy calculation only for this synchronous operation.
export function capReader(sql,peer=false) {
  const {data,publishedDates} = reportIndex(sql);
  const exists = [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='publications'")].length;
  const current = exists ? currentStaff(sql,data.quotaSettings) : new Map();
  const visible=peer ? data.visibility || {} : null;
  return day=>projectCaps(day,current,()=>scheduledWeek(sql,day.date,publishedDates,visible));
}

function projectCaps(day,current,week) {
  let counts, withheld = false;
  const given = (id,later) => {
    counts ??= weekCounts(day.date,week(),new Map());
    return counts(id,later);
  };
  const staff = day.staff.map(person => {
    try {
      const occupied = checkedOccupancy(person,person,current.get(person.id),given,true);
      return occupied == null ? person : {...person,actualWeeklyOccupied:occupied};
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      // Retain existing commitments. Only new cover is withheld.
      withheld = true;
      return {...person,employmentCapRequired:true,actualWeeklyCap:null,actualWeeklyOccupied:null};
    }
  });
  return {day:{...day,staff},withheld};
}

// A peer volunteers regardless of opening R. Only the employment limit
// applies here. Accepting replaces any automatic cover on the same rows.
export function fitsPeerCover(person,assignments,rows=[]) {
  if (!person.employmentCapRequired) return true;
  const {actualWeeklyOccupied:occupied,actualWeeklyCap:limit}=person;
  if (!Number.isFinite(occupied) || !Number.isFinite(limit)) return false;
  const kept=assignments.filter(a=>a.staffId===person.staffId && a.charge!==0 &&
    !rows.some(d=>d.id===a.demandId));
  // Report Absence offers individual periods before a demand exists.
  return occupied+kept.length+(rows.length || 1)<=limit;
}
