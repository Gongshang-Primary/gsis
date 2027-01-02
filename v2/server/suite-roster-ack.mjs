// The latest visible revision for each date anchors acknowledgement and reminder identity.
// Hidden edits cannot invalidate an acknowledgement for an unchanged set of duties.
import { dutyAccounts, sameDutyAccount, setupPersonalLinks, verifiedContacts, freezeLegacyAccounts } from './roster-duty-accounts.mjs';
import { setupAllocationLogs } from './roster-allocation-log.mjs';
import { partialMorning } from './wa-morning.mjs';
import { directions } from '../public/roster-notices.js';
import { rowKey, startFor } from './wa-roster.mjs';
import { preferences } from './wa-settings.mjs';
import { publishedTimes, dutyStarts } from './roster-duty-times.mjs';
import { noticeRoster, publicationRows } from './suite-roster-storage.mjs';
import { Problem } from './classes.mjs';

export function setupAcknowledgements(sql) {
  setupAllocationLogs(sql);
  setupPersonalLinks(sql);
  freezeLegacyAccounts(sql);
  sql.exec(
    'CREATE TABLE IF NOT EXISTS roster_directions(publication TEXT PRIMARY KEY, rules TEXT NOT NULL)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS roster_duty_basis(day TEXT PRIMARY KEY, publication TEXT, origins TEXT)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS roster_visible_prior(publication TEXT PRIMARY KEY, day TEXT, prior TEXT)',
  );
}

function published(data) {
  return new Map((data.archive || []).map((record) => [record.date, record]));
}

// Snapshot rules once at publication. Draft edits, show/hide and retries cannot
// change the instructions already seen by a relief teacher.
export function publishedRules(sql, publication) {
  if (!publication) return [];
  const [saved] = sql.exec('SELECT rules FROM roster_directions WHERE publication=?', publication);
  return saved ? JSON.parse(saved.rules) : [];
}

export function duties(rows, rules) {
  const grouped = new Map();
  for (const row of rows || []) {
    if (!row.coverStaffId) continue;
    if (!grouped.has(row.coverStaffId)) grouped.set(row.coverStaffId, []);
    grouped.get(row.coverStaffId).push(JSON.stringify([rowKey(row), directions(rules, row)]));
  }
  return new Map([...grouped].map(([id, keys]) => [id, JSON.stringify(keys.sort())]));
}

// A bell can end one duty and start the next. Compare both boundaries for
// the same assigned lesson. An actual replacement has its own notice.
export function changedHours(before, rows, earlier, current, pending) {
  const changes = new Map();
  if (!current) return changes;
  const previous = new Set((before || []).map(rowKey));
  for (const row of rows || []) {
    const {period,coverStaffId:staff} = row;
    const after = current[period];
    if (!staff || !after || !previous.has(rowKey(row))) continue;
    const prior = earlier?.[period] || '';
    const origin = pending?.get(staff);
    const held = origin?.held && origin.hours.find(item => item.period === period);
    if (prior === after && !held) continue;
    if (!changes.has(staff)) changes.set(staff,[]);
    changes.get(staff).push({period,before:prior === after ? held.before : prior,after});
  }
  return changes;
}

function basis(sql, date) {
  const [record] = sql.exec('SELECT publication,origins FROM roster_duty_basis WHERE day=?', date);
  return {
    publication: record?.publication,
    origins: new Map(record ? JSON.parse(record.origins) : []),
  };
}

export function noticeOrigins(sql, date, publication) {
  const saved = basis(sql, date);
  return saved.publication === publication ? saved.origins : new Map();
}

// A timing-only change can reset a receipt on quiet publication, reveal or
// upgrade. It cannot start a new chain of alerts until the recipient is
// explicitly reviewed. A later unchanged publication preserves the hold.
export function reviewedHours(sql,date,publication,staff) {
  const origins = noticeOrigins(sql,date,publication);
  let changed = false;
  for (const id of staff) {
    const origin = origins.get(id);
    if (!origin?.held) continue;
    delete origin.held;
    delete origin.previous;
    origin.reviewedAt = new Date().toISOString();
    changed = true;
  }
  if (changed) sql.exec('UPDATE roster_duty_basis SET origins=? WHERE day=? AND publication=?',
    JSON.stringify([...origins]),date,publication);
}

export function dutyOrigins(sql, date, publication) {
  const current = noticeOrigins(sql,date,publication);
  for (const [staff, origin] of current) if (origin.cancelled) current.delete(staff);
  return current;
}

// Preview needs just the last visible snapshot, even after a hidden replacement.
// The narrow alarm projection contains only the most recent archive header.
export function lastVisible(sql, previous, date) {
  const saved = basis(sql, date);
  const current = previous.archive?.findLast(r => r.date === date);
  const id = saved.publication || (previous.visibility?.[date] && current?.id);
  if (!id) return {rows:[],origins:new Map()};
  const rows = current?.id === id ? previous.published?.[date] : null;
  return {id, rows:rows || publicationRows(sql,date,id), origins:saved.origins};
}

// Runs in the Roster save transaction, including while WhatsApp is switched off.
export function carryAcknowledgements(sql, previous, next, reviewedId, morning, withdrawal) {
  const old = published(previous);
  const changed = new Map();
  for (const [date, record] of published(next)) {
    const before = old.get(date);
    const isNew = before?.id !== record.id;
    const partial=withdrawal && isNew && reviewedId===record.id;
    const snapshot = isNew ? (partial ? publishedRules(sql,before?.id) :
      (next.customInstructions || []).filter(r => r.enabled)) : null;
    if (snapshot?.length)
      sql.exec('INSERT OR IGNORE INTO roster_directions(publication,rules) VALUES(?,?)', record.id, JSON.stringify(snapshot));
    if (
      next.visibility?.[date] !== true ||
      (previous.visibility?.[date] === true && !isNew)
    )
      continue;
    const saved = basis(sql, date);
    if (saved.publication === record.id) continue;
    const last = saved.publication
      ? previous.archive?.find((r) => r.date === date && r.id === saved.publication)
      : previous.visibility?.[date]
        ? before
        : null;
    // A hidden snapshot must never be used to tell a teacher about a cancellation.
    // Record this edge even if automatic dispatch was disabled at publication.
    if (saved.publication && !last) throw new Problem('Missing prior visible roster. Check publication history.', 409);
    sql.exec('INSERT OR IGNORE INTO roster_visible_prior VALUES(?,?,?)',record.id,date,last?.id ?? null);
    changed.set(date,last);
    const rules = snapshot ?? publishedRules(sql, record.id);
    const prior = duties(last?.rows, publishedRules(sql, last?.id));
    const origins = [];
    const current = duties(next.published?.[date], rules);
    const earlierTimes = publishedTimes(sql,last?.id), times = publishedTimes(sql,record.id);
    const notices=partial && last?.id===before?.id
      ? partialMorning(sql,record,saved.origins,rules,times,(staff,origin)=>withdrawal(last,staff,origin))
      : reviewedId===record.id ? morning : undefined;
    const hadCover=new Set(prior.keys()),hasCover=new Set(current.keys());
    // A timetable change and cover share a single teacher receipt. Unseen
    // draft changes cannot satisfy it or invalidate the current release.
    function combine(map,staff,item) {
      if (item?.active) map.set(staff,JSON.stringify([map.get(staff),
        item.material.signature,item.material.timetablePeriods]));
    }
    for (const [staff,origin] of saved.origins) combine(prior,staff,origin.morning);
    if (notices) {
      const changed=[];
      for (const [staff,item] of notices) {
        combine(current,staff,item);
        if (item.active) changed.push(staff);
      }
      // Use the indexed personal link for each reader. Scanning every
      // teacher's comparison for every visible date would expose extra
      // data to the query and double the number of reads.
      if (changed.length) sql.exec(`UPDATE roster_personal_links
        SET detail=json_set(detail,'$.timetableChanged',json('true'))
        WHERE publication=? AND staff IN (SELECT value FROM json_each(?))`,record.id,JSON.stringify(changed));
    }
    const adjusted = changedHours(last?.rows,record.rows,earlierTimes,times);
    const outstanding = new Map([...saved.origins].filter(([,origin])=>origin.held));
    const receipts = new Set(last && (adjusted.size || outstanding.size) ? [...sql.exec(
      'SELECT staff FROM wa_ack WHERE publication=?',last.id)].map(r=>r.staff) : []);
    for (const staff of receipts) outstanding.delete(staff);
    const waiting = outstanding.size
      ? changedHours(last?.rows,record.rows,earlierTimes,times,outstanding) : adjusted;
    const earlier = dutyAccounts(sql,last?.id);
    const released = dutyAccounts(sql,record.id);
    // A later reveal or partial release can retain a snapshot whose account
    // has since changed. Do not carry receipts onto that release.
    const accounts = earlier && !released.legacyOpen ? verifiedContacts(sql) : null;
    for (const [staff, signature] of current) {
      const account = sameDutyAccount(earlier,released,staff)
        && (!accounts || accounts.get(released.emails.get(staff))===staff);
      const unchanged = account && prior.get(staff) === signature;
      const same = unchanged && !adjusted.has(staff);
      if (same)
        sql.exec(
          'INSERT OR IGNORE INTO wa_ack(publication,staff,at) SELECT ?,staff,at FROM wa_ack WHERE publication=? AND staff=?',
          record.id,
          last.id,
          staff,
        );
      const priorOrigin = saved.origins.get(staff);
      const source = same ? last : record;
      const origin = same && priorOrigin ? priorOrigin : {id:source.id,at:source.at};
      // A different period can change while the original one still awaits
      // review. Only retain the hold for the same account and lesson.
      if (account && !same && waiting.has(staff)) {
        origin.hours = waiting.get(staff);
        origin.held = true;
      }
      if (unchanged && !same) {
        // Keep the previous delivery identity while a review is pending.
        // A clock change cannot resolve an uncertain provider submission.
        origin.previous = priorOrigin?.previous || {id:priorOrigin?.id || last.id,publication:last.id};
        // Keep already acknowledged periods quiet and outstanding reminders
        // on their original deduplication key for the same teacher.
        for (const row of record.rows) {
          if (row.coverStaffId !== staff || origin.hours.some(item=>item.period===row.period)) continue;
          (origin.inherited ??= {})[row.period] = receipts.has(staff) ? {acknowledged:true}
            : priorOrigin?.inherited?.[row.period] || {
              id:priorOrigin?.id || last.id,at:priorOrigin?.reviewedAt || priorOrigin?.at || last.at,
            };
        }
      }
      const note=notices?.get(staff);
      origins.push([staff,note ? {...origin,morning:note} : origin]);
    }
    // Carry a cancellation while the teacher still has no duties. A later
    // reassignment ends it, even if their cover is removed again afterwards.
    for (const staff of prior.keys()) if (!current.has(staff))
      origins.push([staff,{id:record.id,at:record.at,cancelled:true}]);
    for (const [staff,origin] of saved.origins) if (origin.cancelled && !current.has(staff) && !prior.has(staff))
      origins.push([staff,origin]);
    if (notices) for (const [staff,item] of notices) {
      if (current.has(staff)) continue;
      const cancelled=origins.find(entry=>entry[0]===staff);
      if (cancelled) cancelled[1].morning=item;
      else origins.push([staff,{id:record.id,at:record.at,cancelled:true,morning:item}]);
    }
    // Losing the final relief period and receiving a current timetable
    // are independent facts. Preserve the release that cancelled cover,
    // without turning a current timetable job into a cancelled duty.
    for (const [staff,entry] of origins) {
      if (hasCover.has(staff)) continue;
      const previous=saved.origins.get(staff);
      if (!entry.morning && !previous?.morning && !previous?.coverCancelledBy) continue;
      const cancelled=hadCover.has(staff) ? record.id : previous?.coverCancelledBy ||
        (previous?.cancelled && !previous.morning ? previous.id : undefined);
      if (cancelled && sameDutyAccount(earlier,released,staff)) entry.coverCancelledBy=cancelled;
      else delete entry.coverCancelledBy;
    }
    sql.exec(
      'INSERT OR REPLACE INTO roster_duty_basis VALUES(?,?,?)',
      date,
      record.id,
      JSON.stringify(origins),
    );
  }
  return changed;
}

// Only today's visible, imminent, unacknowledged relief. Never inspect draft assignments.
export function rosterWarnings(sql, user, now = Date.now()) {
  const date = new Date(now + 480 * 60000).toISOString().slice(0, 10);
  const data = noticeRoster(sql, date, date);
  if (!['admin', 'power'].includes(user.role) && !data.onDuty?.[date]?.includes(user.email))
    throw new Problem('Only managers or today’s duty officers can review reminders.', 403);
  const publication = published(data).get(date);
  const pending = [];
  if (data.visibility?.[date] === true && publication) {
    const { periodStarts, escalationMinutes } = preferences(sql).timing;
    const starts = dutyStarts(publishedTimes(sql,publication.id),periodStarts);
    const origins = dutyOrigins(sql,date,publication.id);
    const ack = new Set(
      [...sql.exec('SELECT staff FROM wa_ack WHERE publication=?', publication.id)].map((r) => r.staff),
    );
    for (const row of data.published?.[date] || []) {
      if (!row.coverStaffId || ack.has(row.coverStaffId)) continue;
      if (origins.get(row.coverStaffId)?.inherited?.[row.period]?.acknowledged) continue;
      const start = startFor(row, date, starts);
      if (start > now && start - now <= escalationMinutes * 60000)
        pending.push({ name: row.cover, period: row.period, minutes: Math.ceil((start - now) / 60000) });
    }
  }
  return { date, pending };
}

