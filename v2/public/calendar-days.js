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

export const dayNoteHint = 'For info. Not synchronised to Google Calendar';
export function planningNote(text, date, editor) {
  if (!editor) {
    if (!text) return '';
    const note = el('div', text, 'cal-note');
    note.title = dayNoteHint;
    return note;
  }
  const control = button('', open, 'cal-note');
  control.title = dayNoteHint;
  control.setAttribute('aria-description', dayNoteHint);
  function update() {
    control.textContent = text || 'Add note';
    control.setAttribute('aria-label', control.textContent + ' · Day note ' + date);
    control.classList.toggle('cal-note-empty', !text);
  }
  function open() {
    const input = el('textarea', null, 'cal-note');
    input.title = dayNoteHint;
    input.setAttribute('aria-label', 'Day note');
    input.setAttribute('aria-description', date + '. Enter to apply, Shift+Enter for a new line, Escape to cancel.');
    input.value = text;
    input.maxLength = 2000;
    input.rows = 3;
    input.oninput = () => editor.pending(input.value.trim() !== text);
    function finish(cancel, focus) {
      const next = input.value.trim();
      if (!cancel && next !== text) {
        try {
          editor.stage(date, text, next);
          text = next;
          update();
        } catch (error) {
          input.setAttribute('aria-invalid', 'true');
          input.setCustomValidity(error.message);
          input.reportValidity();
          return;
        }
      }
      if (cancel) {
        text = editor.get(date);
        update();
      }
      input.onblur = null;
      editor.pending(false);
      input.replaceWith(control);
      if (focus) control.focus({ preventScroll: true });
    }
    input.onblur = () => finish(false, false);
    input.onkeydown = (event) => {
      if (event.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Escape', true);
    };
    control.replaceWith(input);
    input.focus();
    input.select();
  }
  update();
  return control;
}
