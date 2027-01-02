import { Problem } from './classes.mjs';
import { aliases, eachTimetableDay, roomResolver } from './venue-source.mjs';
import { preferences } from './wa-settings.mjs';
import { unitKey } from '../public/venue-fields.js';
import { periods } from '../public/roster-periods.js';
import { periodTime } from '../public/roster-period-time.js';

export function currentInventory(sql) {
  const [row] = sql.exec(`SELECT rowid AS edition, json_extract(data,'$.id') AS planId,
    CASE WHEN json_type(data,'$.venues')='array' THEN json_extract(data,'$.venues') END AS venues
    FROM publications ORDER BY rowid DESC LIMIT 1`);
  const venues = row?.venues ? JSON.parse(row.venues) : [];
  return { edition: row?.edition || 0, planId: row?.planId, venues };
}

// Bind only active operational labels. A saved STAPLER draft does not
// supersede the dated timetable until Apply. Never retain lesson details.
export function publicationRooms(sql, next, now) {
  const bindings = new Map();
  const [storage] = sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_roster_data'");
  if (!storage) return bindings;
  const previous = currentInventory(sql);
  const prior = roomResolver(sql, previous.venues, previous.venues, previous);
  const proposed = aliases(next, next);
  const live = new Set(next.map((room) => room.id));
  const local = new Date(now + 8 * 3600000).toISOString();
  const today = local.slice(0, 10);
  const time = local.slice(11, 16);
  const checked = new Set();
  let starts;
  eachTimetableDay(
    sql,
    (day) => {
      if (day.schoolDay === false) return;
      for (const lesson of day.lessons || []) {
        if (lesson.suspended || !lesson.venue) continue;
        const label = unitKey(lesson.venue);
        if (checked.has(label)) continue;
        const slots = periods(lesson.periods);
        if (!slots.length) continue;
        if (day.date === today) {
          starts ??= preferences(sql).timing.periodStarts;
          if (slots.every((slot) => periodTime(slot, starts)[1] <= time)) continue;
        }
        checked.add(label);
        const before = prior(label);
        const after = proposed(label);
        const moved =
          after.length && (before.length !== after.length || before.some((id) => !after.includes(id)));
        if (before.length ? moved || before.some((id) => !live.has(id)) : after.length > 1)
          throw new Problem(
            'Review the timetable room “' +
              lesson.venue +
              '” on ' +
              day.date +
              '. Keep its physical room ID or update Roster before publishing.',
            409,
          );
        if (before.length && !after.length) bindings.set(label, before);
      }
    },
    today,
  );
  return bindings;
}
