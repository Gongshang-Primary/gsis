import { button, el } from './ui.js';
import { periods } from './suite-roster-policy.js';

const unfilled = (row) => !row.coverStaffId;

// A single shared assignment can appear under several teachers. Keep its original
// identity so that the all-teachers sheet and its totals count it only once.
function indexTeachers(day, schedule, rows) {
  const people = new Map(day.staff.map((person) => [person.id, person.name]));
  const teachers = new Map();
  for (const { staffId, periods } of schedule.absences) {
    if (!teachers.has(staffId))
      teachers.set(staffId, { name: people.get(staffId), periods: new Set(), rows: [] });
    const entry = teachers.get(staffId);
    for (const p of periods) entry.periods.add(p);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const demand of schedule.demands) {
    for (const id of demand.absentStaffIds) teachers.get(id).rows.push(byId.get(demand.id));
  }
  return teachers;
}

function periodRange(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const labels = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    labels.push('P' + first + (first === sorted[i] ? '' : '–' + sorted[i]));
  }
  return labels.join(', ');
}

function periodStrip(day, id, teacher, state, renderSheet) {
  const strip = el('div', null, 'rp-periods');
  const lessons = new Map();
  const times = new Set(teacher.periods);
  for (const lesson of day.lessons) {
    for (const p of periods(lesson.periods)) {
      times.add(p);
      if (lesson.teachers.includes(id) && (!lessons.has(p) || !lesson.suspended)) lessons.set(p, lesson);
    }
  }
  const choices = new Map();
  function choose(p) {
    state.period = state.period === p ? null : p;
    for (const [key, node] of choices) node.setAttribute('aria-pressed', String(key === state.period));
    renderSheet();
  }
  for (const p of [...times].sort((a, b) => a - b)) {
    const lesson = lessons.get(p);
    const row = teacher.rows.find((r) => r.period === p);
    const cell = row ? button('', () => choose(p)) : el('div');
    if (row) {
      cell.dataset.status = unfilled(row) ? 'missing' : 'covered';
      choices.set(p, cell);
    }
    const topic = lesson || row;
    const result = row
      ? row.cover || 'Unfilled'
      : lesson?.suspended
        ? 'Suspended'
        : teacher.periods.has(p)
          ? 'No cover needed'
          : '';
    cell.append(
      el('strong', 'P' + p),
      el('span', topic ? topic.className + ' · ' + topic.subject : 'Free'),
      el('small', result),
    );
    strip.append(cell);
  }
  if (!choices.has(state.period)) state.period = null;
  if (choices.size) {
    const all = button('All periods', () => choose(null));
    choices.set(null, all);
    strip.prepend(all);
  }
  for (const [p, node] of choices) node.setAttribute('aria-pressed', String(p === state.period));
  return strip;
}

export function planner({ ui, day, rows, reportColumns, schedule, state = {} }) {
  const teachers = indexTeachers(day, schedule, rows);
  if (state.date !== day.date || (state.id !== null && !teachers.has(state.id))) {
    state.id =
      [...teachers].find(([, entry]) => entry.rows.some(unfilled))?.[0] ?? teachers.keys().next().value;
    state.period = null;
    state.date = day.date;
    state.expanded = true;
  }

  const area = el('section', null, 'roster-planner');
  ui.tools.append(area);
  if (!teachers.size) {
    area.append(el('p', 'No absences in relief planning for this date.'));
    ui.render('Relief', rows, reportColumns);
    return;
  }
  const cards = el('details');
  cards.open = state.expanded;
  cards.ontoggle = () => {
    if (cards.isConnected) state.expanded = cards.open;
  };
  const list = el('div', null, 'rp-teachers');
  const summary = el('summary', 'Absent teachers · ' + teachers.size);
  summary.append(el('span', rows.filter(unfilled).length + ' unfilled'));
  cards.append(summary, list);
  const workspace = el('div');
  area.append(cards, workspace);
  const buttons = new Map();

  function selectTeacher(id) {
    state.id = id;
    state.period = null;
    show();
  }
  function show() {
    for (const [id, node] of buttons) node.setAttribute('aria-pressed', String(id === state.id));
    const teacher = teachers.get(state.id);
    const visible = teacher ? teacher.rows : rows;
    const heading = el('h3', teacher?.name ?? 'All teachers');
    const tally = el('span');
    tally.setAttribute('aria-live', 'polite');
    heading.append(tally);
    workspace.replaceChildren(heading);
    function renderSheet() {
      const subset =
        state.period == null ? visible : visible.filter((row) => row.period === state.period);
      const count = subset.length
        ? subset.filter((r) => !unfilled(r)).length + ' of ' + subset.length + ' covered'
        : 'No cover needed';
      tally.textContent = state.period == null ? count : 'P' + state.period + ' · ' + count;
      ui.render('Relief', subset, reportColumns);
    }
    if (teacher) workspace.append(periodStrip(day, state.id, teacher, state, renderSheet));
    renderSheet();
  }
  const all = button('All teachers', () => selectTeacher(null));
  buttons.set(null, all);
  list.append(all);
  for (const [id, entry] of teachers) {
    const total = entry.rows.length;
    const gaps = entry.rows.filter(unfilled).length;
    const card = button('', () => selectTeacher(id));
    card.dataset.status = !total ? 'none' : !gaps ? 'covered' : gaps === total ? 'missing' : 'partial';
    card.append(
      el('strong', entry.name),
      el('span', periodRange(entry.periods)),
      el('small', total ? total - gaps + '/' + total + ' covered' : 'No cover needed'),
    );
    buttons.set(id, card);
    list.append(card);
  }
  show();
  // Restoring a selection after a save must not scroll the whole page.
  for (const selected of area.querySelectorAll('[aria-pressed="true"]')) {
    const container = selected.parentElement;
    const bounds = container.getBoundingClientRect();
    const rect = selected.getBoundingClientRect();
    if (rect.right > bounds.right) container.scrollLeft += rect.right - bounds.right + 3;
    if (rect.bottom > bounds.bottom) container.scrollTop += rect.bottom - bounds.bottom + 3;
  }
}
