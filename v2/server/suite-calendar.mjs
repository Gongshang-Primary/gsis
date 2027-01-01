import { slotFor } from '../public/calendar-schedule.js';
import { targets, controls, checkProtected, syncSummary } from './suite-calendar-targets.mjs';
import { defaultTags, snapshot, systemRules, validateCategories } from '../public/suite-calendar-policy.js';
import { editOccurrences, seriesDates } from '../public/calendar-series.js';
import { uuid } from './classes.mjs';

export function check(condition, message) {
  if (!condition) throw Error(message);
}
export function text(value, max = 160, optional = false) {
  check(
    typeof value === 'string' && (optional || value.trim()) && value.length <= max && !value.includes('\0'),
    'Enter valid text up to ' + max + ' characters.',
  );
  return value;
}
export function date(value) {
  check(
    typeof value === 'string' &&
      /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    'Choose a valid date.',
  );
  return value;
}
export function time(value) {
  check(typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'Choose a time in HH:MM.');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
export function list(rows, max) {
  check(Array.isArray(rows) && rows.length <= max, 'Expected up to ' + max + ' rows.');
  const values = new Map();
  for (const row of rows) {
    check(uuid(row?.id) && !values.has(row.id), 'Each row needs a unique identifier.');
    values.set(row.id, row);
  }
  return values;
}

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const suggestedTags = new Set(defaultTags.map(tag => tag.toLowerCase()));
const defaultIds = new Set(systemRules().map((rule) => rule.id));

function keysOnly(row, keys, label) {
  check(record(row) && Object.keys(row).every((key) => keys.includes(key)), 'Invalid ' + label + '.');
}

function validRange(year, start, end) {
  check(
    date(start) <= date(end) && start.startsWith(year) && end.startsWith(year),
    'Choose a date range within the selected year.',
  );
}

function validateLaneSchedule({ lanes, laneSchedule }) {
  if (laneSchedule === undefined) return;
  keysOnly(laneSchedule, lanes, 'category schedule');
  for (const days of Object.values(laneSchedule)) {
    if (days === null) continue;
    check(record(days) && Object.keys(days).length, 'Select at least one weekday for the category.');
    for (const [day, slot] of Object.entries(days)) {
      check(/^[0-6]$/.test(day), 'Invalid category weekday.');
      keysOnly(slot, ['from', 'to'], 'category times');
      check(
        (slot.from === '' && slot.to === '') || time(slot.from) < time(slot.to),
        'Category end time must follow its start.',
      );
    }
  }
}

function validateShifts(lanes, shifts = []) {
  check(Array.isArray(shifts) && shifts.length <= lanes.length, 'Invalid split shift settings.');
  const split = new Set();
  for (const row of shifts) {
    keysOnly(row, ['lane', 'first', 'second', 'schedule'], 'split shift');
    const { lane, first, second, schedule = {} } = row;
    check(lanes.includes(lane) && !split.has(lane), 'Select each split category once.');
    split.add(lane);
    check(
      text(first, 48).trim().toLowerCase() !== text(second, 48).trim().toLowerCase(),
      'Use distinct shift labels.',
    );
    check(record(schedule), 'Invalid shift schedule.');
    for (const [day, times] of Object.entries(schedule)) {
      check(/^[1-7]$/.test(day), 'Use a weekday from Monday to Sunday.');
      keysOnly(times, ['from', 'to', 'secondFrom', 'secondTo'], 'weekday schedule');
      for (const [from, to] of [
        [times.from, times.to],
        [times.secondFrom, times.secondTo],
      ]) {
        if ([from, to].every((value) => value === '' || value === undefined)) continue;
        check(time(from) < time(to), 'Shift end time must follow its start.');
      }
    }
  }
  return split;
}

function validateGlossary(glossary = [], prior = []) {
  list(glossary, 1000);
  const previous = new Map(prior.map((item) => [item.id, item]));
  const tags = new Map();
  for (const row of glossary) {
    keysOnly(row, ['id', 'tag', 'meaning', 'active'], 'glossary entry');
    const key = text(row.tag, 20).toLowerCase();
    check(key === key.trim() && !/[\[\]\r\n]/.test(key), 'Store the tag without brackets or line breaks.');
    check(!tags.has(key), 'Glossary tags must be unique.');
    check(!previous.has(row.id) || previous.get(row.id).tag === row.tag, 'Existing tags cannot be renamed.');
    text(row.meaning, 500);
    check(typeof row.active === 'boolean', 'Choose whether the tag is active.');
    tags.set(key, row.active);
  }
  return (value, original) => {
    const key = text(value, 20).toLowerCase();
    check(tags.has(key), 'Tag [' + value + '] is in use. Retag its events and formatting rules first.');
    check(tags.get(key) || key === original?.toLowerCase(), 'Choose an active glossary tag.');
  };
}

function validateFormatting(year, entry, prior, checkTag) {
  const { formatting, lanes, ramadan } = entry;
  if (ramadan !== undefined) {
    keysOnly(ramadan, ['start', 'end'], 'Ramadan dates');
    validRange(year, ramadan.start, ramadan.end);
  }
  if (formatting === undefined) return;
  check(Array.isArray(formatting) && formatting.length <= 500, 'Invalid formatting rules.');
  const previous = new Map((prior?.formatting || []).map((rule) => [rule.id, rule]));
  const ids = new Set();
  for (const row of formatting) {
    keysOnly(row, ['id', 'name', 'type', 'value', 'fill', 'text', 'border', 'active', 'notes'], 'formatting rule');
    const { id, type, value } = row;
    check(!ids.has(id), 'Each formatting rule needs a unique identifier.');
    ids.add(id);
    check((uuid(id) || defaultIds.has(id)) && typeof row.active === 'boolean', 'Invalid formatting rule.');
    if (row.name !== undefined) text(row.name, 100);
    text(row.notes, 500, true);
    const colours = [row.fill, row.text, row.border];
    check(
      colours.some(Boolean) &&
        colours.every((c) => c === '' || (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))),
      'Choose at least one colour in #RRGGBB format.',
    );
    const old = previous.get(id);
    switch (type) {
      case 'tag':
        // Suggested tags may be formatted before the year's glossary is
        // populated. Event assignment still requires an active glossary tag.
        if (!suggestedTags.has(text(value, 20).toLowerCase()))
          checkTag(value, old?.type === 'tag' ? old.value : undefined);
        break;
      case 'lane':
        check(lanes.includes(value), 'Select an existing category for this formatting rule.');
        break;
      case 'title':
        text(value, 200);
        break;
      case 'date': {
        const parts = text(value, 21).split('|');
        check(parts.length === 2, 'Enter a formatting date range.');
        validRange(year, parts[0], parts[1]);
        break;
      }
      case 'today':
      case 'ramadan':
      case 'weekend':
        check(value === '', 'This rule does not take a value.');
        break;
      default:
        throw Error('Choose a supported formatting rule.');
    }
  }
}

function validateSeries(year, events) {
  const groups = new Map();
  for (const event of events) {
    const { seriesId, recurrence, occurrenceDate } = event;
    if (seriesId === undefined && recurrence === undefined && occurrenceDate === undefined) continue;
    check(uuid(seriesId) && record(recurrence), 'Choose a valid calendar series.');
    const group = groups.get(seriesId) ?? { rule: recurrence, dates: [] };
    check(same(group.rule, recurrence), 'Use one repeat pattern for the entire series.');
    group.dates.push(occurrenceDate);
    groups.set(seriesId, group);
  }
  for (const { rule, dates } of groups.values()) {
    const available = new Set(seriesDates(year, rule));
    // Missing slots were deleted. A moved event still owns its original slot.
    for (const original of dates)
      check(available.delete(original), 'Each occurrence needs a distinct original date in its series.');
  }
}

function validateYear(year, entry, prior) {
  check(/^20\d\d$/.test(year), 'Choose a valid year.');
  const { events, terms, lanes } = entry;
  validateCategories(lanes);
  validateLaneSchedule(entry);
  const split = validateShifts(lanes, entry.shifts);
  const checkTag = validateGlossary(entry.glossary, prior?.glossary);
  validateFormatting(year, entry, prior, checkTag);
  if (entry.dayNotes !== undefined) {
    check(record(entry.dayNotes), 'Invalid daily notes.');
    for (const [day, note] of Object.entries(entry.dayNotes)) {
      check(date(day).startsWith(year), 'A planning note must belong to the selected year.');
      text(note, 2000);
    }
  }
  list(terms, 12);
  for (const term of terms) {
    check(term.weekZero === undefined || typeof term.weekZero === 'boolean', 'Invalid first week.');
    text(term.name, 40);
    check(
      date(term.start) <= date(term.end) && term.start.startsWith(year) && term.end.startsWith(year),
      'Term dates must be within the selected year.',
    );
    check(
      !terms.some((t) => t !== term && t.end >= term.start && t.start <= term.end),
      'Terms cannot overlap.',
    );
  }
  const existing = new Map((prior?.events || []).map((event) => [event.id, event]));
  list(events, 5000);
  validateSeries(year, events);
  for (const e of events) {
    check(e.hidden === undefined || typeof e.hidden === 'boolean', 'Invalid event visibility.');
    check(e.staffVenueOnly === undefined || typeof e.staffVenueOnly === 'boolean', 'Invalid venue visibility.');
    text(e.title, 200);
    if (e.tag !== undefined && e.tag !== '') checkTag(e.tag, existing.get(e.id)?.tag);
    if (e.shift !== undefined && e.shift !== '') {
      check(
        split.has(e.lane) && ['PM_I', 'PM_II', 'BOTH'].includes(e.shift),
        'Select a valid shift for a split category.',
      );
    }
    text(e.venue, 160, true);
    text(e.notes, 2000, true);
    if (e.description !== undefined) text(e.description, 2000, true);
    text(e.parentText, 500, true);
    if (e.parentDetails !== undefined) {
      text(e.parentDetails, 2000, true);
      check(
        e.audience === 'Staff and parents' || !e.parentDetails,
        'Parent details require the parent audience.',
      );
    }
    check(lanes.includes(e.lane), 'Select an existing category for ' + e.title + '.');
    check(
      date(e.start) <= date(e.end) && e.start.startsWith(year) && e.end.startsWith(year),
      'Event dates must be within the selected year.',
    );
    check(
      (e.from === '' && e.to === '') || time(e.from) < time(e.to),
      'Event end time must follow its start.',
    );
    // As in V1, preserve existing placements after a timetable change.
    // New occurrences and moves must start on an enabled weekday.
    const old = existing.get(e.id);
    if (old?.lane !== e.lane || old?.start !== e.start) {
      check(slotFor(entry, e.lane, e.start) !== false,
        e.lane + ' is unavailable on ' + e.start + '. Choose another date or review Year setup.');
    }
    check(['Staff', 'Staff and parents'].includes(e.audience), 'Select a valid audience.');
    if (e.audience === 'Staff and parents') check(e.parentText.trim(), 'Enter the parent event title.');
  }
}
export function validate(next, previous, user) {
  check(['admin', 'power'].includes(user.role), 'Calendar editor access required.');
  check(next.years && !Array.isArray(next.years) && typeof next.years === 'object', 'Invalid calendar.');
  const old = previous?.years || {};
  for (const year of Object.keys(old))
    check(Object.hasOwn(next.years, year), 'Existing years must be retained.');
  for (const [year, entry] of Object.entries(next.years)) {
    const prior = old[year];
    if (JSON.stringify(prior) === JSON.stringify(entry)) continue;
    validateYear(year, entry, prior);
    if (user.role !== 'admin') {
      check(
        prior &&
          ['terms', 'lanes', 'laneSchedule', 'shifts', 'glossary', 'formatting', 'ramadan', 'dayNotes'].every((k) =>
            same(entry[k], prior[k]),
          ),
        'Administrator access required for year settings.',
      );
    }
    if (JSON.stringify(prior?.published) !== JSON.stringify(entry.published)) {
      check(
        entry.published && JSON.stringify(entry.published) === JSON.stringify(snapshot(entry)),
        'Only the current year draft can be published.',
      );
    }
  }
}
export function view(data, user) {
  const calendars = targets(data);
  if (user.role === 'admin') return { ...data, calendars };
  if (user.role === 'parent-cal') {
    // Include unpublished drafts but keep internal notes, hidden events and requests private.
    const years = Object.fromEntries(Object.entries(data.years || {}).map(([y, entry]) => {
      const draft = snapshot(entry);
      delete draft.dayNotes;
      for (const event of draft.events) delete event.description;
      return [y, draft];
    }));
    return { years, calendars };
  }
  if (user.role === 'power')
    return { years: data.years || {}, requests: data.requests || [], calendars, lastSync: syncSummary(data) };
  return {
    ...(data.requests ? { requests: data.requests.filter((r) => r.by === user.email) } : {}),
    years: Object.fromEntries(
      Object.entries(data?.years || {})
        .filter(([, y]) => y.published && y.visible !== false)
        .map(([k, y]) => [k, snapshot(y.published)]),
    ),
  };
}

// Compare against the same limited view the editor received. Apply only parent
// fields to server-owned events, preserving all draft and publication metadata.
function parentDraft(next, previous, user) {
  const denied = 'Only parent visibility, title and details can be edited.';
  keysOnly(next, ['years', 'calendars'], 'parent calendar draft');
  const expected = view(previous, user);
  check(!Object.hasOwn(next, 'calendars') || same(next.calendars, expected.calendars), denied);
  check(record(next.years) && same(Object.keys(next.years), Object.keys(expected.years)), denied);
  const result = structuredClone(previous);
  for (const [year, visible] of Object.entries(expected.years)) {
    const entry = next.years[year];
    if (same(entry, visible)) continue;
    const { events, ...settings } = entry;
    const { events: original, ...savedSettings } = visible;
    check(same(settings, savedSettings) && Array.isArray(events) && events.length === original.length, denied);
    const draft = result.years[year];
    const byId = new Map(draft.events.filter((event) => !event.hidden).map((event) => [event.id, event]));
    for (const [i, event] of events.entries()) {
      if (same(event, original[i])) continue;
      const { audience, parentText, parentDetails = '', ...main } = event;
      const { audience: oldAudience, parentText: oldTitle, parentDetails: oldDetails, ...saved } = original[i];
      check(same(main, saved), denied);
      check(audience !== 'Staff' || (!parentText && !parentDetails), 'Clear parent text for staff only events.');
      Object.assign(byId.get(main.id), { audience, parentText, parentDetails });
    }
    validateYear(year, draft, previous.years[year]);
  }
  checkProtected(result, previous);
  return result;
}

// Draft attribution comes from authenticated saves, never from submitted event fields.
function attributedYears(years, previous, email) {
  return Object.fromEntries(Object.entries(years).map(([year, entry]) => {
    if (same(entry, previous.years?.[year])) return [year, entry];
    const prior = new Map((previous.years?.[year]?.events || []).map(e => [e.id, e]));
    const events = entry.events.map(({createdBy, lastEditedBy, ...fields}) => {
      const old = prior.get(fields.id);
      if (!old) return email ? { ...fields, createdBy: email, lastEditedBy: email } : fields;
      const { createdBy: author, lastEditedBy: editor, ...before } = old;
      if (Object.keys(fields).length === Object.keys(before).length &&
          Object.keys(fields).every(key => same(fields[key], before[key]))) return old;
      return { ...fields, ...(author && { createdBy: author }), ...(email && { lastEditedBy: email }) };
    });
    return [year, { ...entry, events }];
  }));
}

// Only event form fields enter the draft. The editor can replace the suggested category, tag or shift.
function proposedEvents(year, request, choice = {}) {
  const { start, end, from, to, title, venue, notes = '', audience = 'Staff', parentText = '',
    parentDetails = '', description, hidden, recurrence } = request;
  const { lane = request.lane, tag = request.tag, shift = request.shift } = choice;
  return editOccurrences([], year, null, {
    start, end, from, to, title, venue, notes, lane, audience, parentText, parentDetails,
    ...(description !== undefined && { description }), ...(hidden !== undefined && { hidden }),
    ...(tag !== undefined && { tag }), ...(shift !== undefined && { shift }),
  }, recurrence);
}

// Requests change one server-owned record. Never accept a user's published view as a draft.
export function apply(next, previous = {}, user) {
  if (user.role === 'parent-cal') {
    const result = parentDraft(next, previous, user);
    result.years = attributedYears(result.years, previous, user.email);
    return result;
  }
  if (Object.hasOwn(next, 'publishYear')) {
    keysOnly(next, ['publishYear', 'visible'], 'publication request');
    const { publishYear: year, visible } = next;
    check(['admin', 'power'].includes(user.role), 'Calendar editor access required.');
    check(typeof year === 'string' && /^20\d\d$/.test(year) && previous.years?.[year], 'Select a saved year.');
    check(typeof visible === 'boolean', 'Choose whether staff can view the year.');
    const result = structuredClone(previous);
    const entry = result.years[year];
    // Hide only the staff view. The last snapshot remains available for separate Google sync.
    if (visible) {
      validateYear(year, entry, previous.years[year]);
      entry.published = snapshot(entry);
    } else check(entry.published, 'The year is not published.');
    entry.visible = visible;
    checkProtected(result, previous);
    return result;
  }
  if (next.calendarControl) return controls(next.calendarControl, previous, user);
  const cmd = next.eventRequest;
  if (!cmd) {
    validate(next, previous, user);
    for (const [year, entry] of Object.entries(next.years)) {
      const prior = previous.years?.[year];
      check(
        same(entry.published, prior?.published) && entry.visible === prior?.visible,
        'Use Publish year to change staff visibility.',
      );
    }
    check(
      JSON.stringify(previous.requests || []) === JSON.stringify(next.requests || []),
      'Use the submissions queue to change a request.',
    );
    const result = { ...previous, years: attributedYears(next.years, previous, user.email) };
    checkProtected(next, previous, user);
    return result;
  }
  const result = structuredClone(previous);
  const queue = (result.requests ??= []);
  const editor = ['admin', 'power'].includes(user.role);
  if (cmd.action === 'submit') {
    const { start, end, from, to, title, venue, notes = '' } = cmd;
    check(queue.length < 2500, 'The submissions queue is full.');
    check(
      date(start) <= date(end) && start.slice(0, 4) === end.slice(0, 4),
      'Choose dates within one calendar year.',
    );
    check((from === '' && to === '') || time(from) < time(to), 'End time must follow start time.');
    text(title, 200);
    text(venue, 160, true);
    text(notes, 500, true);
    const year = start.slice(0, 4);
    const source = previous.years?.[year];
    const published = source?.visible !== false && source?.published;
    const request = {
      id: crypto.randomUUID(), by: user.email, status: 'Pending', start, end, from, to, title, venue, notes,
    };
    for (const key of ['lane', 'audience', 'parentText', 'parentDetails', 'description', 'hidden'])
      if (cmd[key] !== undefined) request[key] = cmd[key];
    // Older clients may omit the choice. For staff, a missing year and a
    // withheld year must have the same default and the same response.
    if (cmd.hidden === undefined) request.hidden = !(editor ? source?.published : published);
    if (published) {
      for (const key of ['tag', 'shift']) if (cmd[key] !== undefined) request[key] = cmd[key];
    }
    if (cmd.recurrence != null) {
      check(record(cmd.recurrence), 'Choose a valid calendar series.');
      request.recurrence = cmd.recurrence;
    }
    if (request.parentText !== undefined) text(request.parentText, 500, true);
    if (request.lane !== undefined) text(request.lane, 48);
    if (request.parentDetails !== undefined) {
      text(request.parentDetails, 2000, true);
      check(!request.parentDetails || request.audience === 'Staff and parents', 'Parent details require the parent audience.');
    }
    // Never probe draft-only categories, glossary or schedules on behalf of staff.
    const lane = request.lane ?? published?.lanes?.[0] ?? 'Day';
    validateYear(year, {
      terms: [], lanes: published?.lanes ?? [lane], glossary: published?.glossary, shifts: published?.shifts,
      laneSchedule: published ? published.laneSchedule : { [lane]: null },
      events: proposedEvents(year, request, { lane }),
    });
    queue.push(request);
    return result;
  }
  const request = queue.find((r) => r.id === cmd.id);
  check(request?.status === 'Pending', 'Only pending submissions can be changed.');
  if (cmd.action === 'withdraw') {
    check(request.by === user.email, 'Only the submitter can withdraw this request.');
    request.status = 'Withdrawn';
    return result;
  }
  check(editor, 'Calendar editor access required.');
  if (cmd.action === 'decline') {
    request.status = 'Declined';
    return result;
  }
  check(cmd.action === 'accept', 'Invalid submission action.');
  const year = request.start.slice(0, 4);
  const entry = result.years?.[year];
  check(entry, 'Create calendar year ' + year + ' before accepting this event.');
  // Keep older requests intact. The review dialog shows this same default
  // for requests that predate the visibility field.
  const reviewed = request.hidden === undefined ? { ...request, hidden: !entry.published } : request;
  const additions = proposedEvents(year, reviewed, cmd);
  for (const event of additions) {
    event.createdBy = request.by;
    if (user.email) event.lastEditedBy = user.email;
    entry.events.push(event);
  }
  validateYear(year, entry, previous.years[year]);
  request.status = 'Added to draft';
  return result;
}
