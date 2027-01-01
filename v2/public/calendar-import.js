import { button, el, modal } from './ui.js';
import { slotFor } from './calendar-schedule.js';
import { checkEventFields } from './calendar-series.js';
import { shiftLabel } from './calendar-days.js';

// v0.9 prepended this private block to generated week and vacation events.
// Keep it in the stored note, including for years imported before this change.
const structureHeader = /^\[\[GSPS_YEAR_STRUCTURE:(?:TERM_WEEK|VACATION):[^\]\r\n]+\]\](?:\r?\nGenerated automatically from Year Setup\. Rerun the term\/vacation generator to update this event\.)?(?=\r?\n|$)/;
export function eventNotes({ notes = '' }) {
  return notes.startsWith('[[GSPS_YEAR_STRUCTURE:') ? notes.replace(structureHeader, '').trim() : notes;
}
export function editedNotes(row, text) {
  const header = row?.notes?.match(structureHeader)?.[0];
  if (!header) return text;
  if (text === eventNotes(row)) return row.notes;
  const result = text ? header + '\n' + text : header;
  if (result.length > 2000) throw Error('Shorten the event notes to fit the imported event.');
  return result;
}

function importDate(year, value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value) || !value.startsWith(year) ||
      !Number.isFinite(Date.parse(value)) || !new Date(value).toISOString().startsWith(value))
    throw Error('Choose dates within ' + year + '.');
  return value;
}
export function importRange(year, { start, end = start }) {
  if (importDate(year, end) < importDate(year, start)) throw Error('Check start and end dates.');
  return { start, end };
}

function checkPlacement(current, event, original) {
  if (!current.lanes.includes(event.lane)) throw Error('Unknown category.');
  if (original?.lane === event.lane && original.start === event.start) return;
  if (slotFor(current,event.lane,event.start) === false)
    throw Error(event.lane + ' is unavailable on ' + event.start + '. Choose another date or review Year setup.');
}

// Validate before opening the preview so a bad row stays editable in the repair table.
export function workbookEvent(current, values, original) {
  checkPlacement(current, values, original);
  checkEventFields(values);
  if (!['Staff','Staff and parents'].includes(values.audience)) throw Error('Select a valid audience.');
  for (const [key,limit] of Object.entries({title:200,venue:160,parentText:500,parentDetails:2000,notes:2000})) {
    if (values[key].length > limit || values[key].includes('\0'))
      throw Error('Check ' + key + '. Use up to ' + limit + ' characters.');
  }
  if (values.tag) {
    const key = values.tag.toLowerCase();
    const tag = current.glossary?.find(g=>g.tag.toLowerCase() === key);
    if (!tag || (!tag.active && original?.tag?.toLowerCase() !== key))
      throw Error('Choose an active glossary tag.');
  }
  const data = {...values,notes:editedNotes(original, values.notes)};
  if (values.shift) {
    data.shift = ['PM_I', 'PM_II', 'BOTH'].find(
      shift => shiftLabel(current, { lane: values.lane, shift }) === values.shift,
    );
    if (!data.shift) throw Error('Unknown shift. Use the configured shift label.');
  }
  if (data.audience === 'Staff') data.parentDetails = '';
  return data;
}

// Accept only the fields of a planning year. Never import a publication,
// Google IDs, staff identities, access settings or synchronisation state.
export function importDraft(year, current, json, parents = false) {
  if (current.published || current.events.length || current.terms.length || current.glossary?.length ||
      current.shifts?.length || current.ramadan || Object.keys(current.dayNotes || {}).length)
    throw Error('Import requires an empty, unpublished planning year.');
  let source;
  try { source = JSON.parse(json); } catch { throw Error('Paste valid calendar JSON.'); }
  if (source?.year !== year || !Array.isArray(source.events) || !source.events.length || source.events.length > 5000)
    throw Error('Choose a batch of 1 to 5000 events for ' + year + '.');
  function text(value, limit, required = true) {
    if (typeof value !== 'string' || (required && !value.trim()) || value.length > limit || value.includes('\0'))
      throw Error('Expected text up to ' + limit + ' characters.');
    return value.trim();
  }
  const range = row => importRange(year, row);
  const terms = (source.terms ?? []).map(t => ({
    id: crypto.randomUUID(), name: text(t.name, 40), ...range(t), ...(t.weekZero === true && { weekZero: true }),
  })).sort((a, b) => a.start.localeCompare(b.start));
  if (terms.length > 12 || terms.some((t, i) => i && t.start <= terms[i - 1].end))
    throw Error('Use up to 12 non-overlapping terms.');
  const tags = new Set();
  const glossary = (source.glossary ?? []).map(row => {
    const tag = text(row.tag, 20);
    if (tags.has(tag.toLowerCase()) || /[\[\]\r\n]/.test(tag) || tags.size >= 1000)
      throw Error('Check the glossary for invalid or duplicate tags.');
    tags.add(tag.toLowerCase());
    return { id: crypto.randomUUID(), tag, meaning: text(row.meaning, 500), active: true };
  });
  const dayNotes = Object.fromEntries(Object.entries(source.dayNotes ?? {}).map(([d, note]) => [importDate(year, d), text(note, 2000)]));
  const ids = new Set();
  const events = source.events.map((row, i) => {
    try {
      const { lane, from = '', to = '', shift, tag, hidden = false, parent = false } = row;
      const id = text(row.sourceId, 150);
      if (ids.has(id)) throw Error('Duplicate source identifier.');
      ids.add(id);
      if (typeof hidden !== 'boolean' || typeof parent !== 'boolean') throw Error('Check visibility.');
      const dates = range(row);
      checkPlacement(current, {lane, start:dates.start});
      if (tag && !tags.has(text(tag, 20).toLowerCase())) throw Error('Unknown glossary tag.');
      if (shift && (lane !== 'After School' || !['PM_I', 'PM_II', 'BOTH'].includes(shift)))
        throw Error('Check the after school shift.');
      if ((from !== '' || to !== '') && (![from, to].every(t => typeof t === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) || from >= to)) throw Error('Check start and end times.');
      const include = parents && parent && !hidden;
      return {
        id: crypto.randomUUID(), ...dates, lane, from, to, title: text(row.title, 200),
        ...(tag && { tag: tag.trim() }), ...(shift && { shift }), ...(hidden && { hidden }),
        venue: text(row.venue ?? '', 160, false), staffVenueOnly: true,
        notes: text(row.notes ?? '', 2000, false),
        audience: include ? 'Staff and parents' : 'Staff',
        parentText: include ? text(row.parentText, 500) : '',
        parentDetails: include ? text(row.parentDetails ?? '', 2000, false) : '',
      };
    } catch (error) { throw Error('Event ' + (i + 1) + ' · ' + error.message); }
  });
  return {
    ...current, events, terms, glossary, dayNotes,
    ...(source.ramadan && { ramadan: range(source.ramadan) }),
    ...(events.some(e => e.shift) && { shifts: [{ lane: 'After School', first: 'PM(i)', second: 'PM(ii)' }] }),
  };
}

export function importYear(year, current, save) {
  const dialog = modal('Import planning year · ' + year, true);
  const label = el('label', 'Calendar JSON');
  const data = el('textarea');
  data.rows = 7;
  data.required = true;
  data.spellcheck = false;
  data.placeholder = JSON.stringify({ year, events: [
    { sourceId: '1', start: year + '-01-04', title: 'Orientation', lane: 'Day' },
  ] });
  label.append(data);
  dialog.add(el('p', 'Use an empty year. Review the local draft before selecting Save. Import never publishes or syncs.'), label);
  const parents = dialog.field('Include approved parent titles and details', '', 'checkbox');
  const report = el('p');
  report.setAttribute('role', 'status');
  let preview;
  const review = button('Preview', () => {
    dialog.error.textContent = '';
    try {
      preview = importDraft(year, current, data.value, parents.checked);
      const { events, terms, glossary, dayNotes } = preview;
      report.textContent = [events.length + ' events', terms.length + ' terms', glossary.length + ' tags',
        Object.keys(dayNotes).length + ' daily notes', events.filter(e => e.hidden).length + ' hidden',
        events.filter(e => e.audience === 'Staff and parents').length + ' parent events'].join(' · ');
    } catch (e) { dialog.error.textContent = e.message; }
  });
  data.oninput = parents.onchange = () => { preview = null; report.textContent = ''; };
  dialog.add(review, report);
  dialog.submit('Apply to draft', async () => {
    if (!preview) throw Error('Preview this batch before applying.');
    await save(y => {
      if (JSON.stringify(y) !== JSON.stringify(current)) throw Error('Year changed. Reopen import.');
      Object.assign(y, preview);
    });
  });
  dialog.show();
}
