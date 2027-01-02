// One year of civil dates. Keep wall times out of date arithmetic so the
// editor, Worker and exported occurrences agree in every browser time zone.
const day = 86400000;
const iso = (n) => new Date(n * day).toISOString().slice(0, 10);
function number(value, year) {
  const n = typeof value === 'string' ? Date.parse(value) / day : NaN;
  if (
    !Number.isInteger(n) || !/^20\d\d-\d\d-\d\d$/.test(value) ||
    value.slice(0, 4) !== year || iso(n) !== value
  ) throw Error('Choose a valid date within ' + year + '.');
  return n;
}
function positive(n) {
  return Number.isInteger(n) && n > 0 && n <= 366;
}

export function seriesDates(year, rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw Error('Choose a repeat pattern.');
  const { start, frequency, interval, weekdays, count, until } = rule;
  const custom = frequency === 'custom';
  const counted = Object.hasOwn(rule, 'count');
  const keys = ['start', 'frequency', 'interval', counted ? 'count' : 'until'];
  if (custom) keys.push('weekdays');
  if (!Object.keys(rule).every((key) => keys.includes(key)) || !['daily', 'weekly', 'custom'].includes(frequency))
    throw Error('Choose a single repeat pattern and ending.');
  if (!positive(interval) || (counted && !positive(count)))
    throw Error('Use a whole number from 1 to 366 for the interval and count.');
  if (custom && (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 ||
    new Set(weekdays).size !== weekdays.length || !weekdays.every((n) => positive(n) && n <= 7)))
    throw Error('Choose at least one weekday.');
  const first = number(start, year);
  const last = number(counted ? year + '-12-31' : until, year);
  if (last < first) throw Error('End the series on or after the start date.');
  const monday = first - ((new Date(start).getUTCDay() + 6) % 7);
  const step = custom ? 1 : interval * (frequency === 'weekly' ? 7 : 1);
  const dates = [];
  for (let n = first; n <= last; n += step) {
    if (custom && (Math.floor((n - monday) / 7) % interval || !weekdays.includes((n - monday) % 7 + 1)))
      continue;
    dates.push(iso(n));
    if (counted && dates.length === count) return dates;
  }
  if (counted) throw Error('Reduce the count so the series fits within ' + year + '.');
  if (!dates.length) throw Error('No selected weekday falls within these dates.');
  return dates;
}

// A missing original date is a deleted occurrence. A different start date is
// a moved occurrence. Neither should be undone by editing a series title.
function seriesSlots(events, year, row, rule) {
  const dates = seriesDates(year, rule);
  if (!row?.seriesId) return dates.map((date, i) => ({ date, prior: i === 0 ? row : null }));
  const members = new Map(events.filter((e) => e.seriesId === row.seriesId).map((e) => [e.occurrenceDate, e]));
  const old = row.recurrence;
  const priorDates = seriesDates(year, old);
  const previous = new Set(priorDates);
  const move = old.start !== rule.start && old.frequency === rule.frequency && old.interval === rule.interval &&
    JSON.stringify(old.weekdays) === JSON.stringify(rule.weekdays);
  const slots = [];
  for (const [i, date] of dates.entries()) {
    const original = move ? priorDates[i] : date;
    const prior = members.get(original);
    if (prior || !previous.has(original)) slots.push({ date, prior });
  }
  if (!slots.length) throw Error('All matching occurrences were deleted. Choose another pattern.');
  return slots;
}

function duration(event, year) {
  const days = number(event.end, year) - number(event.start, year);
  if (days < 0) throw Error('The event cannot end before it starts.');
  return days;
}

// Preview and save must apply the same moves and individual durations.
export function projectSeries(events, year, row, rule, values) {
  const span = duration(values, year);
  const resize = !row || span !== duration(row, year);
  return seriesSlots(events, year, row, rule).map(({ date, prior }) => {
    const existing = prior?.seriesId ? prior : null;
    const offset = existing ? number(existing.start, year) - number(existing.occurrenceDate, year) : 0;
    const start = number(date, year) + offset;
    const end = start + (!existing || resize ? span : duration(existing, year));
    const slot = { date, prior, start: iso(start), end: iso(end) };
    duration(slot, year);
    return slot;
  });
}

export function checkEventFields(values) {
  if (!values.title.trim()) throw Error('Enter an event title.');
  if ((values.from || values.to) && (![values.from, values.to].every(t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ||
      values.from >= values.to))
    throw Error('Choose both times, with the end after the start.');
  if (values.audience === 'Staff and parents' && !values.parentText.trim())
    throw Error('Enter the parent event title.');
}

// Expand only in the draft. Publication still uses the ordinary event field
// allowlist. An edit to one occurrence keeps its series and original date.
export function editOccurrences(events, year, row, values, rule = null) {
  checkEventFields(values);
  if (row && !events.some((e) => e.id === row.id)) throw Error('Reopen this event before editing.');
  if (!rule) {
    duration(values, year);
    if (!row && events.length >= 5000) throw Error('A year can contain up to 5000 events.');
    const event = { ...row, ...values, id: row?.id || crypto.randomUUID() };
    if (event.audience === 'Staff') event.parentDetails = '';
    return row ? events.map((e) => e.id === row.id ? event : e) : [...events, event];
  }
  if (rule.start !== values.start) throw Error('Check the start date of the series.');
  const slots = projectSeries(events, year, row, rule, values);
  const seriesId = row?.seriesId || crypto.randomUUID();
  const changes = {};
  for (const [key, value] of Object.entries(values))
    if (key !== 'start' && key !== 'end' && value !== (row?.[key] ?? '')) changes[key] = value;
  if (changes.audience) {
    changes.parentText = values.parentText;
    changes.parentDetails = values.parentDetails;
  }
  const replacements = slots.map(({ date, prior, start, end }) => {
    const existing = prior?.seriesId ? prior : null;
    const event = {
      ...(existing ? { ...existing, ...changes } : values),
      // New slots inherit the import restriction even though the editor omits it.
      ...(!existing && row?.staffVenueOnly && { staffVenueOnly: true }),
      id: prior?.id || crypto.randomUUID(),
      start, end,
      seriesId, recurrence: rule, occurrenceDate: date,
    };
    if (event.audience === 'Staff') event.parentDetails = '';
    // A single occurrence can have its own end time or parent fields.
    // Check the merged values before any replacement enters the draft.
    try { checkEventFields(event); }
    catch (error) { throw Error('Check the occurrence on '+event.start+'. '+error.message); }
    return event;
  });
  // Preserve row order so a no-op save does not mark a published year as changed.
  const byId = new Map(replacements.map((e) => [e.id, e]));
  const updated = [];
  for (const event of events) {
    if (byId.has(event.id)) {
      updated.push(byId.get(event.id));
      byId.delete(event.id);
    } else if (event.seriesId !== seriesId) updated.push(event);
  }
  if (updated.length + byId.size > 5000) throw Error('A year can contain up to 5000 events.');
  return updated.concat([...byId.values()]);
}
