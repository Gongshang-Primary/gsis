import { editShifts, shiftFields, bindShift, shiftTimes, shiftLabel } from './calendar-days.js';
import { calendarSettings, tagOptions, calendarFormatter } from './calendar-format.js';
import { calendarGrid, monday } from './suite-calendar-grid.js';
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
function tagFields(current, row) {
  const choices = tagOptions(current, row?.tag);
  return choices.length > 1 ? [['tag', 'Tag', choices, { required: !row || !!row.tag }]] : [];
}
const eventOrder = (a, b) =>
  a.start.localeCompare(b.start) || a.from.localeCompare(b.from) || a.title.localeCompare(b.title);

export function mount(root, ctx) {
  const board = panel(root, ctx.user.email),
    admin = ctx.user.role === 'admin',
    editor = admin || ctx.user.role === 'power';
  if (!document.querySelector('#calendar-styles')) {
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = new URL('./suite-calendar.css', import.meta.url);
    link.id = 'calendar-styles';
    document.head.append(link);
  }
  root.classList.add('calendar-app');
  const yearBar = el('div', null, 'cal-year');
  const heading = document.querySelector('#suite-actions h1');
  if (heading) heading.after(yearBar);
  else root.prepend(yearBar);
  board.tabs.classList.add('cal-tabs');
  board.tools.classList.add('cal-tools');
  board.tools.nextElementSibling.classList.add('cal-sheet-tools');
  let query = '',
    list = false,
    totals = false,
    lastView = '';
  let tab = 'Events',
    day = today();
  let year =
    Object.keys(ctx.data.years || {})
      .sort()
      .at(-1) || day.slice(0, 4);
  if (ctx.data.years?.[day.slice(0, 4)]) year = day.slice(0, 4);
  const selectedDate = () => (day.startsWith(year) ? day : year + '-01-01');
  const changeYear = (y) => {
    query = '';
    year = y;
    day = selectedDate();
    draw();
  };
  const changeDate = (d) => {
    if (!/^20\d\d-/.test(d)) return ctx.status('Choose a date from 2000 to 2099.');
    day = d;
    year = d.slice(0, 4);
    draw(true);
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
  function propose(date = selectedDate()) {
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
      { start: date, end: date },
      (v) => submitRequest({ action: 'submit', ...v }),
      'Submit',
    );
    input.start.onchange = () => {
      if (input.end.value < input.start.value || input.end.value === date)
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
            const selected = ctx.data.years[y];
            const inputs = form(
              'Add ' + r.title + ' to the ' + y + ' draft',
              [['lane', 'Category', categories], ...shiftFields(selected), ...tagFields(selected)],
              { lane: categories[0] },
              (values) => submitRequest({ action: 'accept', id: r.id, ...values }),
              'Add to draft',
            );
            bindShift(inputs, selected);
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
  function editEvent(current, row, date = selectedDate(), lane = current.lanes[0], shift) {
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
    fields.splice(
      fields.findIndex(([k]) => k === 'lane') + 1,
      0,
      ...shiftFields(current),
      ...tagFields(current, row),
    );
    const initial = row || {
      shift,
      start: date,
      end: date,
      lane,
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
    bindShift(inputs, current, initial.shift, !!row);
    inputs.title.closest('dialog').classList.add('cal-editor');
    if (row) {
      const del = button(
        'Delete',
        () => {
          inputs.title.closest('dialog').close();
          remove('events', row);
        },
        'danger',
      );
      inputs.title.closest('form').querySelector('.buttons').prepend(del);
    }
    inputs.parentDetails.maxLength = 2000;
    inputs.parentDetails.rows = 4;
    inputs.parentDetails.placeholder = 'Shown on the parent calendar.';
    inputs.notes.placeholder = 'Editors only.';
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
  function relocate(event, date, lane, shift = event.shift) {
    const current = ctx.data.years[year];
    const end = plusDays(date, daysBetween(event.start, event.end));
    if (!end.startsWith(year)) return ctx.status('Choose a date within this year.');
    const inputs = form(
      event.title,
      [
        ['action', 'Action', ['Move', 'Copy']],
        ['date', 'Date', 'date'],
        ['lane', 'Category', current.lanes],
        ...shiftFields(current),
      ],
      { date, lane },
      (v) =>
        save((y) => {
          const source = y.events.find((e) => e.id === event.id);
          const target = {
            ...source,
            start: v.date,
            end: plusDays(v.date, daysBetween(event.start, event.end)),
            lane: v.lane,
            shift: v.shift || '',
          };
          const oldTimes = shiftTimes(y, source.lane, source.start, source.shift);
          const times = shiftTimes(y, target.lane, target.start, target.shift);
          if (times.from && source.from === oldTimes.from && source.to === oldTimes.to)
            Object.assign(target, times);
          if (v.action === 'Copy') y.events.push({ ...target, id: crypto.randomUUID() });
          else Object.assign(source, target);
        }),
    );
    bindShift(inputs, current, shift);
  }
  function parentPublishing(events) {
    board.render('Parent publishing', [...events].sort(eventOrder), [
      ['start', 'Date'],
      ['title', 'Staff event'],
      [
        'audience',
        'Clone to parent',
        (e) => {
          const active = e.audience === 'Staff and parents';
          return button(
            active ? 'Yes' : 'No',
            () => {
              form(
                'Parent event',
                [
                  ['audience', 'Audience', ['Staff', 'Staff and parents']],
                  ['parentText', 'Parent title'],
                  ['parentDetails', 'Parent details', 'area', { maxLength: 2000, rows: 4 }],
                ],
                {
                  ...e,
                  audience: 'Staff and parents',
                  parentText: e.parentText || '',
                },
                (v) =>
                  save((y) => {
                    const entry = y.events.find((item) => item.id === e.id);
                    if (v.audience === 'Staff') v.parentText = v.parentDetails = '';
                    Object.assign(entry, v);
                  }),
              );
            },
            active ? 'primary' : '',
          );
        },
      ],
      ['parentText', 'Parent title'],
      ['parentDetails', 'Parent details'],
    ]);
  }
  function draw(jump = false, reviewTarget) {
    const years = ctx.data.years || {},
      current = years[year] || empty();
    const { terms, events, lanes } = current;
    const viewKey = [year, tab, list].join('/');
    const prev = root.querySelector('.sheet-scroll');
    const top = !jump && lastView === viewKey ? prev?.scrollTop : undefined;
    const left = prev?.scrollLeft ?? 0;
    lastView = viewKey;
    root.dataset.view = tab === 'Events' && !list ? 'days' : tab === 'Weekly view' ? 'weeks' : 'list';
    const tabs = [
      'Events',
      'Weekly view',
      'Stats',
      'Glossary',
      ...(editor ? ['Parent publishing'] : []),
      'Parent view',
      ...(ctx.data.calendars ? ['Google calendars'] : []),
      editor ? 'Submissions' : 'My submissions',
      ...(editor ? ['Published'] : []),
      ...(admin ? ['Year setup', 'Conditional Formatting'] : []),
    ];
    const tabScroll = board.tabs.scrollLeft;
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
    board.tabs.scrollLeft = tabScroll;
    const active = board.tabs.querySelector('.primary');
    if (active) {
      active.setAttribute('aria-current', 'page');
      const selectedRect = active.getBoundingClientRect(),
        tabsRect = board.tabs.getBoundingClientRect();
      if (selectedRect.left < tabsRect.left || selectedRect.right > tabsRect.right)
        board.tabs.scrollLeft += selectedRect.left - tabsRect.left;
    }
    const tools = board.tools;
    tools.replaceChildren();
    yearBar.replaceChildren(
      pick('Calendar year', [...new Set([...Object.keys(years), year])].sort().reverse(), year, changeYear),
    );
    if (admin) yearBar.append(button('New year', yearSetup));
    if (editor && years[year]) {
      const published = current.published;
      const changed = !published || JSON.stringify(snapshot(current)) !== JSON.stringify(published);
      yearBar.append(el('small', changed ? 'Draft' : 'Published', changed ? 'cal-draft' : 'selected'));
    }
    if (editor && years[year] && tab !== 'Published')
      yearBar.append(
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
    if (tab === 'Google calendars') return calendarControls({ board, ctx, year, draw, reviewTarget });
    if (admin && ctx.data.calendars && current.published) {
      for (const [label, target] of [
        ['Sync staff', 'school'],
        ['Sync parent', 'parent'],
      ]) {
        const sync = button(label, () => {
          tab = 'Google calendars';
          draw(false, target);
        });
        sync.title = 'Review published events before syncing';
        yearBar.append(sync);
      }
    }
    if (tab === 'Submissions' || tab === 'My submissions') {
      tools.append(button('Propose event', () => propose()));
      return submissions();
    }
    if (tab === 'Glossary' || tab === 'Conditional Formatting')
      return calendarSettings({ board, year, current, admin, save, tab, ctx });
    if (tab === 'Parent publishing') return parentPublishing(events);
    if (tab === 'Year setup') {
      tools.append(
        button('Add term', () => term(), 'primary'),
        button('Split shifts', () => editShifts(current, save)),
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
      tools.append(
        button(totals ? 'Event frequency' : 'Category totals', () => {
          totals = !totals;
          draw();
        }),
      );
      if (!totals) {
        const groups = new Map();
        for (const event of [...events].sort(eventOrder)) {
          const id = event.title.trim().replace(/\s+/g, ' ').toLowerCase();
          if (!groups.has(id))
            groups.set(id, {
              id,
              title: event.title,
              first: event.start,
              count: 0,
              lanes: new Set(),
            });
          const row = groups.get(id);
          row.count++;
          row.last = event.start;
          row.lanes.add(event.lane);
        }
        board.render(
          'Event frequency',
          [...groups.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title)),
          [
            ['title', 'Event'],
            ['count', 'Count'],
            ['first', 'First'],
            ['last', 'Last'],
            ['lanes', 'Categories', undefined, (r) => [...r.lanes].join(', ')],
          ],
        );
        return;
      }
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
    const canEdit = editor && (admin || !!years[year]);
    let filteredDate;
    if (tab === 'Events') {
      if (!editor) tools.append(button('Propose event', () => propose(filteredDate), 'primary'));
      if (canEdit) tools.append(button('Add event', () => editEvent(current, null, filteredDate), 'primary'));
      tools.append(
        button(list ? 'Grid' : 'List', () => {
          list = !list;
          draw();
        }),
      );
    }
    if (tab === 'Weekly view' || (tab === 'Events' && !list)) {
      const weekly = tab === 'Weekly view';
      const search = el('input'),
        count = el('small');
      search.type = 'search';
      search.placeholder = 'Find date';
      search.setAttribute('aria-label', 'Find date');
      search.title = 'DD/MM, MM/YYYY or DD/MM/YYYY';
      search.value = query;
      const render = (top) => {
        const rows = calendarGrid({
          board,
          year,
          current: { ...current, events: [...events].sort(eventOrder) },
          weekly,
          query,
          editor: canEdit,
          admin,
          save,
          onAdd: canEdit
            ? (date, lane, shift) => editEvent(current, null, date, lane, shift)
            : !editor
              ? propose
              : null,
          onEdit: (row) => editEvent(current, row),
          onDrop: relocate,
        });
        if (!weekly) filteredDate = query && rows.length ? rows[0].id : undefined;
        if (!weekly) count.textContent = query ? rows.length + (rows.length === 1 ? ' day' : ' days') : '';
        const scroller = root.querySelector('.sheet-scroll');
        const key = weekly ? monday(selectedDate()) : selectedDate();
        const target = scroller.querySelector('[data-row="' + key + '"]');
        const offset = target
          ? target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
          : 0;
        scroller.scrollTop = top ?? Math.max(0, offset - 58);
        if (top === undefined) scroller.scrollLeft = 0;
      };
      if (weekly) {
        tools.append(
          button('‹ Week', () => changeDate(plusDays(monday(selectedDate()), -7))),
          dateControl('Week containing', selectedDate(), changeDate),
          button('Week ›', () => changeDate(plusDays(monday(selectedDate()), 7))),
          button('Print / Save PDF', () => window.print()),
        );
      } else {
        search.oninput = () => {
          query = search.value;
          render(query ? 0 : undefined);
        };
        tools.append(
          search,
          button('Clear', () => {
            search.value = '';
            search.oninput();
            search.focus();
          }),
          count,
        );
      }
      tools.append(
        button('Today', () => {
          query = '';
          changeDate(today());
        }),
      );
      render(top);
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
    const display = published ? current.published || empty() : current;
    const columns = [...eventColumns];
    if (!parents) {
      const formatter = calendarFormatter(display);
      const index = fields.findIndex(([k]) => k === 'title');
      fields[index] = [
        'title',
        labels.title,
        (event) => {
          const node = el('span', event.title);
          formatter.event(node, event);
          return node;
        },
      ];
      if (display.glossary?.length || rows.some((e) => e.tag)) columns.push(['tag', 'Tag']);
      if (display.shifts?.length) columns.push(['shift', 'Shift', undefined, (e) => shiftLabel(display, e)]);
      fields.push(...columns.slice(eventColumns.length));
    }
    const options = {};
    if (editor && !parents && !published && (admin || years[year])) {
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
            const data = Object.fromEntries(columns.map(([k], i) => [k, row[i]]));
            if (data.shift) {
              const value = data.shift;
              data.shift = ['PM_I', 'PM_II', 'BOTH'].find(
                (shift) => shiftLabel(y, { lane: data.lane, shift }) === value,
              );
              if (!data.shift)
                throw Error('Unknown shift for ' + data.title + '. Use the configured shift label.');
            }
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
  // The sheet measures and fixes its column widths on first render.
  const styles = document.querySelector('#calendar-styles');
  const start = () => {
    if (board.tabs.isConnected) draw();
  };
  if (styles.sheet) start();
  else {
    styles.addEventListener('load', start, { once: true });
    styles.addEventListener('error', start, { once: true });
  }
  return {
    ...board,
    refresh: draw,
    destroy() {
      root.classList.remove('calendar-app');
      delete root.dataset.view;
      yearBar.remove();
      disconnectCalendar();
      board.destroy();
    },
  };
}
