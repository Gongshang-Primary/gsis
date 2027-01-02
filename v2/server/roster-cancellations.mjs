import { uniqueAccounts } from './roster-duty-accounts.mjs';

// Return only a period that this account previously covered and no longer
// covers. A missing duty, a delivery status or an old contact is not proof.
export function ownCancellations(sql, data, email, directory) {
  const staff = uniqueAccounts(directory).get(email);
  if (!staff) return {};
  const history = new Map(), latest = new Map(), candidates = new Set();
  const assigned = new Map();
  for (const record of data.archive || []) {
    const {date,id,rows} = record;
    if (data.visibility?.[date] !== true || !Array.isArray(data.published?.[date])) continue;
    latest.set(date,id);
    if (!Array.isArray(rows)) continue;
    if (!assigned.has(date)) assigned.set(date,new Set(data.published[date]
      .filter(row=>row.coverStaffId===staff).map(row=>row.period)));
    const periods = new Set();
    for (const row of rows) if (row.coverStaffId===staff) {
      periods.add(row.period);
      if (!assigned.get(date).has(row.period)) candidates.add(date);
    }
    history.set(id,{date,periods,order:history.size});
  }
  const dates = [...candidates].filter(date => {
    const current = history.get(latest.get(date));
    const active = assigned.get(date);
    return current && active.size===current.periods.size && [...active].every(p=>current.periods.has(p));
  });
  const result = {};
  for (let i=0; i<dates.length; i+=80) {
    const batch = dates.slice(i,i+80);
    // No private classes, lesson text, names or dispatch records are needed.
    // Both endpoints and every intervening visible release must belong to
    // this account. Never walk the raw archive order across a hidden edit.
    const links = new Map();
    for (const row of sql.exec(`SELECT v.day,v.publication,v.prior,b.publication AS current,
        CASE WHEN v.publication=b.publication AND json_valid(b.origins) THEN (
          SELECT COALESCE(json_extract(o.value,'$[1].coverCancelledBy'),
            CASE WHEN json_type(o.value,'$[1].cancelled')='true' THEN json_extract(o.value,'$[1].id') END)
          FROM json_each(b.origins) o
          WHERE o.type='array' AND json_extract(o.value,'$[0]')=p.staff LIMIT 1
        ) END AS cancelledBy,
        CASE WHEN json_valid(l.detail) THEN json_extract(l.detail,'$.publishedAt') END AS publishedAt,
        a.at AS acknowledgedAt
      FROM roster_visible_prior v
      JOIN roster_duty_basis b ON b.day=v.day
      JOIN roster_logs l ON l.id=v.publication AND l.shared=1
      JOIN roster_personal_links p ON p.publication=v.publication AND p.staff=? AND p.email=?
      LEFT JOIN wa_ack a ON a.publication=p.publication AND a.staff=p.staff
      WHERE v.day IN (${batch.map(()=>'?').join(',')})`,staff,email,...batch))
      if (history.get(row.publication)?.date===row.day) links.set(row.publication,row);
    for (const date of batch) {
      const publication = latest.get(date);
      let release = links.get(publication);
      if (release?.current!==publication) continue;
      const seen = new Set(history.get(publication).periods);
      const removed = [], cancelledBy = release.cancelledBy;
      while (release.prior) {
        const previous = links.get(release.prior);
        if (!previous || previous.day!==date) break;
        const earlier = history.get(previous.publication);
        if (earlier.order>=history.get(release.publication).order) break;
        // New cover after a gap ends the old cancellation, even when the
        // new assignment uses a different period on the same day.
        if (seen.size && !earlier.periods.size) break;
        // A complete removal has an explicit cancellation origin. For a
        // partial release, both endpoints still have published assignments.
        if (!seen.size && earlier.periods.size && cancelledBy!==release.publication) break;
        for (const period of earlier.periods) {
          // Reassignment supersedes an earlier cancellation of that period.
          if (!Number.isInteger(period) || period<0 || seen.has(period)) continue;
          seen.add(period);
          removed.push({period,
            ...(stamp(release.publishedAt) && {publishedAt:release.publishedAt}),
            ...(stamp(previous.acknowledgedAt) && {earlierAcknowledgedAt:previous.acknowledgedAt})});
        }
        release = previous;
      }
      if (removed.length) result[date]={publication,removed:removed.sort((a,b)=>a.period-b.period)};
    }
  }
  return result;
}

const stamp = value => Number.isSafeInteger(value) && value>0 && value<=8640000000000000;
