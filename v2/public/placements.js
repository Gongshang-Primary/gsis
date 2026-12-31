import { developmentGroups } from './development.js';
import { button, el, alias } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { canDeploy, normal } from './teacher-policy.js';
import { placementRoles, programLists } from './program-lists.js';

const read = (map, g, r) => map[g]?.[r] ?? [];
function put(map, g, r, ids) {
  if (ids.length) (map[g] ??= {})[r] = ids;
  else if (map[g]) {
    delete map[g][r];
    if (!Object.keys(map[g]).length) delete map[g];
  }
}
function membership(map) {
  const groups = new Map();
  for (const [g, slots] of Object.entries(map))
    for (const person of Object.values(slots).flat()) {
      if (!groups.has(person)) groups.set(person, new Set());
      groups.get(person).add(g);
    }
  return groups;
}
function differences(roles, base, next) {
  const edits = [];
  for (const g of new Set([...Object.keys(next), ...Object.keys(base)]))
    for (const { id: r } of roles) {
      const a = read(base, g, r),
        b = read(next, g, r);
      if (a.join() !== b.join()) edits.push({ g, r, a, b });
    }
  return edits;
}

export const placements = (kind) => (root, ctx) => {
  const roles = Object.entries(placementRoles(kind)).map(([id, label]) => ({ id, label }));
  const dept = kind === 'departments',
    scope = 'assign-' + kind,
    id = ctx.plan.id,
    storage = 'gsis:' + scope + ':' + ctx.user.email + ':' + id;
  let plan = ctx.plan,
    base = plan.placements?.[kind] ?? {},
    draft = structuredClone(base),
    people,
    groups,
    index,
    table,
    selected,
    dragging,
    busy = false;
  const dirty = () => differences(roles, base, draft).length > 0;
  const toolbar = el('div', null, 'toolbar'),
    excel = el('div', null, 'buttons'),
    grid = el('section', null, 'placement-grid'),
    area = el('div', null, 'placement-area'),
    pool = el('aside', null, 'placement-pool'),
    search = el('input'),
    lists = el('div', null, 'placement-lists');
  const save = button('Save changes', submit, 'primary'),
    discard = button('Discard changes', reset, 'push');
  toolbar.append(
    button('Compact', () => table?.compact()),
    button('Columns', (e) => table?.columnsMenu(e.currentTarget)),
    excel,
    button('Edit headers', () => ctx.editHeaders(kind)),
    discard,
    save,
  );
  search.type = 'search';
  search.placeholder = 'Find a name';
  search.setAttribute('aria-label', 'Find an officer');
  search.oninput = renderPool;
  pool.append(search, lists);
  area.append(grid, pool);
  root.append(toolbar, area);
  function remember() {
    try {
      if (dirty()) sessionStorage.setItem(storage, JSON.stringify({ base, draft }));
      else sessionStorage.removeItem(storage);
    } catch {
      ctx.status('Keep this page open to retain your draft');
    }
    ctx.refreshPending(dirty(), scope);
  }
  function reset() {
    plan = ctx.plan;
    base = plan.placements?.[kind] ?? {};
    draft = structuredClone(base);
    selected = null;
    ctx.alert();
    remember();
    render();
  }
  function rebase() {
    const edits = differences(roles, base, draft);
    plan = ctx.plan;
    base = plan.placements?.[kind] ?? {};
    draft = structuredClone(base);
    for (const { g, r, a, b } of edits) {
      const current = read(base, g, r);
      const kept = current.filter((x) => !a.includes(x) || b.includes(x));
      put(draft, g, r, [...kept, ...b.filter((x) => !a.includes(x) && !current.includes(x))]);
    }
    remember();
  }
  function problem(map) {
    for (const [g, slots] of Object.entries(map)) {
      if (!groups.some((x) => x.id === g))
        return 'A group in this draft was removed. Discard changes to reload.';
      if (kind === 'plts' && groups.some((x) => x.id === g && x.imp) &&
          Object.entries(slots).some(([role, ids]) => role !== 'members' && ids.length))
        return 'IMP groups accept members only.';
      for (const x of Object.values(slots).flat())
        if (!people.has(x)) return 'An officer in this draft is no longer eligible. Remove their assignment.';
    }
    if (dept)
      for (const [x, assigned] of membership(map))
        if (assigned.size > 1) return people.get(x) + ' can belong to only one department.';
    return '';
  }
  const peer = (g, r) =>
    ctx.locks.find((l) => l.planId === id && l.rowId === g && l.field === r && l.clientId !== ctx.clientId);
  function controls() {
    const paused = !ctx.online || busy;
    save.disabled =
      paused || !dirty() || !!problem(draft) || differences(roles, base, draft).some(({ g, r }) => peer(g, r));
    discard.disabled = busy || !dirty();
    area.inert = paused;
    for (const cell of grid.querySelectorAll('.placement-cell')) {
      const lock = peer(cell.dataset.group, cell.dataset.role);
      cell.inert = !!lock;
      cell.classList.toggle('locked', !!lock);
      if (lock) cell.dataset.editor = alias(lock.email) + ' is editing';
    }
  }
  async function submit() {
    const submitted = JSON.stringify({ base, draft });
    busy = true;
    controls();
    try {
      await ctx.mutate('placements', { id, revision: plan.revision, kind, placements: draft });
      if (toolbar.isConnected) {
        reset();
        ctx.status(programLists[kind] + ' assignments saved');
      } else {
        try {
          if (sessionStorage.getItem(storage) === submitted) sessionStorage.removeItem(storage);
        } catch {}
        ctx.refreshPending();
      }
    } catch (e) {
      ctx.alert(e.message);
    } finally {
      busy = false;
      update();
    }
  }
  function apply(next) {
    if (busy || !ctx.online) return;
    if (differences(roles, draft, next).some(({ g, r }) => peer(g, r)))
      throw Error('Another planner is editing that role.');
    selected = null;
    draft = next;
    remember();
    render();
  }
  function assign(g, r, x) {
    if (!people.has(x) || peer(g, r)) return;
    const next = structuredClone(draft),
      ids = read(next, g, r);
    if (ids.includes(x)) {
      ctx.status('Already assigned to this role');
      return;
    }
    if (dept && [...(index.get(x) ?? [])].some((k) => k !== g)) {
      if (
        !confirm(
          'Move ' +
            people.get(x) +
            ' to ' +
            groups.find((o) => o.id === g).name +
            '? This removes their roles in the previous department.',
        )
      )
        return;
      for (const k of index.get(x))
        if (k !== g)
          for (const role of roles)
            put(
              next,
              k,
              role.id,
              read(next, k, role.id).filter((t) => t !== x),
            );
    }
    put(next, g, r, [...ids, x]);
    try {
      apply(next);
    } catch (e) {
      ctx.alert(e.message);
    }
  }
  function mark(b, x) {
    if (index.get(x)?.size > 1) {
      b.classList.add(dept ? 'conflict' : 'multiple');
      b.title = [...index.get(x)].map((g) => groups.find((o) => o.id === g)?.name).join(', ');
    }
  }
  function renderPool() {
    const development = kind === 'plts' && developmentGroups(plan, draft);
    const offsets = [...lists.querySelectorAll('section')].map((node) => node.scrollTop);
    lists.replaceChildren();
    for (const assigned of [false, true]) {
      const entries = [...people].filter(([x]) => index.has(x) === assigned);
      const section = el('section');
      lists.append(section);
      section.append(el('h2', (assigned ? 'Assigned' : 'Unassigned') + ' (' + entries.length + ')'));
      for (const [x, name] of entries) {
        if (!normal(name).includes(normal(search.value))) continue;
        const b = button(name, () => {
          selected = selected === x ? null : x;
          renderPool();
          ctx.status(selected ? 'Choose a role for ' + name : 'Selection cleared');
        });
        if (kind === 'plts' && assigned) {
          const total = development.get(x)?.periods ?? 0;
          const load = el('small', '+' + total + ' PD');
          load.title = 'PD periods per week';
          b.append(load);
        }
        b.dataset.person = x;
        b.draggable = true;
        b.setAttribute('aria-pressed', String(selected === x));
        b.ondragstart = (e) => {
          dragging = x;
          e.dataTransfer.setData('text/plain', name);
          e.dataTransfer.effectAllowed = 'copy';
        };
        b.ondragend = () => {
          dragging = null;
          grid.querySelectorAll('.over').forEach((n) => n.classList.remove('over'));
        };
        mark(b, x);
        section.append(b);
      }
    }
    [...lists.children].forEach((node, i) => {
      node.scrollTop = offsets[i] ?? 0;
    });
  }
  function cell(group, role) {
    const g = group.id,
      r = role.id,
      box = el('div', null, 'placement-cell');
    box.dataset.group = g;
    box.dataset.role = r;
    box.tabIndex = 0;
    box.setAttribute('aria-label', group.name + ' ' + role.label);
    if (group.imp && r !== 'members') {
      box.tabIndex = -1;
      box.setAttribute('aria-disabled', 'true');
      box.title = 'IMP groups accept members only';
      return box;
    }
    box.onfocus = () => ctx.lock(g, r);
    box.onblur = () => ctx.unlock(g, r);
    box.ondragover = (e) => {
      if (dragging) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        box.classList.add('over');
      }
    };
    box.ondragleave = () => box.classList.remove('over');
    box.ondrop = (e) => {
      e.preventDefault();
      box.classList.remove('over');
      const x = dragging;
      dragging = null;
      assign(g, r, x);
    };
    box.onclick = () =>
      selected ? assign(g, r, selected) : ctx.status('Drag a name here or select one from the list');
    box.onkeydown = (e) => {
      if (e.target === box && ['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        box.click();
      }
    };
    for (const x of read(draft, g, r)) {
      const name = people.get(x) ?? 'Unavailable';
      const b = button(name + ' ×', (e) => {
        e.stopPropagation();
        if (selected) return assign(g, r, selected);
        const next = structuredClone(draft);
        put(
          next,
          g,
          r,
          read(next, g, r).filter((t) => t !== x),
        );
        try {
          apply(next);
        } catch (err) {
          ctx.alert(err.message);
        }
      });
      b.setAttribute('aria-label', 'Remove ' + name + ' from ' + group.name + ' ' + role.label);
      b.dataset.person = x;
      mark(b, x);
      box.append(b);
    }
    return box;
  }
  function imported(matrix) {
    const next = structuredClone(draft),
      seen = new Set();
    for (const [label, ...cells] of matrix) {
      const role = roles.find((o) => normal(o.label) === normal(label));
      if (!role || seen.has(role.id)) throw Error('Check role: ' + label);
      seen.add(role.id);
      cells.forEach((value, i) => {
        const ids = value
          .split(/\r?\n/)
          .filter((t) => t.trim())
          .map((t) => {
            const match = [...people].find(([, name]) => normal(name) === normal(t));
            if (!match) throw Error('Unknown officer: ' + t);
            return match[0];
          });
        if (new Set(ids).size !== ids.length) throw Error('Repeated officer in ' + label);
        put(next, groups[i].id, role.id, ids);
      });
    }
    const error = problem(next);
    if (error) throw Error(error);
    return next;
  }
  function render() {
    ctx.unlock();
    table?.destroy();
    groups = plan[kind].filter((g) => g.name.trim());
    people = new Map(
      plan.teachers
        .filter(canDeploy)
        .map((t) => [t.id, t.ttbName])
        .sort((a, b) => a[1].localeCompare(b[1], 'en')),
    );
    index = membership(draft);
    const cols = [
      { key: 'role', label: 'Role', pin: true, value: (r) => r.label },
      ...groups.map((g) => ({
        key: g.id,
        label: g.name,
        heading: g.name + (g.imp ? ' (IMP)' : '') + ' · ' + new Set(Object.values(draft[g.id] ?? {}).flat()).size,
        value: (r) =>
          read(draft, g.id, r.id)
            .map((x) => people.get(x))
            .join('\n'),
        colour: (r) =>
          read(draft, g.id, r.id).some((x) => index.get(x)?.size > 1)
            ? dept
              ? 'Red'
              : 'Orange'
            : 'No colour',
        render: (r) => cell(g, r),
      })),
    ];
    table = sheet(grid, { key: storage, columns: cols, rows: roles });
    excel.replaceChildren(
      excelButtons({
        name: programLists[kind] + ' assignments',
        columns: cols,
        rows: roles,
        sheet: table,
        hint: 'Enter one TTb Name per line. Blank cells clear assignments. Omitted roles stay unchanged.',
        validate: (matrix) => {
          imported(matrix);
          return matrix;
        },
        onImport(matrix) {
          if (busy || !ctx.online) throw Error('Reconnect and wait for Save to finish before importing.');
          const next = imported(matrix);
          if (dept) {
            const moves = [];
            for (const [x, targets] of membership(next)) {
              const [target] = targets;
              if (index.has(x) && !index.get(x).has(target))
                moves.push(people.get(x) + ' → ' + groups.find((g) => g.id === target).name);
            }
            if (moves.length && !confirm('Move to these departments?\n' + moves.join('\n'))) return;
          }
          apply(next);
        },
      }),
    );
    if (!groups.length)
      grid.append(el('p', 'Add ' + programLists[kind] + ' in Settings › Program first.', 'muted'));
    renderPool();
    controls();
    ctx.alert(problem(draft));
  }
  function update() {
    if (!busy && plan !== ctx.plan) {
      rebase();
      render();
    } else controls();
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(storage));
    if (
      saved &&
      confirm('Restore unsaved ' + programLists[kind] + ' assignments? Cancel discards the draft.')
    ) {
      base = saved.base;
      draft = saved.draft;
      rebase();
    }
  } catch {
    ctx.status('Could not read the draft');
  }
  remember();
  render();
  return {
    dirty,
    update,
    destroy() {
      table.destroy();
      ctx.unlock();
    },
  };
};
