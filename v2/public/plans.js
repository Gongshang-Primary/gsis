import { el, button, modal, alias } from './ui.js';
import { excelButtons } from './excel.js';
import { sheet } from './table.js';

const dates = (p) => [p.start, p.end].filter(Boolean).join(' to ');
function tools(toolbar, options) {
  const grid = el('div');
  toolbar.after(grid);
  const table = sheet(grid, options);
  const compact = button('Compact', () => table.compact(), 'push');
  toolbar.append(
    compact,
    button('Columns', (e) => table.columnsMenu(e.currentTarget)),
    excelButtons({ ...options, sheet: table }),
  );
  return table;
}
function editPlan(ctx, action, plan, initialName = '') {
  const title = { create: 'New plan', duplicate: 'Duplicate', rename: 'Rename / dates' }[action];
  const m = modal(title);
  let source = plan;
  const group = el('fieldset', null, 'sources');
  const choose = (p) => {
    source = p;
    name.value = p.name + ' copy';
    start.value = p.start;
    end.value = p.end;
  };
  if (action === 'duplicate') {
    group.append(el('legend', 'Copy from'));
    for (const p of ctx.state.plans) {
      const label = el('label'),
        input = el('input');
      input.type = 'radio';
      input.name = 'source';
      input.checked = p === source;
      input.onchange = () => choose(p);
      label.append(input, document.createTextNode(p.name));
      group.append(label);
    }
    m.add(group);
  }
  const name = m.field('Plan name', plan?.name ?? initialName),
    start = m.field('Start date', plan?.start, 'date'),
    end = m.field('End date', plan?.end, 'date');
  name.required = true;
  name.maxLength = 200;
  if (action === 'duplicate') choose(source);
  m.submit(action === 'create' ? 'Create' : action === 'rename' ? 'Save changes' : 'Duplicate', async () => {
    await ctx.mutate(action, {
      id: source?.id,
      revision: source?.revision,
      name: name.value,
      start: start.value,
      end: end.value,
    });
    ctx.status(
      { create: 'Plan created', duplicate: 'Plan duplicated', rename: 'Plan details saved' }[action],
    );
  });
  m.show();
}
function confirmPlan(ctx, action, plan) {
  const label = { publish: 'Publish', delete: 'Delete', refresh: 'Refresh venues' }[action];
  const m = modal(label + ' · ' + plan.name);
  m.add(
    el(
      'p',
      {
        publish:
          'Publish the saved version to the V2 snapshot? Unsaved edits are excluded. Live V1 Contacts will stay unchanged.',
        delete: 'Delete this plan and its local history? Independent copies will remain.',
        refresh: 'Add missing default venues? Existing entries will be kept.',
      }[action],
    ),
  );
  m.submit(label, async () => {
    await ctx.mutate(action, { id: plan.id, revision: plan.revision });
    ctx.status(
      { publish: 'Snapshot published', delete: 'Plan deleted', refresh: 'Venues refreshed' }[action],
    );
  });
  m.show();
}
const openedNotes = new Set();
export function plans(root, ctx) {
  let rows = ctx.state.plans,
    published = ctx.state.published;
  const toolbar = el('div', null, 'toolbar');
  root.append(toolbar);
  const duplicate = button('Duplicate', () => editPlan(ctx, 'duplicate', ctx.plan || rows[0]), 'primary');
  const create = button('New plan', () => editPlan(ctx, 'create'), rows.length ? '' : 'primary');
  const refresh = button('Refresh venues', () => confirmPlan(ctx, 'refresh', ctx.plan));
  const admin = ctx.user.role === 'admin';
  if (rows.length) toolbar.append(duplicate);
  toolbar.append(create);
  if (admin && rows.length) toolbar.append(refresh);
  const notes = new Map();
  const noteKey = (p) => 'gsis:note:' + ctx.user.email + ':' + p.id;
  const controls = [];
  function note(p) {
    const box = el('div', null, 'row-note'),
      area = el('textarea');
    area.rows = 2;
    area.dataset.notePlan = p.id;
    area.maxLength = 10000;
    area.value = p.note;
    area.setAttribute('aria-label', 'Notes for ' + p.name);
    area.onfocus = () => {
      if (!ctx.lock(p.id, 'note', p.id)) area.blur();
    };
    area.onblur = () => ctx.unlock(p.id, 'note');
    const save = button('Save note', async () => {
      area.readOnly = true;
      save.disabled = true;
      try {
        await ctx.mutate('note', { id: p.id, note: area.value, revision: p.revision });
        sessionStorage.removeItem(noteKey(p));
        openedNotes.delete(noteKey(p));
        ctx.status('Note saved · ' + p.name);
        ctx.redraw();
      } catch (e) {
        area.readOnly = false;
        ctx.alert(e.message);
        updateLocks();
      }
    });
    const draft = sessionStorage.getItem(noteKey(p));
    const recovery = el('div', null, 'recovery');
    recovery.hidden = draft === null || draft === p.note || openedNotes.has(noteKey(p));
    if (draft !== null && recovery.hidden) area.value = draft;
    recovery.append(
      el('span', 'Unsaved note'),
      button('Restore', () => {
        area.value = draft;
        recovery.hidden = true;
        area.oninput();
      }),
      button('Discard', () => {
        sessionStorage.removeItem(noteKey(p));
        recovery.hidden = true;
        updateLocks();
      }),
    );
    area.oninput = () => {
      openedNotes.add(noteKey(p));
      if (area.value === p.note) sessionStorage.removeItem(noteKey(p));
      else sessionStorage.setItem(noteKey(p), area.value);
      updateLocks();
    };
    box.append(area, save);
    const cell = el('div');
    cell.append(box, recovery);
    notes.set(p.id, { area, save, recovery });
    return cell;
  }
  function status(p) {
    if (p.id !== published?.id) return 'Unpublished';
    return p.revision === published.revision
      ? 'Published r' + p.revision
      : 'Unpublished changes · r' + published.revision + ' in force';
  }
  function actions(p) {
    const box = el('div', null, 'actions');
    function add(label, fn, disabled = false, cls = '') {
      const b = button(label, fn, cls);
      controls.push({ b, disabled });
      box.append(b);
    }
    add('Load', () => ctx.load(p.id), ctx.selected === p.id);
    add('Rename / dates', () => editPlan(ctx, 'rename', p));
    if (admin) {
      add(
        'Publish',
        () => confirmPlan(ctx, 'publish', p),
        p.id === published?.id && p.revision === published.revision,
      );
    }
    return box;
  }
  const columns = [
    {
      key: 'name',
      label: 'Plan',
      pin: true,
      value: (p) => [p.name, dates(p)].filter(Boolean).join(' · '),
      render: (p) => {
        const cell = el('div');
        cell.append(el('strong', p.name));
        if (ctx.selected === p.id) cell.append(el('div', 'Selected', 'selected'));
        if (dates(p)) cell.append(el('span', dates(p), 'sub'));
        return cell;
      },
    },
    { key: 'status', label: 'Status', value: status },
    { key: 'actions', label: 'Actions', render: actions },
    { key: 'note', label: 'Notes', private: true, value: (p) => p.note, render: note },
  ];
  if (admin)
    columns.push({
      key: 'delete',
      label: 'Delete',
      render(p) {
        const b = button('Delete', () => confirmPlan(ctx, 'delete', p), 'danger');
        controls.push({ b, disabled: p.id === ctx.selected || p.id === published?.id });
        return b;
      },
    });
  let table;
  if (rows.length) {
    function noteUpdates(matrix) {
      const changes = new Map();
      for (const [label, state, value] of matrix) {
        const matches = rows.filter((p) => columns[0].value(p) === label || p.name === label);
        if (matches.length !== 1 || changes.has(matches[0].id))
          throw Error('Use each existing Plan name once.');
        const plan = matches[0];
        if (state && state !== status(plan)) throw Error('Plan status is read only.');
        if (value.length > 10000) throw Error('Notes must fit within 10000 characters.');
        const { area } = notes.get(plan.id);
        if (!ctx.online || area.disabled || area.readOnly || area.value !== plan.note)
          throw Error('Finish edits to ' + plan.name + ' first.');
        changes.set(plan.id, value);
      }
      return changes;
    }
    table = tools(toolbar, {
      name: 'Plans',
      key: 'plans:' + ctx.user.email,
      rows,
      columns,
      hint: 'Use existing Plan names. Leave Status blank. Import updates notes only.',
      previewText: 'Apply notes to your draft. Use Save note on each changed Plan.',
      validate(matrix) {
        const changes = noteUpdates(matrix);
        return rows.map((p) => [columns[0].value(p), status(p), changes.get(p.id) ?? p.note]);
      },
      onImport(matrix) {
        for (const [id, value] of noteUpdates(matrix)) {
          const { area } = notes.get(id);
          area.value = value;
          area.oninput();
        }
      },
    });
  } else {
    function firstPlan(matrix) {
      const [name, status, note] = matrix[0];
      if (matrix.length !== 1 || !name || name.length > 200 || status || note)
        throw Error('Enter one Plan name only. Add notes after creation.');
      return name;
    }
    toolbar.append(
      excelButtons({
        name: 'Plans',
        columns,
        rows,
        sheet: { visibleColumns: () => columns, visibleRows: () => rows },
        hint: 'For the first Plan enter a name only.',
        previewText: 'Review the name, then confirm in New plan.',
        applyLabel: 'Review new plan',
        validate(matrix) {
          firstPlan(matrix);
        },
        onImport(matrix) {
          editPlan(ctx, 'create', null, firstPlan(matrix));
        },
      }),
    );
    const empty = el('div', null, 'empty');
    empty.append(el('h2', 'No plans yet'), el('p', 'Choose New plan to start.', 'muted'));
    root.append(empty);
  }
  function updateLocks() {
    for (const p of rows) {
      const { area, save, recovery } = notes.get(p.id);
      const lock = ctx.locks.find(
        (l) => l.planId === p.id && l.field === 'note' && l.clientId !== ctx.clientId,
      );
      const cell = area.closest('td');
      if (lock) cell.dataset.editor = alias(lock.email);
      else delete cell.dataset.editor;
      area.disabled = !!lock || !ctx.online || !recovery.hidden;
      save.disabled = area.readOnly || area.disabled || area.value === p.note;
    }
    ctx.refreshPending();
    create.disabled = duplicate.disabled = !ctx.online;
    refresh.disabled = !ctx.plan || !ctx.online;
    for (const { b, disabled } of controls) b.disabled = disabled || !ctx.online;
  }
  updateLocks();
  const stamp = () => ctx.state.plans.map((p) => p.id + ':' + p.revision).join();
  const initial = stamp();
  return {
    update() {
      if (initial === stamp()) return updateLocks();
      const active = document.activeElement;
      const id = active?.dataset.notePlan;
      const selection = id && [active.selectionStart, active.selectionEnd, active.selectionDirection];
      ctx.redraw();
      if (!id) return;
      const replacement = root.querySelector(`textarea[data-note-plan="${CSS.escape(id)}"]`);
      if (replacement && !replacement.disabled) {
        replacement.focus({ preventScroll: true });
        replacement.setSelectionRange(...selection);
        replacement.scrollTop = active.scrollTop;
      }
    },
    destroy() {
      table?.destroy();
    },
  };
}
export function audit(root, ctx) {
  const toolbar = el('div', null, 'toolbar');
  root.append(toolbar);
  const p = ctx.plan;
  const columns = ['at', 'actor', 'action', 'detail', 'sourcePlanId'].map((key, i) => ({
    key,
    label: ['Time (SG)', 'User', 'Action', 'Details', 'Source plan ID'][i],
    private: true,
    sortValue: (r) => r[key],
    pin: !i,
    value: (r) =>
      key === 'at'
        ? new Date(r.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' })
        : key === 'actor'
          ? alias(r[key])
          : r[key],
  }));
  const table = tools(toolbar, {
    name: 'Audit',
    key: 'audit:' + ctx.user.email + ':' + p.id,
    rows: p.audit.map((e, i) => ({ ...e, id: String(i) })),
    columns,
  });
  return {
    update() {
      if (ctx.plan.revision !== p.revision) ctx.redraw();
    },
    destroy() {
      table.destroy();
    },
  };
}
