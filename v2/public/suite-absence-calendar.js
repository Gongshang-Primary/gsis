import { button, el } from './ui.js';
import { actions, confirmAction, form, plusDays, today } from './suite-calendar-ui.js';

export function absenceCalendar(ctx, ui, date, select) {
  const { email, role } = ctx.user;
  const manage = role === 'admin' || role === 'power' || ctx.data.onDuty?.[date]?.includes(email);
  const entries = ctx.data.absenceCalendar || [];
  const rows = entries
    .filter((r) => r.date === date)
    .map((r) => ({
      ...r,
      time: r.start ? r.start + ' to ' + r.end : 'All day',
    }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.email.localeCompare(b.email));

  function edit(row) {
    const initial = row || { email: manage ? '' : email, date };
    const inputs = form(
      row ? 'Edit absence' : 'Record absence',
      [
        [
          'alias',
          'School alias or @gsps.edu.sg email',
          'text',
          { required: true, readOnly: !manage, maxLength: 76, placeholder: 'e.g. tan.mei' },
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
      row.email + ' · ' + date + ' · ' + row.time,
      'Cancel absence',
      async () => {
        await ctx.save({ absenceEntry: { id: row.id, cancel: true } });
        select(date);
        ctx.status('Absence cancelled · ' + date);
      },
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
  const previous = button('‹', () => select(plusDays(first, -1)));
  const next = button('›', () => select(plusDays(first, last)));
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
    const day = button(n, () => select(key), date === key ? 'primary' : '');
    day.setAttribute('aria-pressed', String(date === key));
    day.setAttribute('aria-label', key + ' · ' + count + ' ' + (count === 1 ? 'absence' : 'absences'));
    if (count) day.append(el('span', count));
    grid.append(day);
  }
  calendar.append(header, grid);
  const detail = el('div', null, 'absence-detail');
  detail.append(
    el('strong', date + ' · ' + (manage ? 'All recorded absences' : 'My absences')),
    el('p', rows.length ? rows.length + ' recorded' : 'No absences recorded.'),
    el('p', 'Saved only in Roster. Relief cover is arranged separately.'),
  );
  const overview = el('div', null, 'absence-overview');
  overview.append(calendar, detail);
  ui.tools.append(
    button('Today', () => select(today())),
    button('Record absence', () => edit(), 'primary'),
    overview,
  );
  ui.render('Absence calendar', rows, [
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
  ]);
  ctx.status('Absences · ' + date);
}
