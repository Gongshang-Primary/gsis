import { installTableScroll } from './table.js';
import { button, el, modal } from './ui.js';
import { pick } from './suite-calendar-ui.js';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const split = (year, lane) => year.shifts?.find((s) => s.lane === lane);
export function shiftLabel(year, event) {
  const config = split(year, event.lane);
  return !config
    ? ''
    : event.shift === 'BOTH'
      ? config.first + ' + ' + config.second
      : event.shift === 'PM_II'
        ? config.second
        : config.first;
}

export function shiftTimes(year, lane, date, shift) {
  const weekday = new Date(date).getUTCDay() || 7;
  const row = date && split(year, lane)?.schedule?.[weekday];
  const from = shift === 'PM_II' ? row?.secondFrom : row?.from;
  const to = shift === 'PM_II' || shift === 'BOTH' ? row?.secondTo : row?.to;
  return from && to && from < to ? { from, to } : { from: '', to: '' };
}

export function shiftFields(year) {
  return year.shifts?.length ? [['shift', 'Shift', [['', '']]]] : [];
}

export function bindShift(inputs, year, initial, existing = false) {
  if (!inputs.shift) return;
  const { lane, shift, start, from, to } = inputs;
  let manual = existing;
  for (const input of [from, to])
    input?.addEventListener('input', () => {
      manual = true;
    });
  function defaults() {
    if (manual || !from || !to || !start) return;
    const times = shiftTimes(year, lane.value, start.value, shift.value);
    from.value = times.from;
    to.value = times.to;
  }
  function refresh(selected) {
    const config = split(year, lane.value);
    shift.closest('label').hidden = !config;
    if (config) {
      shift.replaceChildren(
        new Option(config.first, 'PM_I'),
        new Option(config.second, 'PM_II'),
        new Option('Both shifts', 'BOTH'),
      );
      shift.value = selected || 'PM_I';
      if (!shift.value) shift.value = 'PM_I';
    } else shift.replaceChildren(new Option('', ''));
    defaults();
  }
  lane.addEventListener('change', () => refresh());
  shift.addEventListener('change', defaults);
  start?.addEventListener('change', defaults);
  refresh(initial);
}

export function editShifts(year, save) {
  const dialog = modal('Split shifts', true);
  const drafts = new Map((year.shifts || []).map((s) => [s.lane, structuredClone(s)]));
  const panel = el('div', null, 'cal-shift-config');
  const lane = pick(
    'Category',
    year.lanes,
    year.lanes.includes('After School') ? 'After School' : year.lanes[0],
    draw,
  );
  const label = el('label', 'Category');
  label.append(lane);
  const enabled = el('input');
  enabled.type = 'checkbox';
  const toggle = el('label', null, 'cal-shift-toggle');
  toggle.append(enabled, 'Two after-school shifts');
  dialog.add(label, toggle, panel);
  const disabled = new Map();
  enabled.onchange = () => {
    if (enabled.checked)
      drafts.set(
        lane.value,
        disabled.get(lane.value) || { lane: lane.value, first: 'PM(i)', second: 'PM(ii)' },
      );
    else {
      disabled.set(lane.value, drafts.get(lane.value));
      drafts.delete(lane.value);
    }
    draw();
  };
  function draw() {
    const config = drafts.get(lane.value);
    enabled.checked = !!config;
    panel.replaceChildren();
    if (!config) {
      if (split(year, lane.value))
        panel.append(
          el(
            'p',
            'Saving will combine both columns and clear shift labels for this category. Event times will stay the same.',
          ),
        );
      else panel.append(el('p', 'Turn this on to display two columns for this category.'));
      return;
    }
    const labels = el('div', null, 'cal-shift-labels');
    for (const [key, title] of [
      ['first', 'Shift A label'],
      ['second', 'Shift B label'],
    ]) {
      const name = el('label', title),
        field = el('input');
      field.maxLength = 48;
      field.required = true;
      field.value = config[key];
      field.oninput = () => {
        config[key] = field.value.trim();
      };
      name.append(field);
      labels.append(name);
    }
    const viewport = el('div', null, 'cal-shift-scroll');
    const grid = el('div', null, 'cal-shift-times');
    const header = el('div', null, 'cal-shift-head');
    header.append(...['Day', 'A start', 'A end', 'B start', 'B end'].map((t) => el('strong', t)));
    grid.append(header);
    viewport.append(grid);
    installTableScroll(viewport, grid, header);
    config.schedule ??= {};
    for (const [i, day] of weekdays.entries()) {
      const key = i + 1;
      grid.append(el('strong', day));
      for (const [k, name] of [
        ['from', 'A start'],
        ['to', 'A end'],
        ['secondFrom', 'B start'],
        ['secondTo', 'B end'],
      ]) {
        const input = el('input');
        input.type = 'time';
        input.setAttribute('aria-label', day + ' shift ' + name);
        input.value = config.schedule[key]?.[k] || '';
        input.oninput = () => {
          (config.schedule[key] ??= {})[k] = input.value;
          if (!Object.values(config.schedule[key]).some(Boolean)) delete config.schedule[key];
        };
        grid.append(input);
      }
    }
    panel.append(
      labels,
      el('p', 'Optional default times for new events. Leave each pair blank or enter both times.'),
      viewport,
    );
  }
  draw();
  dialog.submit('Apply changes', async () => {
    for (const config of drafts.values()) {
      if (!config.first || !config.second || config.first.toLowerCase() === config.second.toLowerCase())
        throw Error('Enter two different shift labels for ' + config.lane + '.');
      for (const [day, row] of Object.entries(config.schedule || {})) {
        for (const [from, to] of [
          [row.from, row.to],
          [row.secondFrom, row.secondTo],
        ]) {
          if ((from || to) && (!from || !to || to <= from))
            throw Error('Check ' + config.lane + ' times on ' + weekdays[day - 1] + '.');
        }
      }
    }
    await save((y) => {
      y.shifts = y.lanes
        .filter((l) => drafts.has(l))
        .map((l) => {
          const config = structuredClone(drafts.get(l));
          if (!Object.keys(config.schedule || {}).length) delete config.schedule;
          return config;
        });
      for (const event of y.events) if (event.shift && !drafts.has(event.lane)) delete event.shift;
    });
  });
  dialog.show();
}

export function planningNote(year, date, save) {
  const text = year.dayNotes?.[date] || '';
  if (!save) return text ? el('div', text, 'cal-note') : '';
  const open = () => {
    const dialog = modal('Planning note · ' + date);
    const label = el('label', 'Planning note'),
      input = el('textarea');
    input.value = text;
    input.maxLength = 2000;
    input.rows = 6;
    input.autofocus = true;
    label.append(input);
    dialog.add(
      label,
      el(
        'small',
        'Staff see this note after publication. It stays out of the parent view and both Google calendars. Clear the text and apply to remove it. Select Save to commit.',
      ),
    );
    dialog.submit('Apply note', async () => {
      const next = input.value.trim();
      if (next === text) return;
      await save(
        (y) => {
          if ((y.dayNotes?.[date] || '') !== text)
            throw Error('This note changed. Close and reopen it before editing.');
          if (next) (y.dayNotes ??= {})[date] = next;
          else delete y.dayNotes[date];
        },
        next ? 'Planning note saved.' : 'Planning note removed.',
      );
    });
    dialog.show();
  };
  const control = button(text || 'Add note', open, 'cal-note');
  control.setAttribute('aria-label', (text || 'Add note') + ' · Planning note ' + date);
  control.classList.toggle('cal-note-empty', !text);
  return control;
}
