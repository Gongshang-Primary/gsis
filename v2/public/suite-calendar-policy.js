export function validTermDates(year, term) {
  const valid = date => typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) &&
    date.startsWith(year) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
  return valid(term.start) && valid(term.end) && term.start <= term.end;
}

export function termIssue(year, terms, term) {
  if (typeof term.name !== 'string' || !term.name.trim() || term.name.length > 40 || term.name.includes('\0'))
    return 'Enter a term name of 1 to 40 characters.';
  if (!validTermDates(year,term))
    return 'Choose both dates within '+year+'. The last day must be on or after the first day.';
  if (terms.length > 12) return 'Use up to 12 school terms.';
  if (terms.some(other=>other!==term && validTermDates(year,other) &&
      other.end >= term.start && other.start <= term.end)) return 'Terms cannot overlap.';
  return '';
}

// Use the same limits before staging a settings change and on Save.
export function validateCategories(lanes) {
  if (!Array.isArray(lanes) || !lanes.length || lanes.length>50)
    throw Error('Enter 1 to 50 categories.');
  if (lanes.some(name=>typeof name!=='string' || !name.trim() || name.length>48 || name.includes('\0')))
    throw Error('Enter a category name of 1 to 48 characters on each line.');
  if (new Set(lanes.map(name=>name.trim().toLowerCase())).size!==lanes.length)
    throw Error('Use distinct categories.');
}

// Stable IDs keep existing saved calendars readable. Every default can be
// changed, reordered, disabled or removed in the same way as a new rule.
export function systemRules() {
  const rule = (id, name, type, value = '', fill = '', text = '', border = '') =>
    ({ id, name, type, value, fill, text, border, active: true, notes: '' });
  return [
    rule('SYS_TODAY', 'Today', 'today', '', '', '', '#F28C28'),
    rule('SYS_PSLE', 'PSLE', 'tag', 'PSLE', '#D9EAD3', '#245B35'),
    rule('SYS_HOLIDAY', 'Holiday (both School and Public)', 'tag', 'hol', '#FCCCFF'),
    rule('SYS_CELEBRATIONS', 'Celebrations', 'tag', 'celeb', '#96EF4D'),
    rule('SYS_HBL', 'Home-Based Learning', 'tag', 'HBL', '#CCE6FF'),
    rule('SYS_PVT', 'Protect Time', 'tag', 'pvt', '#C5D2DD'),
    rule('SYS_WEEKEND', 'Weekend', 'weekend', '', '#DEDEDE'),
    rule('SYS_RAMADAN', 'Ramadan', 'ramadan', '', '#E9DDF5', '#5B347D'),
  ];
}

const defaults = new Map(systemRules().map(rule => [rule.id, rule]));
export const defaultTags = systemRules().filter(rule => rule.type === 'tag').map(rule => rule.value);
export const ruleName = rule => rule.name || defaults.get(rule.id)?.name || rule.notes || 'Custom rule';
const legacy = ['SYS_TODAY', 'SYS_RAMADAN', 'SYS_PSLE', 'SYS_WEEKEND'];
export function rulesFor(year) {
  const saved = year.formatting;
  if (saved === undefined) return systemRules();
  // Only the original unnamed draft quartet is eligible. Published rows
  // omit notes. An explicit empty array, edited order or named set wins.
  if (saved.length === legacy.length && legacy.every((id,index) => {
    const row = saved[index];
    return !Object.hasOwn(row,'name') && Object.entries(defaults.get(id))
      .every(([field,value])=>field==='name' || row[field]===value);
  })) return systemRules();
  // Mark older draft defaults on the next formatting save, so removing
  // the last custom rule cannot accidentally recreate the legacy quartet.
  return saved.map(row => row.notes !== undefined && !row.name && defaults.has(row.id)
    ? {...row,name:ruleName(row)} : row);
}

// School staff see published day notes. Rule and event notes stay in the draft.
// Google Calendar feeds have their own field allowlist.
export function snapshot(entry) {
  const { terms, lanes, events, shifts, glossary, formatting, ramadan, dayNotes } = entry;
  return {
    terms,
    lanes,
    ...(entry.laneSchedule && { laneSchedule: structuredClone(entry.laneSchedule) }),
    ...(dayNotes && { dayNotes: { ...dayNotes } }),
    ...(shifts && { shifts: structuredClone(shifts) }),
    ...(ramadan && { ramadan: { start: ramadan.start, end: ramadan.end } }),
    ...(glossary && {
      glossary: glossary
        .filter((row) => row.active)
        .map(({ id, tag, meaning, active }) => ({ id, tag, meaning, active })),
    }),
    ...(formatting && {
      formatting: rulesFor(entry)
        .filter((row) => row.active)
        .map(({ id, type, value, fill, text, border, active }) => ({
          id,
          type,
          value,
          fill,
          text,
          border,
          active,
        })),
    }),
    events: events.filter(e => !e.hidden).map(
      ({
        id,
        title,
        description,
        start,
        end,
        from,
        to,
        lane,
        venue,
        staffVenueOnly,
        parentText,
        parentDetails,
        audience,
        tag,
        shift,
      }) => ({
        id,
        title,
        // Absence preserves existing Google text. An empty string clears it.
        ...(description !== undefined && { description }),
        start,
        end,
        from,
        to,
        lane,
        ...(shift && { shift }),
        ...(tag && { tag }),
        venue,
        ...(staffVenueOnly && { staffVenueOnly: true }),
        parentText: audience === 'Staff' ? '' : parentText,
        ...(audience === 'Staff and parents' && parentDetails ? { parentDetails } : {}),
        audience,
      }),
    ),
  };
}
