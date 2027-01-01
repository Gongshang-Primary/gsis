import { el } from './ui.js';
import { pick, daysBetween, plusDays } from './suite-calendar-ui.js';
import { projectSeries } from './calendar-series.js';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const patterns = [['daily', 'Daily'], ['weekly', 'Weekly'], ['custom', 'Custom weekdays']];
const dateLabel = new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const scopes = [['one', 'This occurrence'], ['all', 'Entire series']];

// The event form collects event fields only. Read the recurrence controls
// separately so a hidden choice cannot leak into a standalone event.
export function repeatEditor(inputs, events, year, row) {
  const { start, end } = inputs;
  const rule = row?.recurrence;
  const anchor = inputs.lane.closest('label');
  const field = (name, input) => {
    const label = el('label', name);
    label.append(input);
    anchor.before(label);
    return input;
  };
  const numeric = (name, value) => {
    const input = field(name, el('input'));
    Object.assign(input, { type: 'number', min: 1, max: 366, step: 1, value, required: true });
    return input;
  };
  const scope = pick('Edit', scopes, 'one');
  if (rule) {
    const label = el('label', 'Edit', 'cal-recurrence');
    label.append(scope);
    start.closest('label').before(label);
  }
  const frequency = field('Repeat', pick('Repeat',
    rule ? patterns : [['none', 'Does not repeat'], ...patterns], rule?.frequency || 'none'));
  frequency.closest('label').classList.add('cal-frequency');
  const interval = numeric('Every', rule?.interval ?? 1);
  interval.setAttribute('aria-label', 'Every');
  const days = el('div', null, 'cal-recurrence cal-recurrence-days');
  days.setAttribute('role', 'group');
  days.setAttribute('aria-label', 'Repeat on');
  anchor.before(days);
  const checks = weekdays.map((name, i) => {
    const label = el('label', null, 'cal-shift-toggle');
    const input = el('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', name);
    input.checked = rule?.weekdays?.includes(i + 1) ?? false;
    label.append(input, name.slice(0, 3));
    days.append(label);
    return input;
  });
  const ends = field('Ends', pick('Ends', [['count', 'After count'], ['until', 'On date']],
    rule?.until ? 'until' : 'count'));
  const count = numeric('Occurrences', rule?.count ?? 4);
  const until = field('End date', el('input'));
  Object.assign(until, { type: 'date', value: rule?.until || '', required: true });
  for (const input of [start, end, until]) {
    input.min = year + '-01-01';
    input.max = year + '-12-31';
    input.required = true;
  }
  let span = daysBetween(start.value, end.value);
  end.addEventListener('change', () => {
    if (end.value && start.value && end.value >= start.value) span = daysBetween(start.value, end.value);
  });
  start.addEventListener('change', () => {
    if (start.value && Number.isInteger(span)) end.value = plusDays(start.value, span);
    refresh();
  });
  const summary = el('small', null, 'cal-recurrence');
  summary.setAttribute('role', 'status');
  anchor.before(summary);
  const members = rule ? events.filter((e) => e.seriesId === row.seriesId) : [];
  function read() {
    if ((rule && scope.value === 'one') || frequency.value === 'none') return null;
    return {
      start: start.value,
      frequency: frequency.value,
      interval: interval.valueAsNumber,
      ...(frequency.value === 'custom' && { weekdays: checks.flatMap((c, i) => c.checked ? [i + 1] : []) }),
      ...(ends.value === 'count' ? { count: count.valueAsNumber } : { until: until.value }),
    };
  }
  function show(input, visible) {
    input.closest('label').hidden = input.disabled = !visible;
  }
  function refresh() {
    const selected = read();
    show(frequency, !rule || scope.value === 'all');
    show(interval, !!selected);
    interval.closest('label').firstChild.nodeValue = frequency.value === 'daily' ? 'Every (days)' : 'Every (weeks)';
    days.hidden = selected?.frequency !== 'custom';
    show(ends, !!selected);
    show(count, !!selected && ends.value === 'count');
    show(until, !!selected && ends.value === 'until');
    summary.hidden = !selected && !rule;
    if (!selected) {
      summary.textContent = rule
        ? 'Only this occurrence will change. ' + members.length + (members.length === 1 ? ' event remains.' : ' events in this series.')
        : '';
      return;
    }
    try {
      const slots = projectSeries(events, year, row, selected, { start: start.value, end: end.value });
      const dates = slots.map((s) => s.start).sort();
      const kept = new Set(slots.map((s) => s.prior?.id));
      const removed = members.filter((e) => !kept.has(e.id)).map((e) => e.start).sort();
      const format = (date) => dateLabel.format(new Date(date));
      summary.textContent = dates.length + (dates.length === 1 ? ' occurrence on ' : ' occurrences from ') +
        format(dates[0]) + (dates.length > 1 ? ' to ' + format(dates.at(-1)) : '') + '.' +
        (removed.length ? ' This removes ' + removed.length +
          (removed.length === 1 ? ' occurrence' : ' occurrences') + ' (' + removed.map(format).join(', ') + ').' : '');
    } catch (error) {
      summary.textContent = error.message;
    }
  }
  // Switching scope from a later occurrence must not discard earlier dates.
  scope.onchange = () => {
    const entire = scope.value === 'all';
    const delta = daysBetween(row.start, rule.start) * (entire ? 1 : -1);
    for (const input of [start, end]) if (input.value) input.value = plusDays(input.value, delta);
    start.closest('label').firstChild.nodeValue = entire ? 'Series start' : 'Date';
    end.closest('label').firstChild.nodeValue = entire ? 'First event ends' : 'Until';
    refresh();
  };
  frequency.onchange = () => {
    if (frequency.value === 'custom' && !checks.some((c) => c.checked) && start.value)
      checks[(new Date(start.value).getUTCDay() + 6) % 7].checked = true;
    refresh();
  };
  for (const input of [start, end, interval, ...checks, ends, count, until]) input.addEventListener('input', refresh);
  refresh();
  return { read, scope };
}
