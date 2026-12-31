import { slotFor } from './calendar-schedule.js';
import { shiftTimes } from './calendar-days.js';
import { daysBetween, plusDays } from './suite-calendar-ui.js';

// Keep the day that was grabbed under the pointer, even for a multi-day event.
export function dropLocation(event, origin, destination, copy) {
  const { date, lane, shift } = destination;
  const sameColumn = lane === event.lane && shift === origin.shift;
  return {
    action: copy ? 'Copy' : 'Move',
    date: plusDays(event.start, daysBetween(origin.date, date)),
    lane: lane || event.lane,
    shift: !lane || sameColumn ? event.shift || '' : shift || '',
  };
}

// Return a replacement without changing the calendar. Only the caller stages it.
export function relocatedEvent(current, source, { action, date, lane, shift = '' }) {
  const year = source.start.slice(0, 4);
  const duration = daysBetween(source.start, source.end);
  if (
    !date ||
    !date.startsWith(year + '-') ||
    !Number.isFinite(Date.parse(date)) ||
    plusDays(date, 0) !== date ||
    !plusDays(date, duration).startsWith(year + '-')
  )
    throw Error('Keep the whole event within ' + year + '.');
  if (!current.lanes.includes(lane)) throw Error('Choose an existing category.');
  const copy = action === 'Copy';
  if (!copy && date === source.start && lane === source.lane && shift === (source.shift || '')) return null;
  if (slotFor(current, lane, date) === false) throw Error('Choose a permitted weekday for ' + lane + '.');
  const next = { ...source, start: date, end: plusDays(date, duration), lane, shift };
  function defaults(name, day, period) {
    const times = shiftTimes(current, name, day, period);
    return times.from ? times : slotFor(current, name, day) || times;
  }
  const oldTimes = defaults(source.lane, source.start, source.shift);
  const times = defaults(lane, date, shift);
  if (times.from && source.from === oldTimes.from && source.to === oldTimes.to) Object.assign(next, times);
  if (copy) {
    if (current.events.length >= 5000) throw Error('This year already has 5,000 events.');
    if (source.tag && !current.glossary?.some((t) => t.active && t.tag.toLowerCase() === source.tag.toLowerCase()))
      throw Error('Choose an active tag before copying this event.');
    next.id = crypto.randomUUID();
    delete next.seriesId;
    delete next.occurrenceDate;
    delete next.recurrence;
  }
  return next;
}
