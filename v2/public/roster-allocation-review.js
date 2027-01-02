import {countRejection} from './roster-allocation-checks.js';

function ruleSummary(day,policy) {
  const gap = policy.ranking === 'gap';
  const rotates = gap || policy.layers.some(l => l.preferences.includes('rotation'));
  const limit = (n,name) => n == null ? 'no ' + name + ' limit' : n + ' ' + name;
  const limits = policy.layers.map(l => [limit(l.maxTotal,'total'),limit(l.maxRelief,'relief'),
    limit(l.maxConsecutive,'consecutive')].join(', '));
  const layers = new Set(limits).size === 1 ? ['All priorities · ' + limits[0]] :
    limits.map((text,i) => 'Priority ' + (i+1) + ' · ' + text);
  return [
    (day.policy ? 'Saved day rules' : 'Engine defaults') + ' · ' + day.date,
    gap ? 'Largest R gap then rotation. Daily ad hoc staff with fewer duties go first.' :
      'Capacity ranking uses each layer’s preferences. The score estimates individual openings. Weekly and consecutive limits are checked again for each choice.',
    rotates ? 'Rotation in this run starts at the rank saved for this date or zero. Retained duties and new picks advance it. Earlier dates are not read for rotation.' :
      'Rotation was disabled.',
    ...layers,
    'Each choice shows its own layer. Earlier checks are separate. Later layers are unchecked. Rule counts can overlap.',
  ].join(' · ');
}

function reasons(checks) {
  return Object.entries(checks.rules).map(([label,n]) =>
    n + ' ' + label + (label === 'schedule conflict' && n !== 1 ? 's' : ''));
}

// Editor evidence is deliberately separate from selections.why and report.text.
// The published log and local text file have different audiences. A missing
// entry must never imply ineligibility.
export function decisionReview(day, demands, result, picks, policy) {
  const {search,policyVersion} = result;
  const stopped = search.status === 'bounded';
  const status = stopped ? 'Search stopped at the limit' : 'Greedy search with bounded backfill';
  const summary = result.engineVersion + ' · Policy ' + policyVersion + ' · ' + status + ' · ' + search.comparisons + '/' +
    search.budget + ' checks · ' + result.backfill.length + ' backfill moves';
  const names = new Map(day.staff.map(p => [p.id,p.name.replace(/\S+@\S+/g,'[redacted]')]));
  const lessons = new Map(demands.map(d => [d.id,d]));
  const rows = [];
  const review = {summary,rules:ruleSummary(day,policy),rows};
  const encoder = new TextEncoder();
  let room = 16 * 1024 - encoder.encode(JSON.stringify(review)).length;
  function record(id,text) {
    const d = lessons.get(id);
    const shared = d.sharedKey ? 'Shared cover for ' + d.absentStaffIds.length + (d.absentStaffIds.length === 1 ? ' teacher. ' : ' teachers. ') : '';
    const row = {id,text:shared + text};
    const bytes = encoder.encode(JSON.stringify(row)).length + 1;
    if (room < bytes || rows.length >= 64) return false;
    rows.push(row);
    room -= bytes;
    return true;
  }

  // A move can supersede a greedy choice. Never present its discarded
  // alternatives as if the replacement had won that comparison.
  const moved = new Map();
  for (const move of result.backfill) {
    const {fromDemandId:from,toDemandId:to,movedStaffId,replacementStaffId} = move;
    const text = 'Backfill moved ' + names.get(movedStaffId) + ' from P' + lessons.get(from).period +
      ' to P' + lessons.get(to).period + '. ' + names.get(replacementStaffId) +
      ' filled the original duty.';
    for (const id of [from,to]) {
      if (!moved.has(id)) moved.set(id,[]);
      moved.get(id).push(text);
    }
  }
  // An intermediate duty is both a destination and a source. Keep its
  // complete sequence in one row so later readers cannot lose a step.
  for (const [id,steps] of moved)
    if (!record(id,steps.join(' ')+' No alternative ranking recorded for this move.')) break;
  // Report checks against public timetable rules, never private reasons
  // behind individual exclusions. A check can involve an entire block.
  const open = new Map(result.unresolved.slice(0,64-rows.length).map(({demandId}) =>
    [demandId,{rejected:0,rules:{},continuity:false}]));
  // Earlier layers can have different block lengths. Report only their
  // documented attempts, separate from the comparison at selection.
  const priority = new Map(policy.layers.map((l,i)=>[l.id,i]));
  const earlier = new Map();
  for (const [id,choice] of picks) {
    if (moved.has(id)) continue;
    if (!choice.pool || earlier.size + open.size + rows.length >= 64) break;
    earlier.set(id,{rejected:0,rules:{},priority:priority.get(choice.layer)});
  }
  if (open.size || earlier.size) {
    for (const check of result.comparisons) {
      if (!check.reasons?.length) continue;
      for (const id of check.demandIds) {
        const slot = open.get(id) || earlier.get(id);
        if (slot && (slot.priority == null || priority.get(check.layer) < slot.priority))
          countRejection(slot,check.reasons);
      }
    }
    for (const rule of result.exclusions)
      for (const id of rule.demandIds) if (open.has(id)) open.get(id).continuity=true;
  }
  for (const [id,slot] of open) {
    const parts = [stopped ? 'Search limit reached. Further choices remain unknown.' :
      'No valid assignment found by this search. This does not rule out a different arrangement.'];
    if (slot.rejected) parts.push(slot.rejected + ' rejected candidate checks for this period or block',...reasons(slot));
    if (slot.continuity) parts.push('Continuity limited the choices');
    if (!record(id,parts.join(' · '))) break;
  }
  for (const [id,choice] of picks) {
    if (moved.has(id)) continue;
    const pool = choice.pool;
    if (!pool) break;
    const parts = [pool.eligible == null ? 'Layer count incomplete' : pool.eligible + ' eligible in this layer'];
    const {checks} = pool;
    if (checks.rejected) parts.push(checks.rejected + ' rejected for this ' + (choice.blockJump>1 ? 'block' : 'period'),...reasons(checks));
    if (checks.heldPeriods)
      parts.push('Continuity required the teacher already covering ' + checks.heldPeriods.map(n=>'P'+n).join(', '));
    if (checks.unchecked) parts.push(checks.unchecked + (checks.heldPeriods ?
      ' outside the final comparison due to continuity' : ' unchecked at selection'));
    for (const {staffId,compared,reason} of pool.alternatives) {
      const rule = compared && reason !== 'staff ID' ? reason.replace(/([A-Z])/g,' $1').toLowerCase() : reason;
      parts.push(names.get(staffId) + (compared ? ' lost on ' : ' outside the comparison, ') + rule);
    }
    if (pool.eligible == null || pool.eligible > pool.alternatives.length + 1) parts.push('Partial list');
    const prior = earlier.get(id);
    if (prior?.rejected) parts.push('Earlier layers · ' + prior.rejected +
      (prior.rejected === 1 ? ' rejected check' : ' rejected checks') + ' for this period or block',...reasons(prior));
    if (!record(id,parts.join(' · '))) break;
  }
  return review;
}
