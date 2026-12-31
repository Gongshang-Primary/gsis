import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { excelExport } from './excel.js';
import { periods } from './suite-roster-policy.js';

const views = { teacher: 'Teacher', class: 'Class', tg: 'TG' };
const preferences = new WeakMap();
const order = new Intl.Collator('en', { numeric: true });

// The editor stores one combined Class / TG value. Do not infer group membership
// from naming conventions or join to Deploy. Both selectors use that same list.
function indexDay(day) {
  const names = new Map(day.staff.map((row) => [row.id, row.name]));
  const teachers = new Map(day.staff.map(({ name }) => [name, new Map()]));
  const labels = new Map();
  let last = 0;
  for (const lesson of day.lessons) {
    const label = lesson.className;
    if (!labels.has(label)) labels.set(label, new Map());
    const people = lesson.teachers.map((id) => names.get(id)).sort(order.compare);
    const card = {
      subject: lesson.subject,
      className: label,
      teachers: people.join(', '),
      venue: lesson.venue,
      suspended: lesson.suspended,
    };
    for (const period of periods(lesson.periods)) {
      last = Math.max(last, period);
      for (const slots of [labels.get(label), ...people.map((name) => teachers.get(name))]) {
        if (!slots.has(period)) slots.set(period, []);
        slots.get(period).push(card);
      }
    }
  }
  return { teacher: teachers, class: labels, tg: labels, last };
}

function grid(row, columns, printOnly = false) {
  const sheet = el('section', null, 'week-sheet');
  const title = row.label + ' · ' + row.name + ' · ' + row.date;
  sheet.append(el('h3', title), el('p', row.fields, 'sheet-subtitle'));
  const box = el('div', null, 'table-scroll');
  const table = el('table', null, 'timetable timetable-grid');
  table.setAttribute('aria-label', title);
  const head = table.createTHead();
  const print = head.insertRow();
  print.className = 'timetable-print-title';
  const caption = el('th', title);
  caption.colSpan = columns.length;
  caption.append(el('small', row.fields));
  print.append(caption);
  const labels = head.insertRow();
  const line = table.createTBody().insertRow();
  for (const column of columns) {
    const th = el('th', column.label);
    th.scope = 'col';
    labels.append(th);
    const text = column.value(row);
    if (column.label === 'Day') {
      const day = el('th', text);
      day.scope = 'row';
      line.append(day);
    } else {
      const cell = line.insertCell();
      if (!text) cell.className = 'blank';
      for (const card of text.split('\n\n')) {
        if (!card) continue;
        if (cell.firstChild) cell.append('\n\n');
        const [subject, ...details] = card.split('\n');
        cell.append(el('strong', subject));
        if (details.length) cell.append('\n' + details.join('\n'));
      }
    }
  }
  box.append(table);
  if (!printOnly) installTableScroll(box, table);
  sheet.append(box);
  return sheet;
}

function printRows(rows, columns) {
  const output = el('div');
  output.id = 'rosterPrint';
  for (const row of rows) output.append(grid(row, columns, true));
  document.body.append(output);
  document.body.classList.add('printing-roster');
  try {
    window.print();
  } finally {
    output.remove();
    document.body.classList.remove('printing-roster');
  }
}

export function timetable({ ui, day, ctx, go, readOnly = false }) {
  if (!readOnly && ctx.user.role !== 'admin' && !ctx.data.onDuty?.[day.date]?.includes(ctx.user.email)) return;
  const index = indexDay(day);
  const settings = preferences.get(ctx) || { type: 'teacher', chosen: {}, hidden: {} };
  preferences.set(ctx, settings);
  const nav = el('div', null, 'subnav');
  nav.setAttribute('aria-label', 'Timetable pages');
  ui.tools.before(nav);
  ui.tools.classList.add('tools');
  const result = el('div', null, 'roster-timetable');
  ui.tools.after(result);
  const date = ui.tools.querySelector('input[type=date]');
  if (date) {
    const label = el('label', 'Date');
    label.append(date);
    ui.tools.append(label);
  }
  const max = Math.min(settings.last ?? index.last, index.last);
  const last = pick(
    'Last period to show',
    Array.from({ length: index.last + 1 }, (_, n) => [String(n), 'P' + n]),
    String(max),
    (v) => {
      settings.last = Number(v);
      draw();
    },
  );
  const cutoff = el('label', 'Last period to show');
  cutoff.append(last);
  const toggles = el('div', null, 'field-toggles');
  if (day.lessons.length) ui.tools.append(cutoff, toggles);
  if (!readOnly) ui.tools.append(button('Edit lessons', () => go('Lessons')));
  const fields = (type) => [
    ['subject', 'Subject'],
    ...(type === 'teacher' ? [['className', 'Class / TG']] : [['teachers', 'Teachers']]),
    ['venue', 'Venue'],
  ];
  function projection(type, names) {
    const chosen = fields(type).filter(([key]) => !settings.hidden[type]?.has(key));
    const numbers = Array.from({ length: Number(last.value) + 1 }, (_, n) => n);
    const columns = [
      { label: 'Day', value: (r) => r.date },
      ...numbers.map((n) => ({ label: 'P' + n, value: (r) => r.cells[n] })),
    ];
    const rows = names.map((name) => ({
      date: day.date,
      name,
      label: views[type],
      fields: chosen.map(([, label]) => label).join(' / '),
      cells: numbers.map((n) =>
        (index[type].get(name).get(n) || [])
          .map(
            (card) =>
              [...chosen.map(([key]) => card[key]), card.suspended && 'Suspended']
                .filter(Boolean)
                .join('\n') || 'Lesson',
          )
          .join('\n\n'),
      ),
    }));
    return { columns, rows };
  }
  function output(type, names) {
    const { columns, rows } = projection(type, names);
    const fileColumns = [{ label: views[type], value: (r) => r.name }, ...columns];
    const excel = excelExport({
      name: views[type] + ' ' + day.date,
      columns: fileColumns,
      rows,
      sheet: { visibleColumns: () => fileColumns, visibleRows: () => rows },
    });
    return { print: button('Save PDF / Print', () => printRows(rows, columns)), excel, rows, columns };
  }
  function draw() {
    const type = settings.type;
    nav.replaceChildren();
    for (const [key, label] of [
      ...Object.entries(views).map(([key, name]) => [key, name + ' timetables']),
      ['export', 'Export'],
    ]) {
      const tab = button(label, () => {
        settings.type = key;
        draw();
      });
      if (key === type) tab.setAttribute('aria-current', 'page');
      nav.append(tab);
    }
    result.replaceChildren();
    toggles.replaceChildren();
    if (!day.lessons.length) {
      result.append(
        el('p', readOnly ? 'No published timetable for this date.' :
          'No timetable for this date. Use Edit lessons to add or import lessons.', 'empty-state'),
      );
      return;
    }
    if (type === 'export') {
      toggles.append(el('p', 'Uses the field selections for each view.', 'hint'));
      const box = el('section', null, 'export-panel');
      box.append(el('h3', 'Export all timetables'), el('p',
        (readOnly ? 'Published timetable · ' : 'Current roster · ') + day.date));
      for (const [key, label] of [
        ['teacher', 'All teachers'],
        ['class', 'All classes / TGs'],
      ]) {
        const actions = el('div', null, 'tools');
        const { print, excel } = output(key, [...index[key].keys()].sort(order.compare));
        actions.append(el('strong', label), print, excel);
        box.append(actions);
      }
      result.append(box);
      return;
    }
    const fieldset = el('fieldset');
    fieldset.append(el('legend', 'Fields to show'));
    const hidden = (settings.hidden[type] ??= new Set());
    for (const [key, label] of fields(type)) {
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !hidden.has(key);
      checkbox.onchange = () => {
        if (checkbox.checked) hidden.delete(key);
        else hidden.add(key);
        show();
      };
      const control = el('label', null, 'check');
      control.append(checkbox, label);
      fieldset.append(control);
    }
    toggles.append(fieldset);
    if (type !== 'teacher')
      result.append(
        el('p', 'Class and TG views share the names entered in Class / TG.', 'timetable-caption'),
      );
    const names = [...index[type].keys()].sort(order.compare);
    const tools = el('div', null, 'tools selection-tools');
    const picker = el('div', null, 'name-picker');
    const label = el('label', views[type]);
    const search = el('input');
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = 'Type part of a name';
    search.id = 'nameSearch';
    label.htmlFor = search.id;
    const choices = el('datalist');
    choices.id = 'nameOptions';
    search.setAttribute('list', choices.id);
    for (const name of names) choices.append(new Option(name, name));
    search.value = names.includes(settings.chosen[type]) ? settings.chosen[type] : '';
    search.onfocus = () => search.select();
    search.oninput = show;
    if (type === 'teacher')
      search.onkeydown = (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        const query = search.value.trim().toLowerCase();
        if (!query) return;
        const matches = names.filter((name) => name.toLowerCase().includes(query));
        if (matches.length !== 1) return;
        e.preventDefault();
        search.value = matches[0];
        show();
      };
    picker.append(label, search, choices);
    const actions = el('div', null, 'tools'),
      body = el('div');
    body.setAttribute('aria-live', 'polite');
    tools.append(picker, actions);
    result.append(tools, body);
    function show() {
      const name = names.find((n) => n.toLowerCase() === search.value.trim().toLowerCase());
      actions.replaceChildren();
      if (!name) {
        body.replaceChildren(
          el('p', 'Select a ' + views[type].toLowerCase() + ' to show a timetable.', 'hint'),
        );
        return;
      }
      settings.chosen[type] = name;
      const { print, excel, rows, columns } = output(type, [name]);
      actions.append(print, excel);
      body.replaceChildren(grid(rows[0], columns));
    }
    show();
  }
  draw();
}
