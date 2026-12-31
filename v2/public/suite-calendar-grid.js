import { calendarFormatter } from './calendar-format.js';
import { planningNote, shiftLabel } from './calendar-days.js';
import { button, el } from './ui.js';
import { daysBetween, plusDays, today } from './suite-calendar-ui.js';
import { dropLocation } from './calendar-move.js';
import { eventNotes } from './calendar-import.js';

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
  for (let date = year + '-01-01'; date.startsWith(year); date = plusDays(date, 1)) {
    const term = terms.find((t) => t.start <= date && date <= t.end);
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

export function matchingDays(days, query) {
  const text = query.trim();
  const match = text.match(/^(?:(\d{1,2})\/)?(\d{1,2})(?:\/(\d{4}))?$/);
  return [...days.values()].filter(({ id }) => {
    if (!text) return true;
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
  save,
}) {
  const days = calendarDays(year, current);
  const now = today();

  const format = calendarFormatter(current);
  const summary = (event) => [time(event), format.label(event), event.venue].filter(Boolean).join(' · ');
  const note = (d) => planningNote(current, d.id, admin ? save : null);
  const meta = (d, node) => {
    const box = el('div', null, 'cal-meta');
    box.append(node);
    format.day(box, d.id);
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
    if (!editor) return;
    const { node, records, refresh } = surface;
    const byDate = new Map(rows.map((row) => [row.id, row]));
    patch = (source, target) => {
      if (!node.isConnected) return false;
      const changed = updateEventDays(days, source, target);
      for (const date of changed) {
        const row = byDate.get(weekly ? monday(date) : date);
        if (!row) continue; // Find date can limit the Events grid.
        const tr = records.get(row);
        fields.forEach(([key, , draw, value], i) => {
          const td = tr.cells[i];
          if (weekly) {
            if (key !== weekdays[dayIndex(date)]) return;
          } else if (key !== 'editorNotes') {
            const lane = td.firstElementChild?.dataset.lane;
            if (lane !== source.lane && lane !== target.lane) return;
          }
          td.replaceChildren(draw ? draw(row) : value(row));
        });
      }
      if (node.tHead.querySelector('th.sheet-filtered, th[aria-sort]')) refresh();
      return true;
    };

    if (weekly) weeklyTouch(node, (card, destination) => {
      const { event, origin } = touchSources.get(card);
      onDrop(event, null, patch, dropLocation(event, origin, destination, false));
    });

    // Delegate to the table so the unused height below a short cell also accepts drops.
    const destination = (e) => {
      const td = e.target.closest('td');
      return td?.firstElementChild?.classList.contains('cal-cell') ? td : null;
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
    const empty = !weekly && !events.length && onAdd;
    const add = onAdd && button('+', () => onAdd(day.id, lane, shift), 'cal-add');
    if (add) {
      add.title = (editor ? 'Add' : 'Propose') + ' · ' + day.id + (label ? ' · ' + label : '');
      add.setAttribute('aria-label', add.title);
    }
    const box = el('div', null, 'cal-cell');
    if (editor || weekly) box.dataset.date = day.id;
    if (editor) {
      if (lane) box.dataset.lane = lane;
      box.dataset.shift = shift;
    }
    format.day(box, day.id, weekly ? day.events : undefined);
    if (empty) add.classList.add('cal-empty');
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
      if (weekly) {
        const heading = el('small', [event.lane, shiftLabel(current, event), ...details].filter(Boolean).join(' · '));
        if (!event.hidden && event.audience === 'Staff and parents') {
          const pg = el('span', 'PG', 'cal-pg');
          pg.title = 'Included in Parent view';
          pg.setAttribute('aria-label', pg.title);
          heading.prepend(pg);
          if (editor) card.setAttribute('aria-description', card.title + ' · ' + pg.title);
        }
        card.append(heading);
      }
      if (editor && event.hidden) card.append(el('small', 'Hidden from publication'));
      card.append(el(weekly ? 'span' : 'b', format.label(event)));
      format.event(card, event);
      if (!weekly && details.length) card.append(el('small', details.join(' · ')));
      const notes = editor && !weekly && eventNotes(event);
      if (notes) card.append(el('small', notes, 'cal-mobile'));
      if (editor && !weekly) {
        const wrap = el('div', null, 'cal-card');
        const move = button('↔', () => onDrop(event, null, patch), 'cal-move');
        move.title = 'Move or copy ' + event.title;
        move.setAttribute('aria-label', move.title);
        wrap.append(card, move);
        box.append(wrap);
      } else box.append(card);
    }
    if (add) box.append(add);
    return box;
  }
  if (weekly) {
    const weeks = [];
    for (let start = monday(year + '-01-01'); start <= year + '-12-31'; start = plusDays(start, 7)) {
      const dates = weekdays.map((_, i) => plusDays(start, i));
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
                current.dayNotes?.[day.id],
                ...day.events.map((e) => [shiftLabel(current, e), summary(e)].filter(Boolean).join(' · ')),
              ]
                .filter(Boolean)
                .join('\n')
            : '';
        },
      ]),
    ]);
    return;
  }
  const rows = matchingDays(days, query);
  render('Events calendar', rows, [
    [
      'date',
      'Date',
      (d) => {
        const date = el('strong', displayDate(d.id));
        date.append(el('small', [d.day, d.term, d.week].filter(Boolean).join(' · '), 'cal-mobile'));
        return meta(d, date);
      },
      (d) => d.id,
    ],
    ['term', 'Term', (d) => meta(d, d.term)],
    ['week', 'Week', (d) => meta(d, d.week)],
    ['day', 'Weekday', (d) => meta(d, d.day)],
    [
      'notes',
      'Planning notes',
      (d) => {
        const box = el('div', null, 'cal-notes');
        box.append(note(d));
        return meta(d, box);
      },
      (d) => current.dayNotes?.[d.id] || '',
    ],
    ...(editor && current.events.some(eventNotes)
      ? [
          [
            'editorNotes',
            'Event notes',
            undefined,
            (d) =>
              d.events
                .map(eventNotes)
                .filter(Boolean)
                .join('\n'),
          ],
        ]
      : []),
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
