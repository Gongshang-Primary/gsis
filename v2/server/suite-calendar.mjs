import { targets, controls, checkProtected } from './suite-calendar-targets.mjs';
import { snapshot } from '../public/suite-calendar-policy.js';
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

function validateYear(year, entry) {
  check(/^20\d\d$/.test(year), 'Choose a valid year.');
  const { events, terms, lanes } = entry;
  check(Array.isArray(lanes) && lanes.length && lanes.length <= 50, 'Enter 1 to 50 categories.');
  check(
    new Set(lanes.map((l) => text(l, 48).trim().toLowerCase())).size === lanes.length,
    'Use distinct categories.',
  );
  list(terms, 12);
  for (const term of terms) {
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
  list(events, 5000);
  for (const e of events) {
    text(e.title, 200);
    text(e.venue, 160, true);
    text(e.notes, 2000, true);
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
    validateYear(year, entry);
    if (user.role !== 'admin') {
      check(
        prior && ['terms', 'lanes'].every((k) => JSON.stringify(entry[k]) === JSON.stringify(prior[k])),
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
  if (user.role === 'power') return { years: data.years || {}, requests: data.requests || [], calendars };
  return {
    calendars,
    ...(data.requests ? { requests: data.requests.filter((r) => r.by === user.email) } : {}),
    years: Object.fromEntries(
      Object.entries(data?.years || {})
        .filter(([, y]) => y.published)
        .map(([k, y]) => [k, snapshot(y.published)]),
    ),
  };
}

// Requests change one server-owned record. Never accept a user's published view as a draft.
export function apply(next, previous = {}, user) {
  if (next.calendarControl) return controls(next.calendarControl, previous, user);
  const cmd = next.eventRequest;
  if (!cmd) {
    validate(next, previous, user);
    check(
      JSON.stringify(previous.requests || []) === JSON.stringify(next.requests || []),
      'Use the submissions queue to change a request.',
    );
    const result = { ...previous, years: next.years };
    checkProtected(next, previous);
    return result;
  }
  const result = structuredClone(previous);
  const queue = (result.requests ??= []);
  const editor = ['admin', 'power'].includes(user.role);
  if (cmd.action === 'submit') {
    const { start, end, from, to, title, venue, notes } = cmd;
    check(queue.length < 2500, 'The submissions queue is full.');
    check(
      date(start) <= date(end) && start.slice(0, 4) === end.slice(0, 4),
      'Choose dates within one calendar year.',
    );
    check((from === '' && to === '') || time(from) < time(to), 'End time must follow start time.');
    text(title, 200);
    text(venue, 160, true);
    text(notes, 500, true);
    queue.push({
      id: crypto.randomUUID(),
      by: user.email,
      status: 'Pending',
      start,
      end,
      from,
      to,
      title,
      venue,
      notes,
    });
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
  const { start, end, from, to, title, venue, notes } = request;
  const year = start.slice(0, 4),
    entry = result.years?.[year];
  check(entry, 'Create calendar year ' + year + ' before accepting this event.');
  entry.events.push({
    id: crypto.randomUUID(),
    start,
    end,
    from,
    to,
    title,
    venue,
    notes,
    lane: cmd.lane,
    audience: 'Staff',
    parentText: '',
  });
  validateYear(year, entry);
  request.status = 'Added to draft';
  return result;
}
