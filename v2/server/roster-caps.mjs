import { calculateQuotas, openingCap, quotaInputs } from '../public/roster-quota.js';
import { publishedCounts } from '../public/suite-roster-policy.js';
import { Problem } from './classes.mjs';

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

// Only the latest publication on each earlier day counts. The allocator
// handles the selected day separately. Hidden publications count here too.
function givenBefore(date, published, cache, previous, user) {
  const end = Date.parse(date);
  const sinceMonday = (new Date(end).getUTCDay() + 6) % 7;
  const totals = new Map();
  for (let n = sinceMonday; n > 0; n--) {
    const key = new Date(end - n * 86400000).toISOString().slice(0, 10);
    if (!Object.hasOwn(published, key)) continue;
    // Do not reveal withheld counts through trial submissions.
    if (user && user.role !== 'admin' && previous.visibility?.[key] !== true &&
        !previous.onDuty?.[key]?.includes(user.email))
      throw new Problem('Ask an administrator to check earlier publications and apply R.', 403);
    if (!cache.has(key)) cache.set(key, publishedCounts(published[key]));
    const counts = cache.get(key);
    if (!counts) throw new Problem('Check staff IDs and periods in earlier publications before applying R.', 409);
    for (const [id, count] of Object.entries(counts)) totals.set(id, (totals.get(id) || 0) + count);
  }
  return totals;
}

// Call after the roster save has validated identities, permissions and publication changes.
// No Deploy read for unrelated edits or unchanged historical days.
export function verifyCaps(sql, previous, next, user = null) {
  let staff, published;
  const cache = new Map();
  for (const [date, day] of Object.entries(next.days || {})) {
    const before = previous.days?.[date];
    if (before?.staff === day.staff) continue;
    const old = new Map((before?.staff || []).map(p => [p.id, p]));
    let given;
    for (const person of day.staff) {
      const prior = old.get(person.id);
      if (sameEvidence(person, prior)) continue;
      staff ??= currentStaff(sql, previous.quotaSettings);
      const source = staff.get(person.id);
      if (source === null) throw new Problem('Check duplicate staff IDs in published Deploy.', 409);
      const required = source ? openingCap(source).employmentCapRequired : guarded(prior);
      if (required && !guarded(person))
        throw new Problem('Keep the weekly employment cap. Check Deploy and apply R again.', 409);

      // A baseline import or new-week copy can be deliberately unverified.
      // A UT or capped teacher then remains ineligible for automatic relief.
      if (person.actualWeeklyCap == null && person.actualWeeklyOccupied == null) continue;
      if (!source || person.employmentCapRequired !== true || person.actualWeeklyCap == null ||
          person.actualWeeklyCap !== source.cap || (person.group === 'UT' && source.capBasis !== 'total'))
        throw new Problem('Weekly employment cap does not match published Deploy. Reload and apply R.', 409);
      if (person.actualWeeklyOccupied == null) continue;
      // Use the server's full history, never a client's partial view. The
      // validated save may have appended one new publication in this transaction.
      if (!published) {
        const added = next.archive?.[previous.archive?.length || 0];
        published = added ? {...previous.published,[added.date]:added.rows} : previous.published || {};
      }
      given ??= givenBefore(date, published, cache, previous, user);
      const expected = openingCap(source, given.get(person.id) ?? 0);
      if (person.actualWeeklyOccupied !== expected.actualWeeklyOccupied)
        throw new Problem('Weekly workload changed. Reload and apply R before auto relief.', 409);
    }
  }
}
