import { periodTime } from './roster-period-time.js';
import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { excelExport } from './excel.js';
import { periods } from './suite-roster-policy.js';

const views = { teacher: 'Teacher', class: 'Class', tg: 'TG' };
const preferences = new WeakMap();
const order = new Intl.Collator('en', { numeric: true });

// aSc joins an explicit class and group with a middle dot. A single label
// from the combined editor field is ambiguous, so keep it in both views.
function membership(lesson) {
  const label = (lesson.className || '').trim();
  const separator = label.indexOf(' · ');
  return separator < 0 ? [label, ''] :
    [label.slice(0, separator).trim(), label.slice(separator + 3).trim()];
}

function indexDay(day) {
  const names = new Map(day.staff.map((row) => [row.id, row.name]));
  const teachers = new Map(day.staff.map(({ name }) => [name, new Map()]));
  const classes = new Map();
  const groups = new Map();
  let last = 0;
  for (const lesson of day.lessons) {
    const [className, group] = membership(lesson);
    const tg = group || className;
    if (className && !classes.has(className)) classes.set(className, new Map());
    if (tg && !groups.has(tg)) groups.set(tg, new Map());
    const people = lesson.teachers.map((id) => names.get(id)).sort(order.compare);
    const card = {
      subject: lesson.subject,
      className: lesson.className,
      group,
      sourceClass: group ? className : '',
      teachers: people.join(', '),
      venue: lesson.venue,
      suspended: lesson.suspended,
    };
    const destinations = [classes.get(className), groups.get(tg), ...people.map(name => teachers.get(name))].filter(Boolean);
    for (const period of periods(lesson.periods)) {
      last = Math.max(last, period);
      for (const slots of destinations) {
        if (!slots.has(period)) slots.set(period, []);
        slots.get(period).push(card);
      }
    }
  }
  return { teacher: teachers, class: classes, tg: groups, last };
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
    ...(type === 'class' ? [['group', 'TG']] : type === 'tg' ? [['sourceClass', 'Class']] : []),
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
        ['class', 'All classes'],
        ['tg', 'All TGs'],
      ]) {
        if (!index[key].size) continue;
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
        el('p', 'Imported classes and teaching groups are listed separately. Single labels appear in both views.', 'timetable-caption'),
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
      if (type !== 'teacher' || !ctx.teacherPattern) {
        body.replaceChildren(grid(rows[0], columns));
        if (type === 'teacher') {
          const weekPanel = el('div');
          body.append(weekPanel);
          const toggle = button('Weekly timetable', async () => {
            if (toggle.getAttribute('aria-expanded') === 'true') {
              toggle.setAttribute('aria-expanded', 'false');
              weekPanel.replaceChildren();
              return;
            }
            toggle.setAttribute('aria-expanded', 'true');
            const status = el('p', 'Loading available dates…');
            weekPanel.replaceChildren(status);
            const days = await teacherWeek(ctx, day, readOnly);
            if (!status.isConnected) return;
            const week = days.length && days.every(d => d.week === days[0].week) ? days[0].week : null;
            status.textContent = 'Only available weekdays for this teacher are shown. Print and Excel use the selected date.';
            weekPanel.append(weeklyGrid(name, week, days, ctx.periodStarts));
          });
          toggle.setAttribute('aria-expanded', 'false');
          actions.prepend(toggle);
        }
        return;
      }
      const loading = el('p', 'Loading weekly timetable…', 'hint');
      body.replaceChildren(loading);
      ctx.teacherPattern(day.date,name).then(async ({days,week,active}) => {
        if (!loading.isConnected) return;
        const opts = {hidden, last:settings.last};
        const panels = [];
        if (active || day.staplerDate === day.date) {
          const baseline = days.find(row=>row.date===day.date);
          panels.push(weeklyGrid(name,null,[day,baseline || {date:day.date,missing:true}],ctx.periodStarts,
            {...opts,comparison:true}));
        }
        if (week) {
          for (const parity of week === 'single' ? ['single'] : ['odd','even']) {
            const weekdays = Array.from({length:5}, (_,i) =>
              days.find(row=>row.week===parity && new Date(row.date).getUTCDay()===i+1)
                || {missing:true,weekday:i+1});
            panels.push(weeklyGrid(name,parity,weekdays,ctx.periodStarts,opts));
          }
        }
        if (!week && !panels.length) {
          const available = await teacherWeek(ctx,day,readOnly);
          if (!loading.isConnected) return;
          panels.push(weeklyGrid(name,null,available,ctx.periodStarts,opts));
        }
        body.replaceChildren(...panels,el('p','Print and Excel use the selected date.', 'hint'));
      }).catch(() => {
        if (loading.isConnected) body.replaceChildren(grid(rows[0],columns),
          el('p','Weekly timetable unavailable. Refresh to try again.', 'hint'));
      });
    }
    show();
  }
  draw();
}

async function teacherWeek(ctx, current, readOnly) {
  const monday = new Date(current.date);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const days = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const date = new Date(+monday + i * 86400000).toISOString().slice(0, 10);
    if (date === current.date) return current;
    if (!readOnly && (ctx.user.role === 'admin' || ctx.data.onDuty?.[date]?.includes(ctx.user.email))) {
      const working = ctx.data.days?.[date];
      return working?.date === date ? working : null;
    }
    // Outside a user's duty dates, only an explicit publication is eligible.
    try {
      const result = await ctx.readTimetable?.(date);
      return result?.day?.date === date ? result.day : null;
    } catch {
      return null;
    }
  }));
  return days.filter(Boolean);
}

// Only show days supplied by the authorised view. A repeated weekday is a
// separate dated row. Week parity comes from the plan, never the wall calendar.
export function weeklyGrid(name, week, days, starts, options = {}) {
  const panel = el('section', null, 'roster-weekly');
  const parity = { odd: 'Odd week', even: 'Even week', single: 'Single week' }[week];
  const title = ['Teacher: ' + name, options.comparison ? 'Suspended timetable · ' + days[0].date : parity].filter(Boolean).join(' · ');
  const visible = key => !options.hidden?.has(key);
  const fields = [visible('subject') && 'Subject',visible('className') && 'Class',visible('venue') && 'Venue',
    visible('className') && 'Group'].filter(Boolean);
  panel.append(el('h3', title), el('p', 'Fields: ' + fields.join(' / ')));
  const rows = [];
  let last = 16;
  for (const day of days) {
    if (day.missing) {
      rows.push(day);
      continue;
    }
    if (week && day.week && day.week !== week) continue;
    const weekday = new Date(day.date).getUTCDay();
    if (!options.comparison && !(weekday >= 1 && weekday <= 5)) continue;
    const matches = day.staff.filter(person => person.name === name);
    if (matches.length !== 1) continue;
    const slots = new Map();
    for (const lesson of day.lessons) {
      if (!lesson.teachers.includes(matches[0].id)) continue;
      for (const p of periods(lesson.periods)) {
        last = Math.max(last, p);
        if (!slots.has(p)) slots.set(p, []);
        slots.get(p).push(lesson);
      }
    }
    rows.push({ date: day.date, slots });
  }
  if (!rows.length) {
    panel.append(el('p', 'No matching timetable dates for this teacher.'));
    return panel;
  }
  last = options.last ?? last;
  const scroll = el('div', null, 'roster-weekly-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Scroll teacher timetable');
  const grid = el('table');
  grid.setAttribute('aria-label', title);
  const head = grid.createTHead();
  const times = head.insertRow();
  const numbers = head.insertRow();
  times.append(el('th', 'Time'));
  numbers.append(el('th', 'Day'));
  for (let p = 0; p <= last; p++) {
    const cell = el('th');
    const [start, end] = periodTime(p, starts);
    cell.append(el('span', start), el('span', end));
    times.append(cell);
    numbers.append(el('th', 'P' + p));
  }
  const body = grid.createTBody();
  const dayName = new Intl.DateTimeFormat('en-SG', { weekday: 'long', timeZone: 'UTC' });
  for (const { date, slots, weekday } of rows) {
    const row = body.insertRow();
    const label = weekday ? ['','Monday','Tuesday','Wednesday','Thursday','Friday'][weekday] : dayName.format(new Date(date));
    const day = el('th', options.comparison ? (row.sectionRowIndex ? 'Baseline ' : 'Suspended ') + label : label);
    row.append(day);
    if (!slots) {
      const empty = row.insertCell();
      empty.colSpan = last + 1;
      empty.textContent = 'Unavailable';
      continue;
    }
    day.scope = 'row';
    const stamp = el('time', date);
    stamp.dateTime = date;
    day.append(stamp);
    for (let p = 0; p <= last; p++) {
      const cell = row.insertCell();
      for (const lesson of slots.get(p) || []) {
        const [className, group] = membership(lesson);
        const item = el('div');
        if (visible('subject')) item.append(el('strong', lesson.subject || ''));
        if (visible('className')) item.append(el('span', className));
        if (visible('venue')) item.append(el('span', lesson.venue || ''));
        if (visible('className')) item.append(el('span', group));
        if (!item.textContent) item.append('Lesson');
        if (lesson.suspended) item.append(el('span', 'Suspended'));
        cell.append(item);
      }
    }
  }
  scroll.append(grid);
  panel.append(scroll);
  return panel;
}
