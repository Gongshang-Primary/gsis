import { button, el } from './ui.js';
import { daysBetween, plusDays, today } from './suite-calendar-ui.js';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayIndex = (date) => (new Date(date).getUTCDay() + 6) % 7;
export const monday = (date) => plusDays(date, -dayIndex(date));
const displayDate = (date) => date.slice(8) + '/' + date.slice(5, 7);
const time = (event) => (event.from ? event.from + '–' + event.to : '');
const summary = (event) => [time(event), event.title, event.venue].filter(Boolean).join(' · ');

export function calendarDays(year, { terms, events }) {
  const days = new Map();
  for (let date = year + '-01-01'; date.startsWith(year); date = plusDays(date, 1)) {
    const term = terms.find((t) => t.start <= date && date <= t.end);
    const week = term && 1 + daysBetween(monday(term.start), monday(date)) / 7;
    days.set(date, {
      id: date,
      term: term?.name || '',
      week: week ? 'W' + week + (week % 2 ? ' Odd' : ' Even') : '',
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

export function calendarGrid({ board, year, current, weekly, query, editor, onAdd, onEdit, onDrop }) {
  const days = calendarDays(year, current);
  const now = today();
  let dragged;
  function cell(day, events, lane) {
    const empty = !weekly && !events.length && onAdd;
    const add = onAdd && button('+', () => onAdd(day.id, lane), 'cal-add');
    if (add) {
      add.title = (editor ? 'Add' : 'Propose') + ' · ' + day.id + (lane ? ' · ' + lane : '');
      add.setAttribute('aria-label', add.title);
    }
    const box = empty ? add : el('div', null, 'cal-cell');
    if (empty) box.classList.add('cal-empty');
    if (weekly) box.append(el('strong', displayDate(day.id)));
    if (day.id === now) box.classList.add('cal-today');
    for (const event of events) {
      const card = editor ? button('', () => onEdit(event), 'cal-event') : el('div', null, 'cal-event');
      if (editor) {
        card.setAttribute('aria-label', 'Edit');
        card.title = 'Edit ' + event.title;
        card.draggable = true;
        card.ondragstart = (e) => {
          dragged = event;
          e.dataTransfer.setData('text/plain', event.title);
        };
        card.ondragend = () => {
          dragged = null;
        };
      }
      if (weekly) card.append(el('small', event.lane));
      card.append(el('b', event.title));
      const progress =
        event.start === event.end
          ? ''
          : 1 + daysBetween(event.start, day.id) + '/' + (1 + daysBetween(event.start, event.end));
      const details = [time(event), event.venue, progress].filter(Boolean);
      if (details.length) card.append(el('small', details.join(' · ')));
      if (editor && event.notes && !weekly) card.append(el('small', event.notes, 'cal-mobile'));
      box.append(card);
    }
    if (add && !empty) box.append(add);
    if (editor) {
      box.ondragover = (e) => {
        if (!dragged) return;
        e.preventDefault();
        box.classList.add('cal-target');
      };
      box.ondragleave = () => box.classList.remove('cal-target');
      box.ondrop = (e) => {
        e.preventDefault();
        box.classList.remove('cal-target');
        if (dragged) onDrop(dragged, day.id, lane || dragged.lane);
      };
    }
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
    board.render('Weekly calendar', weeks, [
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
          return day ? [day.id, ...day.events.map(summary)].join('\n') : '';
        },
      ]),
    ]);
    return;
  }
  const rows = matchingDays(days, query);
  board.render('Events calendar', rows, [
    [
      'date',
      'Date',
      (d) => {
        const date = el('strong', displayDate(d.id), d.id === now ? 'cal-today' : '');
        date.append(el('small', [d.day, d.term, d.week].filter(Boolean).join(' · '), 'cal-mobile'));
        return date;
      },
      (d) => d.id,
    ],
    ['term', 'Term'],
    ['week', 'Week'],
    ['day', 'Weekday'],
    ...(editor
      ? [
          [
            'notes',
            'Planning notes',
            undefined,
            (d) =>
              d.events
                .map((e) => e.notes)
                .filter(Boolean)
                .join('\n'),
          ],
        ]
      : []),
    ...current.lanes.map((lane, i) => {
      const events = (d) => d.events.filter((e) => e.lane === lane);
      return ['lane' + i, lane, (d) => cell(d, events(d), lane), (d) => events(d).map(summary).join('\n')];
    }),
  ]);
  return rows;
}
