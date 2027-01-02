import { calendarFormatter } from './calendar-format.js';
import { dayNoteHint, planningNote, shiftLabel } from './calendar-days.js';
import { button, el } from './ui.js';
import { daysBetween, plusDays, today } from './suite-calendar-ui.js';
import { dropLocation } from './calendar-move.js';
import { slotFor } from './calendar-schedule.js';
import { validTermDates } from './suite-calendar-policy.js';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayIndex = (date) => (new Date(date).getUTCDay() + 6) % 7;
export const monday = (date) => plusDays(date, -dayIndex(date));
// The grid is scoped to one year. A week across New Year has a row in each grid.
export function adjacentWeek(date, direction) {
  const first = (day) => {
    const start = monday(day);
    return start.slice(0, 4) === day.slice(0, 4) ? start : day.slice(0, 4) + '-01-01';
  };
  if (direction < 0) return first(plusDays(first(date), -1));
  const next = plusDays(monday(date), 7);
  return next.slice(0, 4) === date.slice(0, 4) ? next : next.slice(0, 4) + '-01-01';
}

const displayDate = (date) => date.slice(8) + '/' + date.slice(5, 7);
const time = (event) => (event.from ? event.from + '–' + event.to : '');
export const eventOrder = (a, b) =>
  a.start.localeCompare(b.start) || a.from.localeCompare(b.from) || a.title.localeCompare(b.title);

// Keep the same day objects used by filters, exports and both grid layouts.
export function updateEventDays(days, source, target) {
  const changed = new Set();
  if (source.id === target.id) {
    for (let date = source.start; date <= source.end; date = plusDays(date, 1)) {
      const day = days.get(date);
      day.events = day.events.filter((event) => event.id !== source.id);
      changed.add(date);
    }
  }
  for (let date = target.start; date <= target.end; date = plusDays(date, 1)) {
    const day = days.get(date);
    day.events.push(target);
    day.events.sort(eventOrder);
    changed.add(date);
  }
  return changed;
}

export function calendarDays(year, { terms, events }) {
  const days = new Map();
  // An older local draft may have an empty first day. Keep the row in
  // Year setup for repair and skip its week labels until it is valid.
  const datedTerms = terms.filter(term=>validTermDates(year,term));
  for (let date = year + '-01-01'; date.startsWith(year); date = plusDays(date, 1)) {
    const term = datedTerms.find((t) => t.start <= date && date <= t.end);
    const week = term && (term.weekZero ? 0 : 1) + daysBetween(monday(term.start), monday(date)) / 7;
    days.set(date, {
      id: date,
      term: term?.name || '',
      week: week === 0 ? 'W0' : week ? 'W' + week + (week % 2 ? ' Odd' : ' Even') : '',
      day: weekdays[dayIndex(date)],
      events: [],
    });
  }
  for (const event of events) {
    for (let date = event.start; date <= event.end && days.has(date); date = plusDays(date, 1)) {
      days.get(date).events.push(event);
    }
  }
  return days;
}

function eventMatches(event, text) {
  const label = event.tag ? '[' + event.tag + '] ' + event.title : event.title;
  return label.toLowerCase().includes(text);
}

export function matchingDays(days, query) {
  const text = query.trim().toLowerCase();
  const match = text.match(/^(?:(\d{1,2})\/)?(\d{1,2})(?:\/(\d{4}))?$/);
  return [...days.values()].filter(({ id, events }) => {
    if (!text) return true;
    if (events.some(event => eventMatches(event, text))) return true;
    if (!match) return id === text;
    const [, day, month, year] = match;
    return (
      (!year || year === id.slice(0, 4)) &&
      (!day || Number(day) === Number(id.slice(8))) &&
      Number(month) === Number(id.slice(5, 7))
    );
  });
}

// Keep ordinary swipes available to the scrollable year. Only a deliberate
// stationary hold followed by movement can open a proposed touch drop.
function weeklyTouch(node, propose) {
  let hold, target;
  function cancel() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold.card.draggable = true;
    hold.card.classList.remove('cal-held');
    if (target) {
      target.classList.remove('cal-target');
      delete target.dataset.dropAction;
    }
    hold = target = null;
  }
  node.ontouchstart = (e) => {
    cancel();
    const card = e.target.closest('button.cal-event');
    if (!card || e.touches.length !== 1) return;
    card.draggable = false; // Do not race the browser's own long-press drag.
    hold = { card, start: e.touches[0] };
    hold.timer = setTimeout(() => {
      hold.armed = true;
      card.classList.add('cal-held');
    }, 500);
  };
  node.oncontextmenu = (e) => {
    if (hold) e.preventDefault();
  };
  node.ontouchcancel = cancel;
  node.addEventListener('touchmove', (e) => {
    if (!hold) return;
    if (e.touches.length !== 1 || !e.cancelable) return cancel();
    const { clientX: x, clientY: y } = e.touches[0];
    const moved = Math.hypot(x - hold.start.clientX, y - hold.start.clientY) > 8;
    if (!hold.armed) {
      if (moved) cancel();
      return;
    }
    e.preventDefault();
    if (target) {
      target.classList.remove('cal-target');
      delete target.dataset.dropAction;
    }
    const td = moved && document.elementFromPoint(x, y)?.closest('td');
    target = td && node.contains(td) && td.firstElementChild?.dataset.date ? td : null;
    if (target) {
      target.dataset.dropAction = 'Move or copy';
      target.classList.add('cal-target');
    }
  }, { passive: false });
  node.ontouchend = (e) => {
    if (!hold) return;
    const { card, armed } = hold;
    const destination = target?.firstElementChild;
    if (armed) e.preventDefault();
    cancel();
    if (destination && !destination.contains(card)) propose(card, destination.dataset);
  };
}

export function calendarGrid({
  board,
  year,
  current,
  weekly,
  query,
  editor,
  admin,
  onAdd,
  onEdit,
  onDrop,
  noteEditor,
}) {
  const days = calendarDays(year, current);
  const now = today();
  const needle = query.trim().toLowerCase();
  const matching = matchingDays(days, needle);
  const datesFound = needle && new Set(matching.map(day => day.id));

  const format = calendarFormatter(current);
  const summary = (event) => [time(event), format.label(event), event.venue].filter(Boolean).join(' · ');
  const noteText = (date) => admin ? noteEditor.get(date) : current.dayNotes?.[date] || '';
  const note = (d) => planningNote(noteText(d.id), d.id, admin ? noteEditor : null);
  const meta = (node) => {
    const box = el('div', null, 'cal-meta');
    box.append(node);
    return box;
  };

  const touchSources = new WeakMap();
  let dragged, highlight, patch;
  function clearTarget() {
    if (!highlight) return;
    highlight.classList.remove('cal-target');
    delete highlight.dataset.dropAction;
    highlight = null;
  }
  function finishDrag() {
    clearTarget();
    dragged = null;
  }

  function render(name, rows, fields) {
    const surface = board.render(name, rows, fields);
    const { node, records, refresh } = surface;
    // Events has a row per date. Apply its style to the actual cells so it
    // spans padding, sticky columns and the full height of the tallest lane.
    if (!weekly) {
      for (const [day, tr] of records) {
        for (const td of tr.cells) {
          format.day(td, day.id);
          if (td.style.backgroundColor || td.classList.contains('calendar-screen-today-fill'))
            td.classList.add('cal-filled');
        }
      }
    }
    if (onAdd) node.addEventListener('click', e => {
      if (e.defaultPrevented || e.target.closest('button, input, textarea, a, select, .cal-event, .cal-note')) return;
      const box = e.target.closest('td')?.firstElementChild;
      if (box?.classList.contains('cal-cell')) box.querySelector('.cal-add')?.click();
    });
    if (!editor) return;
    const byDate = new Map(rows.map((row) => [row.id, row]));
    patch = (source, target) => {
      if (needle || !node.isConnected) return false;
      const changed = updateEventDays(days, source, target);
      for (const date of changed) {
        const row = byDate.get(weekly ? monday(date) : date);
        if (!row) continue; // Find date can limit the Events grid.
        const tr = records.get(row);
        fields.forEach(([key, , draw, value], i) => {
          const td = tr.cells[i];
          if (weekly) {
            if (key !== weekdays[dayIndex(date)]) return;
          } else {
            const lane = td.firstElementChild?.dataset.lane;
            if (lane !== source.lane && lane !== target.lane) return;
          }
          td.replaceChildren(draw ? draw(row) : value(row));
        });
      }
      if (node.tHead.querySelector('th.sheet-filtered, th[aria-sort]')) refresh();
      return true;
    };

    function allowed({event, origin}, destination) {
      const {lane, date} = dropLocation(event, origin, destination, false);
      return slotFor(current, lane, destination.date) !== false && slotFor(current, lane, date) !== false;
    }
    if (weekly) weeklyTouch(node, (card, destination) => {
      if (!allowed(touchSources.get(card), destination)) return;
      const { event, origin } = touchSources.get(card);
      onDrop(event, null, patch, dropLocation(event, origin, destination, false));
    });

    // Delegate to the table so the unused height below a short cell also accepts drops.
    const destination = (e) => {
      const td = e.target.closest('td');
      const box = td?.firstElementChild;
      return box?.classList.contains('cal-cell') && allowed(dragged, box.dataset) ? td : null;
    };
    node.ondragover = (e) => {
      if (!dragged) return;
      const td = destination(e);
      if (td !== highlight) clearTarget();
      if (!td) return;
      e.preventDefault();
      const copy = e.ctrlKey || e.altKey;
      e.dataTransfer.dropEffect = copy ? 'copy' : 'move';
      highlight = td;
      td.classList.add('cal-target');
      td.dataset.dropAction = copy ? 'Copy' : 'Move';
    };
    node.ondragleave = (e) => {
      if (highlight && !highlight.contains(e.relatedTarget)) clearTarget();
    };
    node.ondrop = (e) => {
      if (!dragged) return;
      e.preventDefault();
      const td = destination(e);
      const { event, origin } = dragged;
      finishDrag();
      if (!td) return;
      const to = dropLocation(event, origin, td.firstElementChild.dataset, e.ctrlKey || e.altKey);
      onDrop(event, to, patch);
    };
  }
  function cell(day, events, lane, shift = '', label = lane) {
    const blocked = !weekly && slotFor(current, lane, day.id) === false;
    const add = !blocked && onAdd && button('+', () => onAdd(day.id, lane, shift), 'cal-add');
    if (add) {
      add.title = (editor ? 'Add' : 'Propose') + ' · ' + day.id + (label ? ' · ' + label : '');
      add.setAttribute('aria-label', add.title);
    }
    const box = el('div', null, 'cal-cell');
    if (weekly && datesFound && datesFound.has(day.id)) box.classList.add('cal-found-day');
    if (editor || weekly) box.dataset.date = day.id;
    if (editor) {
      if (lane) box.dataset.lane = lane;
      box.dataset.shift = shift;
    }
    if (weekly) format.day(box, day.id, day.events);
    if (blocked) {
      box.classList.add('cal-unavailable');
      box.title = lane + ' is unavailable on ' + day.day;
      if (!events.length) box.setAttribute('aria-disabled', 'true');
    }
    if (add && !weekly && !events.length) add.classList.add('cal-empty');
    if (weekly) {
      if (day.id === now) box.setAttribute('aria-current', 'date');
      box.append(el('strong', displayDate(day.id)));
      box.append(note(day));
    }

    for (const event of events) {
      const card = editor ? button('', () => onEdit(event), 'cal-event') : el('div', null, 'cal-event');
      if (editor) {
        card.setAttribute('aria-label', 'Edit');
        const edit = event.seriesId ? 'Recurring event · Edit this occurrence or the entire series' : 'Edit ' + event.title;
        card.title = edit + ' · Drag to move · Ctrl or Option + drag to copy';
        if (weekly) {
          touchSources.set(card, { event, origin: { date: day.id, shift } });
          card.title += ' · Hold then drag on touch · Alt+M for move or copy';
          card.setAttribute('aria-keyshortcuts', 'Alt+M');
          card.onkeydown = (e) => {
            if (e.altKey && e.code === 'KeyM' && !e.repeat) {
              e.preventDefault();
              onDrop(event, null, patch);
            }
          };
        }
        card.setAttribute('aria-description', card.title);
        card.draggable = true;
        card.ondragstart = (e) => {
          dragged = { event, origin: { date: day.id, shift } };
          e.dataTransfer.effectAllowed = 'copyMove';
          e.dataTransfer.setData('application/x-gsis-calendar-event', event.id);
        };
        card.ondragend = finishDrag;
      }
      const progress =
        event.start === event.end
          ? ''
          : 1 + daysBetween(event.start, day.id) + '/' + (1 + daysBetween(event.start, event.end));
      const details = [time(event), event.venue, progress].filter(Boolean);
      const heading = weekly
        ? el('small', [event.lane, shiftLabel(current, event), ...details].filter(Boolean).join(' · '))
        : card;
      if (!event.hidden && event.audience === 'Staff and parents') {
        const pg = el('span', 'PG', 'cal-pg');
        pg.title = 'Included in Parent view';
        pg.setAttribute('aria-label', pg.title);
        heading.prepend(pg);
        if (editor) card.setAttribute('aria-description', card.title + ' · ' + pg.title);
      }
      if (weekly) card.append(heading);
      if (editor && event.hidden) card.append(el('small', 'Hidden from publication'));
      card.append(el(weekly ? 'span' : 'b', format.label(event)));
      format.event(card, event);
      if (needle && eventMatches(event, needle)) card.classList.add('cal-found-event');
      if (!weekly && details.length) card.append(el('small', details.join(' · ')));
      box.append(card);
    }
    if (add) box.append(add);
    return box;
  }
  if (weekly) {
    const weeks = [];
    for (let start = monday(year + '-01-01'); start <= year + '-12-31'; start = plusDays(start, 7)) {
      const dates = weekdays.map((_, i) => plusDays(start, i));
      if (datesFound && !dates.some(date => datesFound.has(date))) continue;
      const term = dates.map((date) => days.get(date)).find((d) => d?.term);
      weeks.push({
        id: start,
        dates,
        label: term ? term.term + '\n' + term.week : displayDate(start) + ' – ' + displayDate(dates[6]),
      });
    }
    render('Weekly calendar', weeks, [
      ['label', year],
      ...weekdays.map((label, i) => [
        label,
        label,
        (week) => {
          const day = days.get(week.dates[i]);
          return day ? cell(day, day.events) : '';
        },
        (week) => {
          const day = days.get(week.dates[i]);
          return day
            ? [
                day.id,
                noteText(day.id),
                ...day.events.map((e) => [shiftLabel(current, e), summary(e)].filter(Boolean).join(' · ')),
              ]
                .filter(Boolean)
                .join('\n')
            : '';
        },
      ]),
    ]);
    return weeks;
  }
  const rows = matching;
  render('Events calendar', rows, [
    [
      'date',
      'Date',
      (d) => {
        const date = el('strong', displayDate(d.id));
        date.append(el('small', [d.day, d.term, d.week].filter(Boolean).join(' · '), 'cal-mobile'));
        return meta(date);
      },
      (d) => d.id,
    ],
    ['term', 'Term', (d) => meta(d.term)],
    ['week', 'Week', (d) => meta(d.week)],
    ['day', 'Weekday', (d) => meta(d.day)],
    [
      'notes',
      'Day notes',
      (d) => {
        const box = el('div', null, 'cal-notes');
        box.append(note(d));
        return meta(box);
      },
      (d) => noteText(d.id),
      dayNoteHint,
    ],
    ...current.lanes.flatMap((lane, i) => {
      const config = current.shifts?.find((s) => s.lane === lane);
      const columns = config
        ? [
            ['PM_I', lane + ' · ' + config.first],
            ['PM_II', lane + ' · ' + config.second],
          ]
        : [['', lane]];
      return columns.map(([shift, label], n) => {
        const events = (d) =>
          d.events.filter(
            (e) => e.lane === lane && (!shift || e.shift === 'BOTH' || (e.shift || 'PM_I') === shift),
          );
        return [
          'lane' + i + (n ? 'b' : ''),
          label,
          (d) => cell(d, events(d), lane, shift, label),
          (d) => events(d).map(summary).join('\n'),
        ];
      });
    }),
  ]);
  return rows;
}
