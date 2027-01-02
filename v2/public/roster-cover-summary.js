// A teacher may have several rows for one period. One shared lesson may
// appear on several teachers' screens. Always key the daily count by demand.
export function coverage(state) {
  const away=new Map(),excluded=new Set(),seen=new Set(),gaps=new Set();
  for (const p of state.staff) if (!p.active || !p.eo) excluded.add(p.staffId);
  for (const {staffId,periods} of state.absences) {
    if (!away.has(staffId)) away.set(staffId,new Set());
    for (const period of periods) away.get(staffId).add(period);
  }
  const skipped=new Set(state.manualNoCover);
  const decisions=new Map(state.assignments.map(a=>[a.demandId,a.staffId]));
  for (const d of state.demands) {
    if (d.retainedOnly || skipped.has(d.id) || (d.subjectRule?.reliefRequired===false && !decisions.has(d.id))) continue;
    seen.add(d.id);
    const staffId=decisions.get(d.id);
    if (!staffId || excluded.has(staffId) || away.get(staffId)?.has(d.period)) gaps.add(d.id);
  }
  const unfilled=row=>gaps.has(row.id);
  function tally(rows) {
    const required=new Set(),open=new Set();
    for (const r of rows) {
      if (seen.has(r.id)) required.add(r.period);
      if (unfilled(r)) open.add(r.period);
    }
    return {required:required.size,open:open.size};
  }
  return {unfilled,tally,required:seen.size,open:gaps.size};
}
