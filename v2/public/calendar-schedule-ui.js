import { el, modal } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { scheduleFor } from './calendar-schedule.js';
import { clock, periodCount, time } from './lord-schedule.js';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function periodOptions(end) {
  const labels = new Map();
  for (let p = 0; p < periodCount; p++) {
    const value = clock(p + (end ? 1 : 0));
    labels.set(value, 'P' + p + ' · ' + value);
  }
  // Evening events can fall outside the timetable.
  return [['', 'All day'], ...Array.from({ length: 48 }, (_, i) => {
    const value = time(i * 30);
    return [value, labels.get(value) || value];
  })];
}
const starts = periodOptions(false), ends = periodOptions(true);

function check(label) {
  const wrapper = el('label', null, 'cal-shift-toggle');
  const box = el('input');
  box.type = 'checkbox';
  wrapper.append(box, label);
  return { wrapper, box };
}

export function editSchedule(current, save) {
  const dialog = modal('Category schedule');
  const drafts = new Map();
  const lane = pick('Category', current.lanes, current.lanes.includes('Assembly') ? 'Assembly' : current.lanes[0], draw);
  const category = el('label', 'Category');
  category.append(lane);
  const fixed = check('Use fixed weekdays and periods');
  const panel = el('div', null, 'cal-schedule');
  dialog.add(category, fixed.wrapper, panel,
    el('small', 'These settings apply to new events in this year. Existing events keep their dates and times.'));
  function draw() {
    const name = lane.value;
    if (!drafts.has(name)) {
      const schedule = scheduleFor(current, name);
      drafts.set(name, { enabled: !!schedule, slots: structuredClone(schedule || {}), changed: false });
    }
    const draft = drafts.get(name);
    fixed.box.checked = draft.enabled;
    fixed.box.onchange = () => {
      draft.enabled = fixed.box.checked;
      draft.changed = true;
      draw();
    };
    panel.replaceChildren();
    if (!draft.enabled) {
      panel.append(el('p', 'Events can start on any day. Turn this on to choose days and default times.'));
      return;
    }
    panel.append(el('small', 'Tick the days when events can start. Set both periods or leave both as All day.'));
    const heading = el('div', null, 'cal-schedule-row cal-schedule-head');
    for (const title of ['Day', 'Start period', 'End period']) heading.append(el('strong', title));
    panel.append(heading);
    for (const day of [1, 2, 3, 4, 5, 6, 0]) {
      const label = days[day];
      const enabled = check(label);
      const row = el('div', null, 'cal-schedule-row');
      enabled.box.checked = !!draft.slots[day];
      const slot = draft.slots[day] || { from: '', to: '' };
      row.append(enabled.wrapper);
      const selects = [];
      for (const [key, title, options] of [['from', 'start', starts], ['to', 'end', ends]]) {
        const value = slot[key];
        const choices = value && !options.some(([v]) => v === value) ? [...options, value] : options;
        const select = pick(label + ' ' + title + ' period', choices, value, next => {
          slot[key] = next;
          draft.changed = true;
        });
        select.disabled = !enabled.box.checked;
        selects.push(select);
        row.append(select);
      }
      enabled.box.onchange = () => {
        draft.changed = true;
        if (enabled.box.checked) draft.slots[day] = slot;
        else delete draft.slots[day];
        for (const select of selects) select.disabled = !enabled.box.checked;
      };
      panel.append(row);
    }
  }
  draw();
  dialog.submit('Apply schedule', async () => {
    const changes = new Map();
    for (const [name, draft] of drafts) {
      if (!draft.changed) continue;
      if (draft.enabled) {
        const entries = Object.entries(draft.slots);
        const invalid = entries.find(([, { from, to }]) => (from || to) && (!from || !to || from >= to));
        if (!entries.length || invalid) {
          lane.value = name;
          draw();
          throw Error(invalid ? 'Check the start and end periods for ' + name + ' on ' + days[invalid[0]] + '.'
            : 'Select at least one weekday for ' + name + '.');
        }
      }
      changes.set(name, draft.enabled ? draft.slots : null);
    }
    if (changes.size) await save(y => {
      y.laneSchedule = { ...y.laneSchedule, ...Object.fromEntries(changes) };
    });
  });
  dialog.show();
}
