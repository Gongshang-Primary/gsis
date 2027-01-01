// Editor evidence is deliberately separate from selections.why and report.text.
// The published log and local text file have different audiences. A missing
// entry must never imply ineligibility.
export function decisionReview(day, demands, result, picks) {
  const {search,policyVersion} = result;
  const stopped = search.status === 'bounded';
  const status = stopped ? 'Search stopped at the limit' : 'Greedy search with bounded backfill';
  const summary = result.engineVersion + ' · Policy ' + policyVersion + ' · ' + status + ' · ' + search.comparisons + '/' +
    search.budget + ' checks · ' + result.backfill.length + ' backfill moves';
  const names = new Map(day.staff.map(p => [p.id,p.name.replace(/\S+@\S+/g,'[redacted]')]));
  const lessons = new Map(demands.map(d => [d.id,d]));
  const rows = [];
  let room = 16 * 1024;
  const encoder = new TextEncoder();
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
  const moved = new Set(result.backfill.flatMap(m => [m.fromDemandId,m.toDemandId]));
  for (const move of result.backfill) {
    const {fromDemandId:from,toDemandId:to,movedStaffId,replacementStaffId} = move;
    const text = 'Backfill moved ' + names.get(movedStaffId) + ' from P' + lessons.get(from).period +
      ' to P' + lessons.get(to).period + '. ' + names.get(replacementStaffId) +
      ' filled the original duty. No alternative ranking recorded for this move.';
    if (!record(from,text) || !record(to,text)) break;
  }
  // Report checks against public timetable rules, never private reasons
  // behind individual exclusions. A check can involve an entire block.
  const open = new Map(result.unresolved.slice(0,64-rows.length).map(({demandId}) =>
    [demandId,{checks:0,employment:0,started:0,continuity:false}]));
  if (open.size) {
    for (const check of result.comparisons) {
      if (!check.reasons?.length) continue;
      for (const id of check.demandIds) {
        const slot = open.get(id);
        if (!slot) continue;
        slot.checks++;
        if (check.reasons.includes('employment-period')) slot.employment++;
        if (check.reasons.includes('started')) slot.started++;
        if (check.reasons.includes('block-anchor')) slot.continuity=true;
      }
    }
    for (const rule of result.exclusions)
      for (const id of rule.demandIds) if (open.has(id)) open.get(id).continuity=true;
  }
  for (const [id,slot] of open) {
    const parts = [stopped ? 'Search limit reached. Further choices remain unknown.' :
      'No valid assignment found by this search. This does not rule out a different arrangement.'];
    if (slot.checks) parts.push(slot.checks + ' rejected candidate checks for this period or block');
    if (slot.employment) parts.push(slot.employment + ' hit employment period restrictions');
    if (slot.started) parts.push(slot.started + ' included a started period');
    if (slot.continuity) parts.push('Continuity limited the choices');
    if (!record(id,parts.join(' · '))) break;
  }
  for (const [id,choice] of picks) {
    if (moved.has(id)) continue;
    const pool = choice.pool;
    if (!pool) break;
    const parts = [pool.eligible == null ? 'Layer count incomplete' : pool.eligible + ' eligible in this layer'];
    for (const {staffId,compared,reason} of pool.alternatives) {
      const rule = compared && reason !== 'staff ID' ? reason.replace(/([A-Z])/g,' $1').toLowerCase() : reason;
      parts.push(names.get(staffId) + (compared ? ' lost on ' : ' outside the comparison, ') + rule);
    }
    if (pool.eligible == null || pool.eligible > pool.alternatives.length + 1) parts.push('Partial list');
    if (!record(id,parts.join(' · '))) break;
  }
  return {summary,rows};
}
