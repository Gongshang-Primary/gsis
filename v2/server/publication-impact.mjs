import { Problem } from './classes.mjs';
import { currentInventory, publicationRooms } from './publication-rooms.mjs';
import { occupancy, register } from './venue-source.mjs';
import { preferences } from './wa-settings.mjs';
import { interval, timetableRows, venueConflict } from '../public/venue-time.js';
import { minute } from '../public/lord-schedule.js';

// Only operational lessons can displace an ad hoc booking. Index the
// timetable once per side, including adjacent dates for room turnaround.
function conflicts(sql, rooms, source, starts, snapshot, days) {
  if (!days.length) return () => null;
  const slots = occupancy(sql, rooms, source, starts, snapshot, days);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const span = (row) => interval(byId.get(row.room), row.date, minute(row.from), minute(row.to));
  const dates = new Map();
  for (const row of timetableRows(slots, days[0].date, days.at(-1).date)) {
    const period = span(row);
    for (const day of [period.day - 1440, period.day, period.day + 1440]) {
      if (!dates.has(day)) dates.set(day, []);
      dates.get(day).push({ period, source: row.timetableSource });
    }
  }
  return (booking) => {
    const request = span(booking);
    return dates.get(request.day)?.find((item) => venueConflict(request, item.period))?.source;
  };
}

function inventoryChanges(before, after) {
  const old = new Map(before.map((r) => [r.id, r]));
  let added = 0,
    changed = 0;
  for (const row of after) {
    const prior = old.get(row.id);
    if (!prior) added++;
    else if (['unit', 'name', 'short'].some((field) => prior[field] !== row[field])) changed++;
    old.delete(row.id);
  }
  return { added, changed, retired: old.size };
}

export function venueImpact(sql, next, now) {
  const current = currentInventory(sql);
  const hasSuite = [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_documents'")]
    .length;
  const [doc] = hasSuite ? sql.exec("SELECT revision,data FROM suite_documents WHERE module='venues'") : [];
  const [roster] = hasSuite ? sql.exec("SELECT revision FROM suite_documents WHERE module='roster'") : [];
  const saved = doc ? JSON.parse(doc.data) : {};
  const previous = register(saved, current.venues);
  const data = register(previous, next);
  const original = new Map(current.venues.map((r) => [r.id, r]));
  const live = new Set(next.map((r) => r.id));
  const candidates = previous.bookings.filter(
    (b) =>
      b.kind === 'Booking' &&
      ['Pending', 'Confirmed'].includes(b.status) &&
      original.has(b.room) &&
      Date.parse(b.date + 'T' + b.from + ':00+08:00') > now,
  );
  const dates = new Set(candidates.map((b) => Date.parse(b.date)));
  const days = [];
  const bindings = publicationRooms(sql, next, now, current, previous.rooms, (day) => {
    const date = Date.parse(day.date);
    if (dates.has(date) || dates.has(date - 86400000) || dates.has(date + 86400000))
      days.push({ date: day.date, lessons: day.lessons, staplerDate: day.staplerDate });
  });
  const starts = days.length ? preferences(sql).timing.periodStarts : [];
  const prior = conflicts(sql, previous.rooms, current.venues, starts, current, days);
  const proposed = conflicts(sql, data.rooms, next, starts, { bindings }, days);
  const cancelled = new Map();
  let pending = 0,
    removed = 0;
  for (const b of candidates) {
    const source = original.get(b.room);
    const retired = !live.has(b.room);
    const reason = retired ? 'inventory' : proposed(b);
    if (!reason || (!retired && prior(b))) continue;
    if (b.status === 'Pending') pending++;
    if (retired) removed++;
    cancelled.set(b.id, {
      ...b,
      status: 'Cancelled',
      timetableConflict: reason,
      roomLabel: source.unit + ' · ' + source.name,
    });
  }
  data.bookings = data.bookings.map((b) => cancelled.get(b.id) || b);
  const summary = {
    ...inventoryChanges(current.venues, next),
    count: cancelled.size,
    pending,
    removed,
    edition: current.edition,
    revision: doc?.revision || 0,
  };
  const evidence = JSON.stringify([
    summary,
    roster?.revision || 0,
    starts,
    [...cancelled.values()].map((b) => [b.id, b.room, b.date, b.from, b.to, b.timetableConflict]),
  ]);
  return {
    bindings,
    previous,
    data,
    summary,
    evidence,
    update:
      hasSuite &&
      (cancelled.size > 0 || (!!doc && JSON.stringify(previous.rooms) !== JSON.stringify(data.rooms))),
  };
}

export function applyImpact(sql, impact, actor, now, edition, notify) {
  if (!impact.update) return;
  const {
    previous,
    data,
    summary: { count, revision },
  } = impact;
  const raw = JSON.stringify(data);
  if (new TextEncoder().encode(raw).length > 1800000)
    throw new Problem('Venue history exceeds storage capacity.');
  sql.exec("UPDATE suite_documents SET data=?,revision=revision+1 WHERE module='venues'", raw);
  sql.exec(
    "INSERT INTO suite_history VALUES ('venues',?,?,?,?)",
    revision + 1,
    actor,
    now,
    'Deploy edition ' + edition + ' updated rooms. Cancelled ' + count + ' future bookings.',
  );
  if (count) notify?.(data, previous, actor, revision + 1, now);
}
