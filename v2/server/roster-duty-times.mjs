import { schoolInterval } from '../public/roster-period-time.js';
import { keepIssuedHours, startedDuties } from '../public/roster-issued-hours.js';
import { dutyAccounts, verifiedContacts } from './roster-duty-accounts.mjs';
import { Problem } from './classes.mjs';
import { noticeRoster, publicationSnapshot } from './suite-roster-storage.mjs';
import { preferences } from './wa-settings.mjs';

const clock = /^([01]\d|2[0-3]):[0-5]\d$/;

// Only the recorded school intervals belong in the personal view. Never
// return a log or its other fields as part of a teacher's timetable.
export function readTimes(raw) {
  if (!raw) return;
  const times = JSON.parse(raw);
  if (!Array.isArray(times) || times.length !== 17) return;
  return times.map(readInterval);
}

export function readInterval(value) {
  if (typeof value !== 'string') return '';
  const [start,end,extra] = value.split(' to ');
  return extra === undefined && clock.test(start) && (clock.test(end) || end === '24:00') && end > start
    ? value : '';
}

// Read the immutable publication, never the current clock or a hidden draft.
// Pre-clock releases remain unknown until the next verified publication.
export function publishedTimes(sql, id) {
  return storedTimes(sql,id,true);
}

function storedTimes(sql, id, sharedOnly) {
  if (!id) return;
  return storedClocks(sql,[id],sharedOnly).get(id);
}

function storedClocks(sql, ids, sharedOnly) {
  const result = new Map();
  for (let offset=0; offset<ids.length; offset+=80) {
    const batch = ids.slice(offset,offset+80);
    for (const log of sql.exec(`SELECT id, CASE WHEN json_valid(detail) THEN
        CASE WHEN json_type(detail,'$.periodTimes')='array' THEN json_extract(detail,'$.periodTimes') END
      END AS times,
      CASE WHEN json_valid(detail) THEN json_type(detail,'$.periodTimes') ELSE 'invalid' END AS kind
      FROM roster_logs WHERE id IN (${batch.map(()=>'?').join(',')}) AND (shared=1 OR ?=0)`,...batch,sharedOnly ? 1 : 0)) {
      const times = readTimes(log.times);
      if (sharedOnly || !log.kind) result.set(log.id,times);
      else {
        // Missing clocks on old releases are distinct from a damaged snapshot.
        const starts = dutyStarts(times);
        const valid = times?.every((time,p) => time && time === schoolInterval(starts,p));
        result.set(log.id,valid ? times : []);
      }
    }
  }
  return result;
}

// Daily relief review can span a date range. Never give an off duty viewer
// a hidden clock or publish an archive identifier in the comparison.
export function reviewClocks(sql, data, user, selected) {
  const latest = new Map();
  for (const {date,id} of data.archive || []) {
    if ((selected && date!==selected) || !data.published?.[date]?.length) continue;
    if (user.role==='admin' || (['power','user'].includes(user.role) && data.onDuty?.[date]?.includes(user.email)))
      latest.set(date,id);
  }
  const clocks = storedClocks(sql,[...latest.values()],false);
  return Object.fromEntries([...latest].map(([date,id])=>[date,clocks.get(id) ?? null]));
}

export const dutyStarts = (times, fallback) => times?.map(value => value.slice(0,5)) ?? fallback;

const today = now => new Date(now + 28800000).toISOString().slice(0, 10);

// Read a single private snapshot for a scoped self release. Never put its
// membership, other duties or clock into the staff response.
export function releaseSnapshot(sql,data,date,now) {
  if (date !== today(now)) return;
  let record = data.archive?.findLast(r => r.date === date);
  if (!record && data.visibility?.[date] !== true)
    record = noticeRoster(sql,date,date,true).archive?.find(r => r.date === date);
  if (!record) return;
  if (!record.rows) record = publicationSnapshot(sql,date,record.id);
  return {record, times:storedTimes(sql,record.id,false)};
}

export function issuedClock(sql,data,date) {
  const previous = data.archive?.findLast(r => r.date === date);
  const rows = data.published?.[date];
  if (!previous || !rows?.length) return;
  const periods = [...new Set(rows.map(row=>row.period).filter(p=>p>=0 && p<=16))];
  if (!periods.length) return;
  return {date, periods, times:storedTimes(sql,previous.id,false)};
}

export function planningClock(sql,data,now = Date.now(),user) {
  const date = today(now);
  if (user && user.role !== 'admin' && !data.onDuty?.[date]?.includes(user.email)) return;
  return issuedClock(sql,data,date);
}

// Use the same complete clock in the notice preview, final review and log.
// The clock comes only from immutable server records. A draft cannot reset it.
export function publicationTimes(sql,data,record,now = Date.now()) {
  const starts = preferences(sql).timing.periodStarts;
  const issued = record && record.date <= today(now) && issuedClock(sql,data,record.date);
  if (issued?.times) {
    if (!issued.times.length)
      throw new Problem('Saved bell times are incomplete. Check the previous publication before republishing.',409);
    const started = new Set(startedDuties(issued, starts, now));
    const next = new Map(record.rows.map(row=>[row.id,row]));
    const previous = data.archive.findLast(r=>r.date===record.date);
    let accounts, current;
    for (const row of data.published[record.date]) {
      if (!started.has(row.period) || !row.coverStaffId) continue;
      // Shared IDs alone do not establish which teachers need cover. The
      // server rebuilds the membership on save, after the notice preview.
      const shared = previous.sharedAbsences?.[row.id];
      if (JSON.stringify(row) !== JSON.stringify(next.get(row.id)) ||
          (record.at && shared && JSON.stringify(shared) !== JSON.stringify(record.sharedAbsences?.[row.id])))
        throw new Problem('Published P' + row.period + ' has started. Restore its original cover and lesson before publishing later changes.',409);
      accounts ??= dutyAccounts(sql,previous.id);
      current ??= new Map([...verifiedContacts(sql)].map(([email,id])=>[id,email]));
      if (accounts.linked && accounts.emails.get(row.coverStaffId) !== current.get(row.coverStaffId))
        throw new Problem('A started duty has a changed login. Check the published teacher in Contacts before publishing again.',409);
    }
    if (keepIssuedHours(issued, starts, now)) return issued.times;
  }
  return Array.from({ length: 17 }, (_, period) => schoolInterval(starts, period));
}
