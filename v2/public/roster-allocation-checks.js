// Only these aggregates may leave the allocator. One candidate can fail
// several checks, but a schedule conflict counts once whatever its cause.
const labels = new Map([
  ['unavailable','schedule conflict'], ['absent','schedule conflict'], ['peer-reserved','schedule conflict'],
  ['no-timetable','missing baseline'], ['quota-unverified','unverified R'], ['quota-exhausted','insufficient R'],
  ['employment-period','hit employment period restrictions'], ['started','included a started period'],
  ['employment-cap','weekly cap check'], ['employment-cap-unverified','unverified weekly cap'],
  ['daily-total','hit the daily total limit'], ['daily-relief','hit the daily relief limit'], ['consecutive','hit the consecutive limit'],
  ['block-anchor','continuity requirement'],
]);

export function countRejection(checks, reasons, loadKnown) {
  if (!reasons.length) return;
  checks.rejected++;
  const rules = new Set(reasons.map(reason => {
    // Only the decision point has the effective load. Missing weekly
    // evidence must not be described as a verified breach.
    if (reason === 'employment-cap' && loadKnown != null)
      return loadKnown ? 'would exceed the weekly cap' : 'lacked a verified weekly load';
    return labels.get(reason) || 'other eligibility check';
  }));
  for (const rule of rules) checks.rules[rule] = (checks.rules[rule] || 0) + 1;
}
