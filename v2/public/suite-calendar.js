import { venuePicker } from './calendar-venues.js';
import { slotFor } from './calendar-schedule.js';
import { editCategories } from './calendar-categories.js';
import { editSchedule } from './calendar-schedule-ui.js';
import { calendarDraft } from './calendar-draft.js';
import { importYear, importRange, workbookEvent, eventNotes, editedNotes } from './calendar-import.js';
import { editShifts, shiftFields, bindShift, shiftLabel } from './calendar-days.js';
import { calendarSettings, tagOptions, calendarFormatter } from './calendar-format.js';
import { adjacentWeek, calendarGrid, eventOrder, monday } from './suite-calendar-grid.js';
import { relocatedEvent } from './calendar-move.js';
import { calendarControls } from './suite-calendar-controls.js';
import { button, el } from './ui.js';
import {
  today,
  pick,
  weekControl,
  form,
  actions,
  confirmAction,
  panel,
} from './suite-calendar-ui.js';
import { publicationActions } from './calendar-publications.js';
import { editOccurrences } from './calendar-series.js';
import { repeatEditor, scopes } from './calendar-series-ui.js';
import { termIssue } from './suite-calendar-policy.js';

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

function repeatLabel(row) {
  const rule = row.recurrence;
  if (!rule) return 'Does not repeat';
  const days = rule.weekdays?.map(day => ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][day - 1]).join(', ');
  const unit = rule.frequency === 'daily' ? 'day' : 'week';
  return 'Every ' + rule.interval + ' ' + unit + (rule.interval > 1 ? 's' : '') +
    (days ? ' on ' + days : '') + (rule.until ? ' until ' + rule.until : ' · ' + rule.count + ' occurrences');
}

function proposalReview(row, year) {
  const summary = el('dl',null,'cal-proposal-review');
  const line = (name, value) => {
    if (value) summary.append(el('dt',name),el('dd',value));
  };
  line('Date',row.start===row.end ? row.start : row.start+' to '+row.end);
  line('Time',row.from ? row.from+' to '+row.to : 'All day');
  line('Repeat',repeatLabel(row));
  line('Venue',row.venue);
  line('Suggested tag',row.tag);
  line('Suggested category',row.lane);
  if (row.shift) line('Suggested shift',row.shift==='BOTH' ? 'Both shifts' :
    row.shift==='PM_II' ? 'Second shift' : 'First shift');
  line('Audience',row.audience || 'Staff');
  if (row.audience==='Staff and parents') {
    line('Parent title',row.parentText);
    line('Parent details',row.parentDetails);
  }
  const hidden = row.hidden ?? !year.published;
  line('Visibility',(hidden ? 'Hidden from general staff' : 'Included in the next publication') +
    (row.hidden===undefined ? ' (default, no submitted choice)' : ''));
  line('Notes',row.description);
  line('Message to editors',row.notes);
  return summary;
}

function calendarMenu(root, fallback, select) {
  const crumbs = document.querySelector('header .crumbs');
  const path = crumbs?.querySelector('#path');
  const current = el('span', null, 'cal-current');
  const drawer = el('dialog', null, 'cal-drawer');
  drawer.id = 'drawer';
  drawer.setAttribute('aria-label', 'Calendar menu');
  const title = el('div', 'Calendar', 'drawer-head');
  const close = button('×', () => drawer.close());
  close.setAttribute('aria-label', 'Close menu');
  title.append(close);
  const nav = el('nav');
  nav.setAttribute('aria-label', 'Calendar views');
  drawer.append(title, nav);
  const open = button('☰', () => {
    root.append(drawer);
    open.setAttribute('aria-controls', drawer.id);
    drawer.showModal();
    open.setAttribute('aria-expanded', 'true');
    nav.querySelector('[aria-current]')?.focus();
  });
  open.id = 'menu';
  open.classList.add('cal-menu-button');
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-label', 'Open Calendar menu');
  open.title = 'Open Calendar menu';
  (crumbs || fallback).prepend(open);
  (path || fallback).append(current);
  drawer.onclose = () => {
    if (drawer.open) return;
    drawer.remove();
    open.removeAttribute('aria-controls');
    open.setAttribute('aria-expanded', 'false');
    if (open.isConnected) open.focus({ preventScroll: true });
  };
  drawer.onclick = (event) => {
    if (event.target !== drawer) return;
    const box = drawer.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) drawer.close();
  };
  return {
    render(tabs, active) {
      current.textContent = (path ? ' › ' : '') + active;
      current.title = active;
      const focus = nav.contains(document.activeElement) && document.activeElement.textContent;
      const items = tabs.map(name => {
        const item = button(name, () => {
          drawer.close();
          select(name);
        });
        if (active === name) item.setAttribute('aria-current', 'page');
        return item;
      });
      nav.replaceChildren(...items);
      if (focus) (items.find(item => item.textContent === focus) || close).focus();
    },
    destroy() {
      if (drawer.open) drawer.close();
      drawer.remove();
      open.remove();
      current.remove();
    },
  };
}

export function mount(root, ctx) {
  const board = panel(root, ctx.user.email),
    admin = ctx.user.role === 'admin',
    editor = admin || ctx.user.role === 'power',
    parentEditor = editor || ctx.user.role === 'parent-cal',
    canPropose = ctx.user.role === 'user';
  if (!document.querySelector('#calendar-styles')) {
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = new URL('./suite-calendar.css', import.meta.url);
    link.id = 'calendar-styles';
    document.head.append(link);
  }
  root.classList.add('calendar-app');
  const yearBar = el('div', null, 'cal-year');
  const publicationBar = el('div', null, 'cal-publications');
  const heading = document.querySelector('#suite-actions h1');
  if (heading) heading.after(yearBar);
  else root.prepend(yearBar);
  if (editor) {
    if (heading) heading.parentElement.append(publicationBar);
    else yearBar.after(publicationBar);
  }
  const yearNotice = el('div', null, 'cf-notice');
  yearNotice.setAttribute('role', 'status');
  board.tabs.after(yearNotice);
  const menu = calendarMenu(root, board.tabs, name => {
    tab = name;
    draw();
  });
  board.tools.classList.add('cal-tools');
  board.tools.nextElementSibling.classList.add('cal-sheet-tools');
  let query = '',
    list = false,
    totals = false,
    lastView = '';
  let tab = 'Weekly view',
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
    query = '';
    day = d;
    year = d.slice(0, 4);
    draw(true);
  };
  const draft = ctx.calendarDraft ??= calendarDraft(ctx, () => sessionStorage, ctx.status);
  if (draft.restoredYear) year = draft.restoredYear;
  let committing = false;
  async function commit() {
    if (!draft.dirty || committing) return;
    committing = true;
    root.inert = yearBar.inert = publicationBar.inert = true;
    ctx.status('Saving calendar…');
    try {
      await ctx.save(ctx.data);
      if (draft.dirty) draft.clear();
      draw();
    } catch (e) {
      ctx.status(e.message);
      const alert = yearBar.querySelector('.cal-save-error');
      if (alert) alert.textContent = e.message;
    } finally {
      committing = false;
      root.inert = yearBar.inert = publicationBar.inert = false;
    }
  }
  function renderDraftActions(pending = false) {
    if (!parentEditor) return;
    const controls = el('div', null, 'cal-local');
    const label = el('small', draft.dirty || pending
      ? 'Unsaved · ' + (pending ? year : draft.changedYears.join(', '))
      : 'No unsaved edits');
    label.setAttribute('role', 'status');
    const submit = button('Save', commit, 'primary');
    submit.disabled = !draft.dirty && !pending;
    controls.append(label, submit);
    if (draft.dirty || pending) {
      controls.append(button('Discard', () => confirmAction(
        'Discard local changes?',
        'Reload the shared calendar and discard unsaved changes for ' + draft.changedYears.join(', ') + '.',
        'Discard changes',
        async () => {
          await ctx.discardCalendar();
          if (!ctx.data.years?.[year]) changeYear(Object.keys(ctx.data.years || {}).sort().at(-1) || today().slice(0, 4));
        },
      )));
      let issue = '';
      for (const changed of draft.changedYears) {
        const terms = ctx.data.years[changed]?.terms || [];
        const problem = terms.map(term=>termIssue(changed,terms,term)).find(Boolean);
        if (problem) {
          issue = 'Check Year setup for '+changed+'. '+problem;
          submit.disabled = true;
          break;
        }
      }
      const alert = el('small', [draft.warning,issue].filter(Boolean).join(' '), 'cal-save-error');
      alert.setAttribute('role', 'alert');
      controls.append(alert);
    }
    yearBar.prepend(controls);
  }
  const noteEditor = {
    get: (date) => ctx.data.years?.[year]?.dayNotes?.[date] || '',
    pending(changed) {
      // Enable Save before pointer-down. Replacing it on blur loses the click.
      const actions = yearBar.querySelector('.cal-local');
      const enabled = !actions.querySelector('button').disabled;
      if (draft.dirty || enabled === changed) return;
      actions.remove();
      renderDraftActions(changed);
    },
    stage(date, original, next) {
      if (committing) throw Error('Wait for Save to finish.');
      const prior = ctx.data.years?.[year] ?? empty();
      if ((prior.dayNotes?.[date] || '') !== original)
        throw Error('This note changed. Copy your text, press Escape and review the latest note.');
      const dayNotes = { ...prior.dayNotes };
      if (next) dayNotes[date] = next;
      else delete dayNotes[date];
      draft.stage(year, { ...prior, dayNotes });
      yearBar.querySelector('.cal-local [role=status]').textContent = 'Unsaved · ' + draft.changedYears.join(', ');
      renderPublicationActions();
      ctx.status('Local changes only. Select Save to share the draft.');
    },
  };
  async function save(edit, notice, patch) {
    if (committing) throw Error('Wait for Save to finish.');
    const prior = ctx.data.years?.[year] ?? empty();
    // A drop replaces one event. The untouched rows and settings are immutable.
    const entry = patch ? { ...prior, events: prior.events.slice() } : structuredClone(prior);
    edit(entry);
    draft.stage(year, entry);
    let updated = false;
    try { updated = patch?.(entry); } catch { /* A stale cell can be rebuilt from the staged year. */ }
    if (updated) renderYearBar();
    else draw();
    ctx.status((patch && notice ? notice + ' ' : '') + 'Local changes only. Select Save to share the draft.');
  }
  async function submitRequest(eventRequest) {
    await ctx.save({ eventRequest });
    tab = editor ? 'Submissions' : 'My submissions';
    draw();
  }
  function propose(date, lane, shift) {
    editEvent(ctx.data.years?.[year] || empty(), null, date, lane, shift, true);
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
            const missingCategory = r.lane && !categories.includes(r.lane);
            const choices = missingCategory ? [['','Choose a replacement…'], ...categories] : categories;
            const inputs = form(
              'Add ' + r.title + ' to the ' + y + ' draft',
              [['lane', 'Category', choices, { required: true }], ...shiftFields(selected), ...tagFields(selected)],
              { lane: missingCategory ? '' : r.lane || categories[0], tag: r.tag },
              (values) => {
                // The draft may no longer have a suggested tag or split shift.
                if (r.tag && !inputs.tag) values.tag = '';
                if (r.shift && !inputs.shift) values.shift = '';
                return submitRequest({ action: 'accept', id: r.id, ...values });
              },
              'Add to draft',
            );
            const review = proposalReview(r,selected);
            inputs.lane.closest('label').before(review);
            if (missingCategory)
              review.after(el('p',r.lane+' is no longer in the draft. Choose a replacement category.','hint'));
            bindShift(inputs, selected, r.shift);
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
      ['lane', 'Category'],
      ['shift', 'Shift'],
      ['tag', 'Tag'],
      ['description', 'Notes'],
      ['audience', 'Audience'],
      ['parentText', 'Parent title'],
      ['parentDetails', 'Parent details'],
      ['hidden', 'Hidden', r => r.hidden===undefined ? 'Not specified' : r.hidden ? 'Yes' : 'No'],
      ['repeat', 'Repeat', repeatLabel],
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
        if (ctx.data.years?.[v.year]) throw Error('That year already exists.');
        draft.stage(v.year, empty());
        tab = 'Year setup';
        changeYear(v.year);
      },
      'Create year',
    );
  }
  function editEvent(current, row, date = selectedDate(), lane = current.lanes[0], shift, suggestion = false) {
    // Old editor notes were private. Only an explicit description goes to Google.
    const columns = eventColumns.filter(([key]) => key !== 'notes');
    columns.push(['description', 'Notes']);
    if (row && eventNotes(row)) columns.push(['notes', 'Private notes from earlier versions']);
    const fields = columns.map(([k, l]) => [
      k,
      k === 'title' ? 'Event name' : l,
      {
        start: 'date',
        end: 'date',
        from: 'time',
        to: 'time',
        notes: 'area',
        description: 'area',
        parentDetails: 'area',
        lane: current.lanes,
        audience: ['Staff', 'Staff and parents'],
      }[k] || 'text',
    ]);
    fields.splice(
      fields.findIndex(([k]) => k === 'lane') + 1,
      0,
      ...shiftFields(current),
    );
    const tags = tagOptions(current, row?.tag);
    fields.splice(fields.findIndex(([key]) => key === 'title'), 0,
      ['tag', 'Tag', tags, { required: tags.length > 1 && (!row || !!row.tag), disabled: tags.length === 1 }]);
    const initial = row ? { ...row, notes: eventNotes(row) } : {
      shift,
      start: date,
      end: date,
      lane,
      audience: 'Staff',
      // Ordinary staff receive published snapshots, never a published
      // field. A missing year and a withheld one both start hidden.
      hidden: editor ? !current.published : !ctx.data.years?.[year],
    };
    fields.push(['hidden', 'Keep hidden from general staff? Usually used for tentative planning.', 'checkbox']);
    const inputs = form(
      suggestion ? 'Propose an event' : row ? 'Edit event' : 'Add event', fields, initial,
      (v) => {
        // A pasted display label already includes the selected tag.
        const prefix = v.tag && '[' + v.tag + ']';
        if (prefix && v.title.startsWith(prefix)) v.title = v.title.slice(prefix.length).trimStart();
        if (!v.tag && !row?.tag) delete v.tag;
        if (suggestion) {
          if (!v.shift) delete v.shift;
          if (v.audience === 'Staff') v.parentText = v.parentDetails = '';
          return submitRequest({ action: 'submit', ...v, recurrence: repeat.read() });
        }
        return save((y) => {
          // Do not unhide other occurrences when editing a visible series member.
          if (!v.hidden && !row?.hidden) delete v.hidden;
          if (inputs.notes) v.notes = editedNotes(row, v.notes);
          else v.notes = row?.notes ?? '';
          if (!v.description && row?.description === undefined) delete v.description;
          const next = editOccurrences(y.events, year, row, v, repeat.read());
          const originals = new Map(y.events.map(event => [event.id, event]));
          for (const event of next) {
            const original = originals.get(event.id);
            if (original?.start === event.start && original.lane === event.lane) continue;
            if (slotFor(y, event.lane, event.start) === false)
              throw Error(event.lane + ' is unavailable on ' + event.start + '. Choose an allowed weekday or check Year setup.');
          }
          y.events = next;
        });
      },
      suggestion ? 'Submit' : 'Apply changes',
    );
    const repeat = repeatEditor(inputs, current.events, year, row);
    bindShift(inputs, current, initial.shift, !!row);
    inputs.hidden.closest('label').classList.add('cal-hide-event');
    inputs.tag.closest('label').classList.add('cal-event-tag');
    inputs.title.closest('label').classList.add('cal-event-title');
    const titleField = el('div', null, 'cal-title-field');
    const tagPrefix = el('span', null, 'cal-prefix');
    tagPrefix.setAttribute('aria-hidden', 'true');
    inputs.title.before(titleField);
    titleField.append(tagPrefix, inputs.title);
    inputs.title.setAttribute('aria-label', 'Event name');
    function showPrefix() {
      const tag = inputs.tag.value;
      tagPrefix.hidden = !tag;
      tagPrefix.textContent = tag ? '[' + tag + ']' : '';
      inputs.title.setAttribute('aria-description', tag ? 'Tagged ' + tag : '');
    }
    inputs.tag.addEventListener('change', showPrefix);
    showPrefix();
    let manualTime = !!row;
    for (const field of [inputs.from, inputs.to])
      field.addEventListener('input', () => { manualTime = true; });
    function suggestTimes() {
      if (manualTime || (inputs.shift?.value && inputs.from.value)) return;
      const slot = slotFor(current, inputs.lane.value, inputs.start.value);
      inputs.from.value = slot?.from || '';
      inputs.to.value = slot?.to || '';
    }
    inputs.start.addEventListener('change', suggestTimes);
    inputs.lane.addEventListener('change', suggestTimes);
    inputs.shift?.addEventListener('change', suggestTimes);
    suggestTimes();
    inputs.title.closest('dialog').classList.add('cal-editor');
    inputs.title.required = true;
    inputs.title.maxLength = 200;
    inputs.venue.maxLength = 160;
    inputs.parentText.maxLength = 500;
    inputs.description.maxLength = 2000;
    inputs.description.placeholder = "Text here will be sync to Google Calendar's event description";
    if (inputs.notes) inputs.notes.maxLength = 2000;
    if (row) {
      const audit = el('div', null, 'cal-attribution');
      audit.append(
        el('small', 'Created by ' + (row.createdBy || 'Not recorded')),
        el('small', 'Last edited by ' + (row.lastEditedBy || 'Not recorded')),
      );
      inputs.title.closest('dialog').querySelector('h2').after(audit);
      const del = button(
        'Delete',
        () => remove('events', row, repeat.scope.value, inputs.title.closest('dialog')),
        'danger',
      );
      inputs.title.closest('form').querySelector('.buttons').prepend(del);
    }
    inputs.parentDetails.maxLength = 2000;
    inputs.parentDetails.rows = 4;
    inputs.parentDetails.placeholder = 'Shown on the parent calendar.';
    function audienceChanged() {
      const staff = inputs.audience.value === 'Staff';
      for (const field of [inputs.parentText, inputs.parentDetails]) field.closest('label').hidden = staff;
      inputs.parentText.required = !staff;
    }
    inputs.audience.onchange = audienceChanged;
    audienceChanged();
    venuePicker(inputs.venue, ctx.venues);
  }
  function term(row) {
    const dates = {required:true,min:year+'-01-01',max:year+'-12-31'};
    form(
      'School term',
      [
        ['name', 'Name', 'text', {required:true,maxLength:40}],
        ['start', 'First day', 'date', dates],
        ['end', 'Last day', 'date', dates],
        ['weekZero', 'First week is week zero', 'checkbox'],
      ],
      row || { start: selectedDate(), end: selectedDate() },
      (v) =>
        save((y) => {
          const term = row ? y.terms.find(t=>t.id===row.id) : {id:crypto.randomUUID()};
          if (!term) throw Error('Reopen this term before editing.');
          if (!row) y.terms.push(term);
          Object.assign(term,v);
          const issue = termIssue(year,y.terms,term);
          if (issue) throw Error(issue);
        }),
      'Apply changes',
    );
  }
  function remove(key, row, scope = 'one', formDialog) {
    // Keep the open form and its unsaved fields under the confirmation.
    async function stageRemoval(edit) {
      await save(edit);
      formDialog?.close();
    }
    if (key === 'events' && row.seriesId) {
      const count = ctx.data.years[year].events.filter((e) => e.seriesId === row.seriesId).length;
      form(
        'Delete ' + row.title + '?',
        [['scope', 'Delete', scopes.map(([id, label]) => [id, id === 'all' ? label + ' (' + count + ')' : label])]],
        { scope },
        (v) => stageRemoval((y) => {
          y.events = y.events.filter((e) => v.scope === 'all' ? e.seriesId !== row.seriesId : e.id !== row.id);
        }),
        'Delete',
      );
      return;
    }
    confirmAction('Delete ' + (row.name || row.title) + '?', 'This changes the draft only.', 'Delete', () =>
      stageRemoval((y) => {
        y[key] = y[key].filter((e) => e.id !== row.id);
      }),
    );
  }
  function relocate(event, destination, patch, proposed) {
    const current = ctx.data.years[year];
    async function apply(values) {
      const latest = ctx.data.years[year];
      const source = latest.events.find((e) => e.id === event.id);
      if (!source || JSON.stringify(source) !== JSON.stringify(event))
        throw Error('This event changed. Reopen it and try again.');
      const target = relocatedEvent(latest, source, values);
      if (!target) return;
      const copy = target.id !== source.id;
      await save(
        (y) => {
          if (copy) y.events.push(target);
          else y.events[y.events.findIndex((e) => e.id === source.id)] = target;
        },
        (copy ? 'Copied' : 'Moved') + ' to ' + target.start + ' · ' + target.lane + '.',
        () => patch?.(source, target),
      );
    }
    if (destination) return apply(destination).catch((error) => ctx.status(error.message));
    const inputs = form(
      'Move or copy ' + event.title,
      [
        ['action', 'Action', ['Move', 'Copy']],
        ['date', 'Date', 'date', { required: true, min: year + '-01-01', max: year + '-12-31' }],
        ['lane', 'Category', current.lanes],
        ...shiftFields(current),
      ],
      proposed || { action: 'Move', date: event.start, lane: event.lane },
      apply,
      'Apply',
    );
    bindShift(inputs, current, event.shift);
  }
  function parentPublishing(events) {
    board.render('Parent publishing', [...events].sort(eventOrder), [
      ['start', 'Date'],
      ['title', 'Staff event'],
      [
        'audience',
        'Clone to parent',
        (e) => {
          if (e.hidden) return el('small', 'Hidden from publication');
          const active = e.audience === 'Staff and parents';
          const toggle = button(
            active ? 'Yes' : 'No',
            () => {
              form(
                'Parent event',
                [
                  ['audience', 'Audience', ['Staff', 'Staff and parents']],
                  ['parentText', 'Parent title', 'text', { maxLength: 500 }],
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
                    else if (!v.parentText) throw Error('Enter the parent event title.');
                    Object.assign(entry, v);
                  }),
                'Apply changes',
              );
            },
            active ? 'cal-parent-toggle primary' : 'cal-parent-toggle',
          );
          toggle.setAttribute('aria-pressed', String(active));
          toggle.setAttribute('aria-haspopup', 'dialog');
          toggle.title = 'Edit parent visibility and details for ' + e.title;
          toggle.setAttribute('aria-description', toggle.title);
          return toggle;
        },
      ],
      ['parentText', 'Parent title'],
      ['parentDetails', 'Parent details'],
    ]);
  }
  function renderYearBar() {
    const years = ctx.data.years || {};
    yearBar.replaceChildren(
      pick('Calendar year', [...new Set([...Object.keys(years), year])].sort().reverse(), year, changeYear),
    );
    if (admin) yearBar.append(button('New year', yearSetup));
    renderDraftActions();
    renderPublicationActions();
  }
  function renderPublicationActions() {
    if (editor) publicationActions(publicationBar, ctx, year, draw, (target) => {
      tab = 'Google calendars';
      draw(false, target);
    });
  }
  function draw(jump = false, reviewTarget) {
    const years = ctx.data.years || {};
    // A teacher cannot distinguish a hidden publication from an absent year.
    const missing = !years[year] && !['My submissions', 'Submissions', 'Google calendars'].includes(tab);
    yearNotice.hidden = !missing;
    yearNotice.textContent = missing ? 'No calendar is available to you for ' + year + '.' : '';
    const current = years[year] || empty();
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
      ...(parentEditor ? ['Stats'] : []),
      'Glossary',
      ...(parentEditor ? ['Parent publishing'] : []),
      'Parent view',
      ...(parentEditor && ctx.data.calendars ? ['Google calendars'] : []),
      ...(editor ? ['Submissions'] : canPropose ? ['My submissions'] : []),
      ...(editor ? ['Published'] : []),
      ...(admin ? ['Year setup', 'Conditional Formatting'] : []),
    ];
    menu.render(tabs, tab);
    const tools = board.tools;
    tools.replaceChildren();
    renderYearBar();
    if (draft.dirty && ['Google calendars', 'Submissions'].includes(tab)) {
      board.render(tab, [], [['info', 'Save or discard your calendar changes before continuing.']]);
      return;
    }
    if (tab === 'Google calendars') return calendarControls({ board, ctx, year, draw, reviewTarget });
    if (tab === 'Submissions' || tab === 'My submissions') {
      tools.append(button('Propose event', () => propose()));
      return submissions();
    }
    if (tab === 'Glossary' || tab === 'Conditional Formatting')
      return calendarSettings({ board, year, current, admin, save, commit, draft, tab, ctx });
    if (tab === 'Parent publishing') return parentPublishing(events);
    if (tab === 'Year setup') {
      tools.append(
        button('Add term', () => term(), 'primary'),
        button('Import planning year', () => importYear(year, current, save)),
        button('Category schedule', () => editSchedule(current, save)),
        button('Split shifts', () => editShifts(current, save)),
        button('Edit categories', () => editCategories(current, save)),
      );
      board.render(
        'School terms',
        [...terms].sort((a, b) => (a.start || '').localeCompare(b.start || '')),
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
      if (canPropose) tools.append(button('Propose event', () => propose(filteredDate), 'primary'));
      if (canEdit)
        tools.append(button('Add event', () => editEvent(ctx.data.years?.[year] || current, null, filteredDate), 'primary'));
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
      search.placeholder = 'Find date or event';
      search.setAttribute('aria-label', 'Find date or event');
      search.title = 'Event name, tag, DD/MM, MM/YYYY or DD/MM/YYYY';
      search.value = query;
      const render = (top) => {
        const latest = ctx.data.years?.[year] || current;
        const rows = calendarGrid({
          board,
          year,
          current: { ...latest, events: [...latest.events].sort(eventOrder) },
          weekly,
          query,
          editor: canEdit,
          admin,
          noteEditor,
          onAdd: canEdit
            ? (date, lane, shift) => editEvent(ctx.data.years?.[year] || current, null, date, lane, shift)
            : canPropose
              ? propose
              : null,
          onEdit: (row) => editEvent(ctx.data.years?.[year] || current, row),
          onDrop: relocate,
        });
        if (!weekly) filteredDate = query && rows.length ? rows[0].id : undefined;
        const unit = weekly ? 'week' : 'day';
        count.textContent = query ? rows.length + ' ' + unit + (rows.length === 1 ? '' : 's') : '';
        const scroller = root.querySelector('.sheet-scroll');
        // The admin actions can wrap to several rows on a phone. Leave the
        // bottom of the last week in view without shortening a scrolled page.
        const sheetTop = Math.ceil(scroller.getBoundingClientRect().top + window.scrollY);
        scroller.style.setProperty('--calendar-top', sheetTop + 12 + 'px');
        const focusDate = scroller.querySelector('.cal-found-day')?.dataset.date || selectedDate();
        const key = weekly ? monday(focusDate) : focusDate;
        const target = scroller.querySelector('[data-row="' + key + '"]');
        const offset = target
          ? target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
          : 0;
        const barHeight = scroller.querySelector('.sheet-scroll-top')?.offsetHeight || 0;
        scroller.scrollTop = top ?? Math.max(0, offset - 58 - barHeight);
        scroller.scrollLeft = top === undefined ? 0 : left;
        // Centre the selected date on navigation. Keep scroll position during edits.
        const cell = weekly && top === undefined && scroller.querySelector('[data-date="' + focusDate + '"]')?.closest('td');
        if (cell) {
          const rect = cell.getBoundingClientRect();
          const viewport = scroller.getBoundingClientRect();
          const header = scroller.querySelector('thead').offsetHeight + barHeight;
          const pinned = cell.parentElement.querySelector('.sheet-pin')?.offsetWidth || 0;
          scroller.scrollTop += rect.top - viewport.top - header - Math.max(0, (scroller.clientHeight - header - rect.height) / 2);
          scroller.scrollLeft += rect.left - viewport.left - (scroller.clientWidth + pinned - rect.width) / 2;
        }
        // Keep the search input focused. Scroll only the sheet, including
        // when a later card sits below the visible part of a long day.
        const hit = query && top === undefined && scroller.querySelector('.cal-found-event');
        if (hit) {
          const rect = hit.getBoundingClientRect();
          const viewport = scroller.getBoundingClientRect();
          const pinned = hit.closest('tr').querySelector('.sheet-pin')?.offsetWidth || 0;
          const leftEdge = viewport.left + pinned;
          const topEdge = viewport.top + barHeight + scroller.querySelector('thead').offsetHeight;
          const rightEdge = viewport.left + scroller.clientWidth;
          const bottomEdge = viewport.top + scroller.clientHeight;
          if (rect.left < leftEdge || rect.right > rightEdge)
            scroller.scrollLeft += rect.left - leftEdge - Math.max(0, (rightEdge - leftEdge - rect.width) / 2);
          if (rect.top < topEdge || rect.bottom > bottomEdge)
            scroller.scrollTop += rect.top - topEdge - Math.max(0, (bottomEdge - topEdge - rect.height) / 2);
        }
      };
      if (weekly) {
        tools.append(
          button('‹ Week', () => changeDate(adjacentWeek(selectedDate(), -1))),
          weekControl(selectedDate(), changeDate),
          button('Week ›', () => changeDate(adjacentWeek(selectedDate(), 1))),
          button('Print / Save PDF', () => window.print()),
        );
      }
      const finder = el('span', null, 'cal-search');
      count.setAttribute('role', 'status');
      search.oninput = () => {
        query = search.value.trim();
        render();
      };
      finder.append(search, button('Clear', () => {
        search.value = '';
        search.oninput();
        search.focus();
      }), count);
      tools.append(finder);
      tools.append(
        button('Today', () => {
          query = '';
          changeDate(today());
        }),
      );
      if (canEdit) tools.append(el('small', 'Drag to move · Ctrl or Option + drag to copy', 'cal-drag-hint'));
      render(top);
      return;
    }
    const parents = tab === 'Parent view',
      published = tab === 'Published';
    const rows = (published ? current.published?.events || [] : events)
      .filter((e) => !parents || (!e.hidden && e.audience === 'Staff and parents'))
      .map(e => parents && e.staffVenueOnly ? { ...e, venue: '' } : e)
      .sort(eventOrder);
    const fields = eventColumns.filter(([k]) =>
      k !== 'notes' && (!parents || !['title', 'audience'].includes(k)),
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
      // Full exports use the shared hidden ID column. Older workbooks and
      // blank templates still match by date, start time and title.
      options.rowIds = true;
      options.maxRows = 5000;
      options.exportHint = 'Export All includes any private planning notes from earlier versions. Export Visible omits those notes.';
      options.columns = columns.map(([key, label, , value]) => ({
        key, label, value: key === 'notes' ? eventNotes : value || ((row) => row[key] ?? ''),
      }));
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
        'Use YYYY-MM-DD dates and 24 hour times as text. Keep the hidden row IDs from Export All. Rows without IDs match by date, start time and title.';
      options.applyLabel = 'Apply events';
      options.previewText = 'Matched events keep their visibility. Unmatched rows become hidden drafts with venues for staff only. Review new events before publishing. Omitted events remain. Select Save to commit.';
      const values = row => Object.fromEntries(columns.map(([k], i) => [k, row[i]]));
      const byId = new Map(events.map(e => [e.id,e]));
      const legacyKey = e => JSON.stringify([e.start,e.from,e.title]);
      const bySlot = new Map();
      for (const event of events) {
        const key = legacyKey(event);
        bySlot.set(key,bySlot.has(key) ? null : event);
      }
      function match(row) {
        if (row.rowId) return byId.get(row.rowId);
        const data = values(row);
        const event = bySlot.get(legacyKey(data));
        if (event === null) throw Error('Ambiguous event ' + data.title + '. Use Export All to keep event IDs.');
        return event;
      }
      options.validate = matrix => {
        const matched = new Set(), additions = new Set();
        for (const [index,row] of matrix.entries()) {
          const data = values(row);
          try { importRange(year, data); }
          catch (error) { throw Error(data.title + ': ' + error.message); }
          const event = match(row);
          try { workbookEvent(current,data,event); }
          catch (error) { throw Error('Row ' + (index + 1) + ' · ' + error.message); }
          if (!event) {
            const key = JSON.stringify(data);
            if (additions.has(key)) throw Error('Duplicate new event ' + data.title + ' on ' + data.start + '. Keep one copy.');
            additions.add(key);
            continue;
          }
          if (matched.has(event.id)) throw Error('Multiple rows update ' + event.title + '. Keep one row per event.');
          matched.add(event.id);
        }
        if (events.length + additions.size > 5000) throw Error('A year can contain up to 5000 events.');
        return matrix;
      };
      options.previewRow = match;
      options.onImport = (matrix) =>
        save((y) => {
          if (JSON.stringify(y) !== JSON.stringify(current)) throw Error('Year changed. Preview the workbook again.');
          const draftRows = new Map(y.events.map(e => [e.id,e]));
          for (const row of matrix) {
            const existing = draftRows.get(match(row)?.id);
            const data = workbookEvent(y,values(row),existing);
            if (existing) Object.assign(existing, data);
            else y.events.push({ id: crypto.randomUUID(), ...data, hidden: true, staffVenueOnly: true });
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
      menu.destroy();
      yearBar.remove();
      yearNotice.remove();
      publicationBar.remove();
      board.destroy();
    },
  };
}
