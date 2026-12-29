import { calendarControls } from './suite-calendar-controls.js';
import { disconnectCalendar } from './suite-calendar-google.js';
import { button, el } from './ui.js';
import {
  today,
  plusDays,
  daysBetween,
  pick,
  dateControl,
  form,
  actions,
  confirmAction,
  panel,
} from './suite-calendar-ui.js';
import { snapshot } from './suite-calendar-policy.js';

const empty = () => ({
  events: [],
  terms: [],
  lanes: ['Day', 'Assembly', 'FTT', 'CCE / FTGP', 'In-Curriculum', 'After School', 'Evening', 'Assessments'],
});
const monday = (d) => plusDays(d, -((new Date(d).getUTCDay() + 6) % 7));
function weekOf(date, terms) {
  const term = terms.find((t) => t.start <= date && date <= t.end);
  if (!term) return '';
  const week = 1 + daysBetween(monday(term.start), monday(date)) / 7;
  return term.name + ' · W' + week + (week % 2 ? ' Odd' : ' Even');
}
const labels = {
  start: 'Date',
  end: 'Until',
  from: 'From',
  to: 'To',
  title: 'Event',
  lane: 'Category',
  venue: 'Venue',
  audience: 'Audience',
  parentText: 'Parent title',
  parentDetails: 'Parent details',
  notes: 'Planning notes',
};
const eventColumns = Object.entries(labels);
const eventOrder = (a, b) =>
  a.start.localeCompare(b.start) || a.from.localeCompare(b.from) || a.title.localeCompare(b.title);

export function mount(root, ctx) {
  const board = panel(root, ctx.user.email),
    admin = ctx.user.role === 'admin',
    editor = admin || ctx.user.role === 'power';
  let tab = 'Events',
    day = today();
  let year =
    Object.keys(ctx.data.years || {})
      .sort()
      .at(-1) || day.slice(0, 4);
  if (ctx.data.years?.[day.slice(0, 4)]) year = day.slice(0, 4);
  const selectedDate = () => (day.startsWith(year) ? day : year + '-01-01');
  const changeYear = (y) => {
    year = y;
    day = selectedDate();
    draw();
  };
  const changeDate = (d) => {
    day = d;
    year = d.slice(0, 4);
    draw();
  };
  async function save(edit, notice = 'Calendar draft saved.') {
    const next = structuredClone(ctx.data);
    next.years ??= {};
    const y = (next.years[year] ??= empty());
    edit(y);
    await ctx.save(next);
    draw();
    ctx.status(notice);
  }
  async function submitRequest(eventRequest) {
    await ctx.save({ eventRequest });
    tab = editor ? 'Submissions' : 'My submissions';
    draw();
  }
  function propose() {
    const fields = eventColumns
      .filter(([key]) => !['lane', 'audience', 'parentText', 'parentDetails'].includes(key))
      .map(([key, label]) => [
        key,
        key === 'notes' ? 'Message to calendar editors' : label,
        { start: 'date', end: 'date', from: 'time', to: 'time', notes: 'area' }[key] || 'text',
        key === 'notes' ? { maxLength: 500 } : {},
      ]);
    const input = form(
      'Propose an event',
      fields,
      { start: selectedDate(), end: selectedDate() },
      (v) => submitRequest({ action: 'submit', ...v }),
      'Submit',
    );
    input.start.onchange = () => {
      if (input.end.value < input.start.value || input.end.value === selectedDate())
        input.end.value = input.start.value;
    };
  }
  function submissions() {
    const rows = (ctx.data.requests || []).filter((r) => editor || r.by === ctx.user.email).sort(eventOrder);
    const controls = (r) => {
      if (r.status !== 'Pending') return '';
      const buttons = [];
      if (r.by === ctx.user.email)
        buttons.push(
          button('Withdraw', () =>
            confirmAction('Withdraw submission', 'Withdraw ' + r.title + '?', 'Withdraw', () =>
              submitRequest({ action: 'withdraw', id: r.id }),
            ),
          ),
        );
      if (editor) {
        buttons.push(
          button('Add to draft', () => {
            const y = r.start.slice(0, 4),
              categories = ctx.data.years?.[y]?.lanes;
            if (!categories) {
              ctx.status('Create year ' + y + ' before adding this event.');
              return;
            }
            form(
              'Add ' + r.title + ' to the ' + y + ' draft',
              [['lane', 'Category', categories]],
              { lane: categories[0] },
              ({ lane }) => submitRequest({ action: 'accept', id: r.id, lane }),
              'Add to draft',
            );
          }),
          button('Decline', () =>
            confirmAction('Decline submission', 'Decline ' + r.title + '?', 'Decline', () =>
              submitRequest({ action: 'decline', id: r.id }),
            ),
          ),
        );
      }
      return actions(...buttons);
    };
    board.render(tab, rows, [
      ['status', 'Status'],
      ['title', 'Event'],
      ['start', 'Date'],
      ['end', 'Until'],
      ['from', 'From'],
      ['to', 'To'],
      ['venue', 'Venue'],
      ['by', 'Submitted by'],
      ['notes', 'Message to editors'],
      ['actions', 'Actions', controls],
    ]);
    ctx.status(rows.filter((r) => r.status === 'Pending').length + ' pending · all years');
  }
  function yearSetup() {
    form(
      'New calendar year',
      [['year', 'Year', 'number', { min: 2000, max: 2099, required: true }]],
      { year: Number(year) + (ctx.data.years?.[year] ? 1 : 0) },
      async (v) => {
        const next = structuredClone(ctx.data);
        next.years ??= {};
        if (next.years[v.year]) throw Error('That year already exists.');
        next.years[v.year] = empty();
        await ctx.save(next);
        tab = 'Year setup';
        changeYear(v.year);
      },
      'Create year',
    );
  }
  function editEvent(current, row) {
    const fields = eventColumns.map(([k, l]) => [
      k,
      l,
      {
        start: 'date',
        end: 'date',
        from: 'time',
        to: 'time',
        notes: 'area',
        parentDetails: 'area',
        lane: current.lanes,
        audience: ['Staff', 'Staff and parents'],
      }[k] || 'text',
    ]);
    const initial = row || {
      start: selectedDate(),
      end: selectedDate(),
      lane: current.lanes[0],
      audience: 'Staff',
    };
    const inputs = form(row ? 'Edit event' : 'Add event', fields, initial, (v) =>
      save((y) => {
        const entry = { id: row?.id || crypto.randomUUID(), ...v };
        if (entry.audience === 'Staff') entry.parentDetails = '';
        if (row) y.events[y.events.findIndex((e) => e.id === row.id)] = entry;
        else y.events.push(entry);
      }),
    );
    inputs.parentDetails.maxLength = 2000;
    inputs.parentDetails.rows = 4;
    inputs.parentDetails.placeholder =
      'Optional information shown to parents and sent to the parent calendar.';
    inputs.notes.placeholder = 'For calendar editors only.';
    function audienceChanged() {
      const staff = inputs.audience.value === 'Staff';
      for (const field of [inputs.parentText, inputs.parentDetails]) field.closest('label').hidden = staff;
      inputs.parentText.required = !staff;
    }
    inputs.audience.onchange = audienceChanged;
    audienceChanged();
    inputs.start.onchange = () => {
      if (!row || inputs.end.value < inputs.start.value) inputs.end.value = inputs.start.value;
    };
    if (ctx.venues?.length) {
      const list = el('datalist');
      list.id = 'event-venues';
      for (const room of ctx.venues) list.append(new Option(room.name, room.unit));
      inputs.venue.after(list);
      inputs.venue.setAttribute('list', list.id);
    }
  }
  function term(row) {
    form(
      'School term',
      [
        ['name', 'Name'],
        ['start', 'First day', 'date'],
        ['end', 'Last day', 'date'],
      ],
      row || { start: selectedDate(), end: selectedDate() },
      (v) =>
        save((y) => {
          if (row)
            Object.assign(
              y.terms.find((t) => t.id === row.id),
              v,
            );
          else y.terms.push({ ...v, id: crypto.randomUUID() });
        }),
    );
  }
  function remove(key, row) {
    confirmAction('Delete ' + (row.name || row.title) + '?', 'This changes the draft only.', 'Delete', () =>
      save((y) => {
        y[key] = y[key].filter((e) => e.id !== row.id);
      }),
    );
  }
  function draw() {
    const years = ctx.data.years || {},
      current = years[year] || empty();
    const { terms, events, lanes } = current;
    const tabs = [
      'Events',
      'Weekly view',
      'Stats',
      'Parent view',
      ...(ctx.data.calendars ? ['Google calendars'] : []),
      editor ? 'Submissions' : 'My submissions',
      ...(editor ? ['Published'] : []),
      ...(admin ? ['Year setup'] : []),
    ];
    board.tabs.replaceChildren(
      ...tabs.map((name) =>
        button(
          name,
          () => {
            tab = name;
            draw();
          },
          tab === name ? 'primary' : '',
        ),
      ),
    );
    const tools = board.tools;
    tools.replaceChildren(
      pick('Calendar year', [...new Set([...Object.keys(years), year])].sort(), year, changeYear),
    );
    if (tab === 'Google calendars') return calendarControls({ board, ctx, year, draw });
    if (tab === 'Submissions' || tab === 'My submissions') {
      tools.replaceChildren(button('Propose event', propose));
      return submissions();
    }
    if (!editor && tab === 'Events') tools.append(button('Propose event', propose));
    if (admin) tools.append(button('New year', yearSetup));
    if (editor && years[year] && tab !== 'Published')
      tools.append(
        button('Publish year', () =>
          confirmAction(
            'Publish ' + year + '?',
            events.length + ' events will replace the published GSiS calendar for this year.',
            'Publish',
            () =>
              save((y) => {
                y.published = snapshot(y);
              }, 'Published in GSiS.'),
          ),
        ),
      );
    if (tab === 'Year setup') {
      tools.append(
        button('Add term', () => term(), 'primary'),
        button('Edit categories', () =>
          form(
            'Categories',
            [['lanes', 'One category per line', 'area', { rows: 10 }]],
            { lanes: lanes.join('\n') },
            (v) =>
              save((y) => {
                y.lanes = v.lanes
                  .split('\n')
                  .map((x) => x.trim())
                  .filter(Boolean);
              }),
          ),
        ),
      );
      board.render(
        'School terms',
        [...terms].sort((a, b) => a.start.localeCompare(b.start)),
        [
          ['name', 'Term'],
          ['start', 'First day'],
          ['end', 'Last day'],
          [
            'actions',
            'Actions',
            (r) =>
              actions(
                button('Edit', () => term(r)),
                button('Delete', () => remove('terms', r), 'danger'),
              ),
          ],
        ],
      );
      return;
    }
    if (tab === 'Stats') {
      board.render(
        'Calendar stats',
        lanes.map((lane, id) => {
          const rows = events.filter((e) => e.lane === lane);
          return {
            id,
            lane,
            total: rows.length,
            parents: rows.filter((e) => e.audience !== 'Staff').length,
            days: new Set(rows.map((e) => e.start)).size,
          };
        }),
        [
          ['lane', 'Category'],
          ['total', 'Events'],
          ['parents', 'Parent events'],
          ['days', 'Distinct start dates'],
        ],
      );
      return;
    }
    if (tab === 'Weekly view') {
      const first = monday(selectedDate());
      tools.append(
        button('‹ Week', () => changeDate(plusDays(first, -7))),
        dateControl('Week containing', selectedDate(), changeDate),
        button('Week ›', () => changeDate(plusDays(first, 7))),
        button('Today', () => changeDate(today())),
        button('Print / Save PDF', () => window.print()),
      );
      const week = Array.from({ length: 7 }, (_, i) => {
        const d = plusDays(first, i),
          y = years[d.slice(0, 4)] || empty();
        return {
          id: d,
          date: d,
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          term: weekOf(d, y.terms),
          events: y.events.filter((e) => e.start <= d && d <= e.end).sort(eventOrder),
        };
      });
      const categories = [...new Set([...lanes, ...week.flatMap((d) => d.events.map((e) => e.lane))])];
      const content = (d, lane) =>
        d.events
          .filter((e) => e.lane === lane)
          .map((e) => [e.from ? e.from + '–' + e.to : '', e.title, e.venue].filter(Boolean).join(' · '));
      board.render('Weekly calendar', week, [
        ['date', 'Date'],
        ['day', 'Day'],
        ['term', 'Term / Week'],
        ...categories.map((l, i) => [
          'lane' + i,
          l,
          (d) => {
            const list = el('div');
            for (const t of content(d, l)) list.append(el('p', t));
            return list;
          },
          (d) => content(d, l).join('\n'),
        ]),
      ]);
      return;
    }
    const parents = tab === 'Parent view',
      published = tab === 'Published';
    const rows = (published ? current.published?.events || [] : events)
      .filter((e) => !parents || e.audience === 'Staff and parents')
      .sort(eventOrder);
    const fields = eventColumns.filter(([k]) =>
      parents ? !['title', 'audience', 'notes'].includes(k) : k !== 'notes' || (editor && !published),
    );
    const options = {};
    if (editor && !parents && !published && (admin || years[year])) {
      tools.append(button('Add event', () => editEvent(current), 'primary'));
      fields.push([
        'actions',
        'Actions',
        (r) =>
          actions(
            button('Edit', () => editEvent(current, r)),
            button('Delete', () => remove('events', r), 'danger'),
          ),
      ]);
      options.hint =
        'Use YYYY-MM-DD dates and 24 hour times as text. An exact match on date, start time and title updates that event.';
      options.applyLabel = 'Save events';
      options.previewText = 'Save imported events to the calendar draft. Omitted events remain.';
      options.validate = (matrix) => matrix;
      options.onImport = (matrix) =>
        save((y) => {
          for (const row of matrix) {
            const data = Object.fromEntries(eventColumns.map(([k], i) => [k, row[i]]));
            if (data.audience === 'Staff') data.parentDetails = '';
            const matches = y.events.filter(
              (e) => e.start === data.start && e.from === data.from && e.title === data.title,
            );
            if (matches.length > 1) throw Error('Ambiguous event ' + data.title);
            if (matches.length) Object.assign(matches[0], data);
            else y.events.push({ id: crypto.randomUUID(), ...data });
          }
        });
    }
    board.render('Calendar ' + tab, rows, fields, options);
  }
  draw();
  return {
    ...board,
    refresh: draw,
    destroy() {
      disconnectCalendar();
      board.destroy();
    },
  };
}
