import { schoolInterval } from '../public/roster-period-time.js';
import { preferences } from './wa-settings.mjs';

const clock = /^([01]\d|2[0-3]):[0-5]\d$/;

export function publicationTimes(sql) {
  const starts = preferences(sql).timing.periodStarts;
  return Array.from({ length: 17 }, (_, period) => schoolInterval(starts, period));
}

// Only the recorded school intervals belong in the personal view. Never
// return a log or its other fields as part of a teacher's timetable.
export function readTimes(raw) {
  if (!raw) return;
  const times = JSON.parse(raw);
  if (!Array.isArray(times) || times.length !== 17) return;
  return times.map(value => {
    if (typeof value !== 'string') return '';
    const [start,end,extra] = value.split(' to ');
    return extra === undefined && clock.test(start) && (clock.test(end) || end === '24:00') && end > start
      ? value : '';
  });
}
