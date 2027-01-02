import { ready, retrieve, verifySender } from './wa-provider.mjs';
import { mergeTemplates, venueApprovalTemplate, venueCancellationTemplate } from './wa-catalog.mjs';
import { preferences } from './wa-settings.mjs';

const identity = row => row.name + ':' + row.language;
const notices = new Set([venueApprovalTemplate, venueCancellationTemplate].map(identity));
const quarterHour = 15 * 60 * 1000;

// A saved pending entry is not authority to send. Only a complete listing
// with the exact approved contracts and no unrelated changes can replace it.
function reconcile(saved, listed) {
  const index = new Map(listed.map(row => [identity(row), row]));
  if (index.size !== listed.length || listed.length !== saved.length) return;
  const allowed = new Set(mergeTemplates(listed).filter(t => t.preferred && !t.unsupported).map(identity));
  const result = [];
  for (const old of saved) {
    const key = identity(old), current = index.get(key);
    if (!current) return;
    index.delete(key);
    const pending = notices.has(key) && old.status === 'PENDING';
    if (pending && !allowed.has(key)) return;
    if ((!pending && old.status !== current.status) || old.category !== current.category ||
        JSON.stringify(old.components) !== JSON.stringify(current.components)) return;
    result.push(current);
  }
  return result;
}

function eligible(sql, now) {
  const [settings] = sql.exec(
    `SELECT s.updatedAt,s.catalog,c.generation FROM wa_settings s CROSS JOIN wa_connection c
     WHERE s.id=1 AND c.id=1 AND s.enabled=1 AND s.updatedAt>0 AND s.updatedAt<=?
       AND s.catalog IS NOT NULL AND c.checkedAt>0 AND COALESCE(c.problem,'')=''
       AND NOT EXISTS(SELECT 1 FROM wa_jobs WHERE status IN ('queued','sending'))`, now - quarterHour);
  if (!settings) return;
  const prefs = preferences(sql);
  if (prefs.enabled.includes('venue_booking')) return {...settings, revision:prefs.revision};
}

// Run after normal V2 work. One automatic check per saved pending catalogue.
// Never issue a message, replay a blocked job or change a switch here.
export async function reviewVenueTemplates(school, send=fetch, now=Date.now()) {
  const {sql,env} = school;
  if (!school.v2Workspace || !ready(env) || school.nextVenueReview > now) return;
  school.nextVenueReview = now + 60000;
  try {
    const start = eligible(sql,now);
    if (!start) return;
    const saved = JSON.parse(start.catalog);
    if (!saved.some(t => notices.has(identity(t)) && t.status === 'PENDING')) return;
    const [claim] = sql.exec(
      `INSERT INTO wa_venue_review(id,revision,at) VALUES(1,?,?)
       ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,at=excluded.at
       WHERE revision<excluded.revision RETURNING revision`,start.updatedAt,now);
    if (!claim) return;
    await verifySender(env,send);
    const next = reconcile(saved, await retrieve(env,send));
    if (!next) return;
    const current = eligible(sql,now);
    if (!current || start.revision !== current.revision || start.generation !== current.generation ||
        start.updatedAt !== current.updatedAt || start.catalog !== current.catalog) return;
    sql.exec('UPDATE wa_settings SET updatedAt=?,catalog=? WHERE id=1',now,JSON.stringify(next));
  } catch {
    // The normal admin refresh remains available. A failed background read
    // must not affect scheduled work or replace the last verified catalogue.
    console.warn('Could not check pending Venues templates. Use Refresh from Meta.');
  }
}
