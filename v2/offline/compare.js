import { installTableScroll } from '../public/table.js';
import { validMembership } from '../public/roster-membership.js';
import { readWorkbook } from '../public/excel.js';
import { periods, requireThat } from '../public/suite-roster-policy.js';
import { el, modal, button } from '../public/ui.js';

const headers = ['Periods', 'Class / TG', 'Subject', 'Venue', 'TTb Names', 'Suspended', 'Teaching group only'];

// Match local names, never database IDs. Day references are resolved inside each file only.
function lessons(day) {
  requireThat(
    Array.isArray(day?.lessons) &&
      day.lessons.length <= 5000 &&
      Array.isArray(day.staff) &&
      day.staff.length <= 512,
    'Invalid timetable.',
  );
  const names = new Map(day.staff.map((p) => [p.id, p.name]));
  return day.lessons.map((l) => ({
    ...l,
    teachers: l.teachers.map((id) => names.get(id)),
  }));
}

function slots(rows) {
  const map = new Map();
  for (const r of rows) {
    requireThat(
      Array.isArray(r.teachers) &&
        r.teachers.length &&
        r.teachers.length <= 512 &&
        (r.groupOnly===undefined || validMembership(r)) &&
        [r.className, r.subject, ...r.teachers].every(
          (s) => typeof s === 'string' && s.trim() && s.length <= 120,
        ) &&
        (!r.venue || (typeof r.venue === 'string' && r.venue.length <= 120)) &&
        (r.suspended === undefined || typeof r.suspended === 'boolean'),
      'Check the class, subject, venue, teachers and suspension status.',
    );
    const entry = JSON.stringify([
      r.subject.trim(),
      (r.venue || '').trim(),
      r.teachers.map((n) => n.trim()).sort(),
      !!r.suspended, !!r.groupOnly,
    ]);
    for (const period of periods(r.periods, false)) {
      const key = JSON.stringify([period, r.className.trim()]);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
  }
  return map;
}

function describe(entries) {
  return entries
    .map((entry) => {
      const [subject, venue, teachers, suspended, groupOnly] = JSON.parse(entry);
      return [groupOnly && 'TG only', subject, venue, teachers.join(', '), suspended && 'Suspended'].filter(Boolean).join(' · ');
    })
    .join('\n');
}

export function compareLessons(current, baseline) {
  const plan = slots(current),
    reference = slots(baseline);
  const keys = new Set([...plan.keys(), ...reference.keys()]);
  const changes = [];
  for (const key of keys) {
    const before = (reference.get(key) || []).sort(),
      after = (plan.get(key) || []).sort();
    if (before.length === after.length && before.every((v, i) => v === after[i])) continue;
    changes.push([...JSON.parse(key), describe(before), describe(after)]);
  }
  changes.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1], 'en', { numeric: true }));
  return { matches: keys.size - changes.length, changes };
}

function display(box, current, baseline) {
  const { matches, changes } = compareLessons(current, baseline);
  box.replaceChildren(
    el('p', 'Class periods · ' + matches + ' unchanged · ' + changes.length + ' different'),
  );
  if (!changes.length) return;
  const viewport = el('div', null, 'preview timetable-diff'),
    table = el('table');
  const head = table.createTHead().insertRow();
  for (const title of ['Period', 'Class / TG', 'Baseline', 'Current plan']) head.append(el('th', title));
  const body = table.createTBody();
  const more = button('Show more', append);
  function append() {
    const start = body.rows.length;
    for (const row of changes.slice(start, start + 100)) {
      const tr = body.insertRow();
      for (const value of row) tr.append(el('td', value === '' ? 'None' : value));
    }
    more.hidden = body.rows.length === changes.length;
  }
  append();
  viewport.append(table);
  installTableScroll(viewport, table);
  box.append(viewport, more);
}

// The file and its comparison stay inside this dialog. No save callback, cache or lookup.
export function compareBaseline(day) {
  const m = modal('Compare baseline · ' + day.date, true);
  m.add(
    el(
      'p',
      'Compare lessons with a V2 Timetable Excel export or a Roster V2 offline JSON backup. Closing this view discards the comparison. Your plan stays unchanged.',
    ),
  );
  const file = m.field('Baseline timetable', '', 'file');
  file.accept = '.xlsx,.json';
  const dates = el('div'),
    result = el('div');
  result.setAttribute('aria-live', 'polite');
  m.add(dates, result);
  file.onchange = async () => {
    const selected = file.files[0];
    const active = () => file.isConnected && file.files[0] === selected;
    m.error.textContent = '';
    dates.replaceChildren();
    result.replaceChildren();
    if (!selected) return;
    try {
      const current = lessons(day);
      if (/\.xlsx$/i.test(selected.name)) {
        const matrix = await readWorkbook(selected, headers, 5000);
        if (!active()) return;
        display(
          result,
          current,
          matrix.map(([periods, className, subject, venue, names, flag, groupOnly]) => {
            requireThat(/^(yes|no|true|false|)$/i.test(flag), 'Use Yes or No for Suspended.');
            requireThat(/^(yes|no|true|false|)$/i.test(groupOnly), 'Use Yes or No for Teaching group only.');
            return {
              ...(/^(yes|true)$/i.test(groupOnly) ? {groupOnly:true} : {}),
              periods,
              className,
              subject,
              venue,
              teachers: names.split(','),
              suspended: /^(yes|true)$/i.test(flag),
            };
          }),
        );
        return;
      }
      requireThat(
        /\.json$/i.test(selected.name) && selected.size <= 32 * 1024 * 1024,
        'Select a V2 Timetable workbook or a JSON backup up to 32 MB.',
      );
      const payload = JSON.parse(await selected.text());
      if (!active()) return;
      const days = payload?.data?.days;
      const choices = Object.keys(days || {})
        .filter((key) => /^20\d\d-\d\d-\d\d$/.test(key) && days[key]?.date === key)
        .sort();
      requireThat(
        payload?.format === 'gsis-stapler/2' && choices.length,
        'Choose a Roster V2 offline JSON backup.',
      );
      const label = el('label', 'Baseline date'),
        date = el('select');
      date.add(new Option('Choose a date…', ''));
      for (const key of choices) date.add(new Option(key, key));
      if (choices.includes(day.date)) date.value = day.date;
      date.onchange = () => {
        result.replaceChildren();
        m.error.textContent = '';
        if (!date.value) return;
        try {
          display(result, current, lessons(days[date.value]));
        } catch (e) {
          m.error.textContent = e.message;
        }
      };
      label.append(date);
      dates.append(label);
      date.onchange();
    } catch (e) {
      if (active()) m.error.textContent = e.message;
    }
  };
  m.show();
}
