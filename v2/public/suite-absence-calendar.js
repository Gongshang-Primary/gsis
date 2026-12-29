import { button, el } from './ui.js';
import {
  actions,
  confirmAction,
  form,
  dateControl,
  pick,
  plusDays,
  today,
} from './suite-calendar-ui.js';

export function absenceCalendar(ctx, ui, date, select, tab, until = date, draft = {}) {
  const mine = tab === 'Mine',
    report = tab === 'Report';
  const { email, role } = ctx.user;
  const manage = role === 'admin' || role === 'power' || ctx.data.onDuty?.[date]?.includes(email);
  const entries = (ctx.data.absenceCalendar || []).filter((r) => !mine || r.email === email);
  const rows = entries
    .filter((r) => mine || (r.date >= date && r.date <= until))
    .map((r) => ({
      ...r,
      time: r.start ? r.start + ' to ' + r.end : 'All day',
    }))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.email.localeCompare(b.email),
    );

  function edit(row) {
    const initial = row || { email: manage ? '' : email, date };
    const inputs = form(
      row ? 'Edit absence' : 'Record absence',
      [
        [
          'alias',
          'School alias or @gsps.edu.sg email',
          'text',
          { required: true, readOnly: mine || !manage, maxLength: 76, placeholder: 'e.g. tan.mei' },
        ],
        ['date', 'Absence date', 'date', { required: true, min: '2000-01-01', max: '2099-12-31' }],
        ['start', 'Start time (leave both blank for all day)', 'time'],
        ['end', 'End time', 'time'],
      ],
      { ...initial, alias: initial.email.split('@')[0] },
      async (values) => {
        await ctx.save({ absenceEntry: { ...values, ...(row ? { id: row.id } : {}) } });
        select(values.date);
        ctx.status('Absence saved in Roster · ' + values.date);
      },
      'Save absence',
    );
    inputs.alias.autocapitalize = 'none';
    inputs.alias.spellcheck = false;
  }
  function cancel(row) {
    confirmAction(
      'Cancel absence',
      row.email + ' · ' + row.date + ' · ' + row.time,
      'Cancel absence',
      async () => {
        await ctx.save({ absenceEntry: { id: row.id, cancel: true } });
        select(date);
        ctx.status('Absence cancelled · ' + date);
      },
    );
  }
  const columns = [
    ['date', 'Date'],
    ['email', 'School account'],
    ['time', 'Time'],
    ['by', 'Last saved by'],
    [
      'actions',
      'Actions',
      (r) =>
        actions(
          button('Edit', () => edit(r)),
          button('Cancel absence', () => cancel(r), 'danger'),
        ),
    ],
  ];
  if (mine) {
    ui.tools.replaceChildren(el('span', rows.length + ' recorded'));
    ctx.status('My absences');
    return ui.render(
      'My absences',
      rows,
      columns.filter(([key]) => key !== 'email'),
    );
  }
  const month = date.slice(0, 7);
  const first = month + '-01';
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();
  const counts = new Map();
  for (const row of entries)
    if (row.date.startsWith(month)) counts.set(row.date, (counts.get(row.date) || 0) + 1);
  const calendar = el('section', null, 'absence-month');
  calendar.setAttribute('aria-label', 'Absence calendar');
  const previous = button('‹', () => select(plusDays(first, -1), draft));
  const next = button('›', () => select(plusDays(first, last), draft));
  previous.setAttribute('aria-label', 'Previous month');
  next.setAttribute('aria-label', 'Next month');
  previous.disabled = month === '2000-01';
  next.disabled = month === '2099-12';
  const title = new Date(first).toLocaleDateString('en-SG', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const header = el('div', null, 'absence-heading');
  header.append(previous, el('strong', title), next);
  const grid = el('div', null, 'absence-dates');
  for (const name of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) grid.append(el('span', name));
  for (let n = 0; n < (new Date(first).getUTCDay() + 6) % 7; n++) grid.append(el('span'));
  for (let n = 1; n <= last; n++) {
    const key = month + '-' + String(n).padStart(2, '0'),
      count = counts.get(key) || 0;
    const day = button(n, () => select(key, draft), date === key ? 'primary' : '');
    day.setAttribute('aria-pressed', String(date === key));
    day.setAttribute('aria-label', key + ' · ' + count + ' ' + (count === 1 ? 'absence' : 'absences'));
    if (count) day.append(el('span', count));
    grid.append(day);
  }
  calendar.append(header, grid);
  const detail = el('div', null, 'absence-detail');
  const overview = el('div', null, 'absence-overview');
  if (report) {
    const entry = el('form', null, 'roster-report');
    const alias = el('input');
    const ownAlias = email.split('@')[0];
    alias.value = manage ? draft.alias ?? ownAlias : ownAlias;
    alias.required = true;
    alias.readOnly = !manage;
    alias.autocapitalize = 'none';
    alias.spellcheck = false;
    alias.maxLength = 76;
    const field = (label, node) => {
      const holder = el('label', label);
      holder.append(node);
      return holder;
    };
    const start = el('input'),
      end = el('input');
    start.type = end.type = 'time';
    start.value = draft.start || '';
    end.value = draft.end || '';
    const range = el('div', null, 'roster-times');
    range.append(field('Start time', start), field('End time', end));
    const mode = pick('Duration', ['Full day', 'Time range'], draft.mode || 'Full day', toggle);
    function toggle() {
      range.hidden = mode.value === 'Full day';
      start.required = end.required = !range.hidden;
    }
    toggle();
    const submit = el('button', 'Save absence', 'primary');
    submit.type = 'submit';
    const error = el('span', null, 'error');
    error.setAttribute('role', 'alert');
    entry.append(
      field('School alias or @gsps.edu.sg email', alias),
      field('Duration', mode),
      range,
      el('span', 'Roster only. Arrange relief separately.'),
      error,
      submit,
    );
    entry.oninput = () =>
      Object.assign(draft, { alias: alias.value, start: start.value, end: end.value, mode: mode.value });
    entry.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await ctx.save({
          absenceEntry: {
            alias: alias.value.trim(),
            date,
            start: range.hidden ? '' : start.value,
            end: range.hidden ? '' : end.value,
          },
        });
        if (entry.isConnected) select(date);
        ctx.status('Absence saved · ' + date);
      } catch (e) {
        error.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    };
    if (!manage && draft.alias && ![ownAlias, email].includes(draft.alias.trim().toLowerCase())) {
      error.textContent = 'You can only report your own absence on this date.';
    }
    detail.append(entry);
    overview.append(detail, calendar);
  } else {
    const end = dateControl('Through date', until, (d) => {
      ui.tools.replaceChildren(ui.tools.firstChild);
      absenceCalendar(ctx, ui, date, select, tab, d < date ? date : d);
    });
    end.min = date;
    ui.tools.append(
      el('span', 'to'),
      end,
      button('Record absence', () => edit(), 'primary'),
    );
    detail.append(el('strong', rows.length + ' recorded'));
    overview.append(calendar, detail);
  }
  ui.tools.append(
    button('Today', () => select(today(), draft)),
    overview,
  );
  ui.render('Absence calendar', rows, columns);
  ctx.status('Absences · ' + date);
}
