import { el, button, modal } from './ui.js';
import { officers, hierarchy, spanError } from './span-policy.js';

const same = (a, b) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((id) => a[id] === b[id]);
export function span(root, ctx) {
  const { id } = ctx.plan,
    key = 'gsis:span:' + ctx.user.email + ':' + id;
  let plan = ctx.plan,
    staff = officers(plan),
    base = plan.span,
    links = { ...base };
  let tree = false,
    busy = false,
    dragging = null,
    dialog = null;
  const expanded = new Set();
  const dirty = () => !same(base, links);
  const stale = () => !same(base, plan.span) || !!spanError(staff, links);
  const toolbar = el('div', null, 'toolbar');
  const assignment = button('Assignment View', () => switchView(false));
  const explorer = button('Tree View', () => switchView(true));
  const discard = button('Discard changes', reset, 'push');
  const save = button('Save changes', persist, 'primary');
  const panel = el('div', null, 'span-panel'),
    board = el('section', null, 'span-board'),
    pool = el('aside', null, 'span-pool'),
    count = el('h2'),
    search = el('input'),
    list = el('div', null, 'span-list'),
    outline = el('div', null, 'span-tree');
  search.type = 'search';
  search.placeholder = 'Find a name';
  search.setAttribute('aria-label', 'Find an unassigned officer');
  search.oninput = filter;
  pool.append(count, search, list);
  panel.append(board, pool);
  toolbar.append(assignment, explorer, discard, save);
  root.append(toolbar, panel, outline);
  dropTarget(pool, null);

  function filter() {
    const query = search.value.trim().toLowerCase();
    for (const item of list.children) item.hidden = !item.textContent.toLowerCase().includes(query);
  }
  function switchView(value) {
    tree = value;
    panel.hidden = tree;
    outline.hidden = !tree;
    for (const b of [assignment, explorer]) {
      const active = (b === explorer) === tree;
      b.classList.toggle('primary', active);
      b.setAttribute('aria-pressed', String(active));
    }
  }
  function controls() {
    const locked = busy || !ctx.online || stale();
    save.disabled = locked || !dirty();
    discard.disabled = busy || !dirty();
    for (const b of panel.querySelectorAll('.span-person')) b.disabled = locked;
  }
  function remember() {
    try {
      if (dirty()) sessionStorage.setItem(key, JSON.stringify({ base, links }));
      else sessionStorage.removeItem(key);
    } catch {
      ctx.status('Draft available only on this page');
    }
    ctx.refreshPending(dirty(), 'span');
  }
  function reset() {
    plan = ctx.plan;
    staff = officers(plan);
    base = plan.span;
    links = { ...base };
    remember();
    ctx.alert();
    render();
  }
  async function persist() {
    busy = true;
    controls();
    const submitted = JSON.stringify({ base, links });
    try {
      await ctx.mutate('span', { id, revision: plan.revision, span: links });
      if (root.contains(toolbar)) {
        reset();
        ctx.status('Span of Control saved');
      } else {
        try {
          if (sessionStorage.getItem(key) === submitted) sessionStorage.removeItem(key);
        } catch {
          /* The tab may have storage disabled. */
        }
        ctx.refreshPending();
      }
    } catch (e) {
      ctx.alert(e.message);
    } finally {
      busy = false;
      update();
      controls();
    }
  }
  function move(person, ro) {
    if (busy || !ctx.online || stale() || !staff.has(person)) return;
    const next = { ...links };
    if (ro) next[person] = ro;
    else delete next[person];
    const error = spanError(staff, next);
    if (error) {
      ctx.alert(error);
      return;
    }
    ctx.alert();
    if (same(next, links)) return;
    links = next;
    if (!ro) search.value = '';
    remember();
    render();
    ctx.status(staff.get(person).name + ' → ' + (staff.get(ro)?.name || 'Unassigned'));
  }
  function dropTarget(node, ro) {
    node.ondragover = (e) => {
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      node.classList.add('span-over');
    };
    node.ondragleave = (e) => {
      if (!node.contains(e.relatedTarget)) node.classList.remove('span-over');
    };
    node.ondrop = (e) => {
      e.preventDefault();
      node.classList.remove('span-over');
      const person = dragging;
      dragging = null;
      if (person) move(person, ro);
    };
  }
  function choose(person) {
    const m = (dialog = modal(person.name)),
      label = el('label', 'Reporting officer'),
      select = el('select');
    select.add(new Option('Unassigned', ''));
    const blocked = new Set([person.id]);
    for (const layer of hierarchy(staff, links).layers)
      for (const o of layer) {
        if (blocked.has(links[o.id])) blocked.add(o.id);
        if (!blocked.has(o.id)) select.add(new Option(o.name, o.id));
      }
    select.value = links[person.id] || '';
    label.append(select);
    m.add(label);
    m.submit('Apply', () => move(person.id, select.value));
    m.show();
  }
  function chip(person) {
    const b = button(person.name, () => choose(person), 'span-person');
    b.dataset.id = person.id;
    b.draggable = true;
    b.title = 'Drag or click to choose a reporting officer';
    b.ondragstart = (e) => {
      if (b.disabled) {
        e.preventDefault();
        return;
      }
      dragging = person.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', person.name);
    };
    b.ondragend = () => {
      dragging = null;
      for (const n of panel.querySelectorAll('.span-over')) n.classList.remove('span-over');
    };
    return b;
  }
  function render() {
    const { children, layers, pool: free } = hierarchy(staff, stale() ? plan.span : links);
    const attached = new Set(layers.flat().map((o) => o.id));
    const detached = [...staff.values()].filter((o) => !attached.has(o.id) && children.get(o.id).length);
    const top = list.scrollTop;
    count.textContent = 'Unassigned (' + free.length + ')';
    list.replaceChildren(
      ...free.map((o) => {
        const b = chip(o),
          n = children.get(o.id).length;
        if (n) b.append(el('small', n + ' direct reports'));
        return b;
      }),
    );
    filter();
    list.scrollTop = top;
    const sections = [...layers, ...(detached.length ? [detached] : [])].map((layer, index) => {
      const section = el('section'),
        cards = el('div', null, 'span-cards');
      section.append(
        el('h2', layer === detached ? 'Teams awaiting assignment' : 'Layer ' + (index + 1)),
        cards,
      );
      for (const o of layer) {
        const reports = children.get(o.id);
        const card = el('article', null, 'span-card');
        card.dataset.id = o.id;
        const heading = el('div', null, 'span-heading');
        heading.append(el('strong', o.name), el('span', reports.length));
        card.append(heading);
        if (o.role) card.append(el('small', o.role, 'muted'));
        if (reports.length) card.append(...reports.map(chip));
        else card.append(el('div', 'Drop here', 'span-drop'));
        if (layer !== detached) dropTarget(card, o.id);
        cards.append(card);
      }
      return section;
    });
    const empty = () =>
      el(
        'p',
        staff.size
          ? 'Assign a current officer to the SL group in HR to start Layer 1.'
          : 'Add Deploy or Active staff in Teachers to start.',
        'muted',
      );
    board.replaceChildren(...(layers.length ? sections : [empty(), ...sections]));
    function branch(o) {
      const reports = children.get(o.id);
      const label = el(reports.length ? 'summary' : 'div', o.name, 'span-node');
      if (o.role) label.append(el('small', o.role, 'muted'));
      if (!reports.length) return label;
      label.append(el('span', reports.length));
      const details = el('details');
      details.open = expanded.has(o.id);
      details.ontoggle = () => {
        if (details.isConnected) {
          if (details.open) expanded.add(o.id);
          else expanded.delete(o.id);
        }
      };
      details.append(label, ...reports.map(branch));
      return details;
    }
    outline.replaceChildren(...(layers.length ? layers[0].map(branch) : [empty()]));
    if (free.length) {
      const rest = el('details');
      rest.append(el('summary', count.textContent, 'span-node'), ...free.map(branch));
      outline.append(rest);
    }
    controls();
  }

  // Apply only this planner's edits on top of the most recent saved lines.
  function reconcile() {
    const merged = { ...plan.span },
      conflicts = [];
    for (const person of new Set([...Object.keys(base), ...Object.keys(links)])) {
      if (links[person] === base[person]) continue;
      if (merged[person] !== base[person] && merged[person] !== links[person])
        conflicts.push(staff.get(person)?.name || 'Removed officer');
      if (links[person]) merged[person] = links[person];
      else delete merged[person];
    }
    if (spanError(staff, merged)) {
      ctx.alert(
        'Staff or reporting lines changed. Showing saved assignments. Your incompatible draft is kept until you discard it.',
      );
      return;
    }
    base = plan.span;
    links = merged;
    if (conflicts.length)
      ctx.alert(
        'Another planner changed the reporting officer for ' +
          conflicts.join(', ') +
          '. Review your draft before saving.',
      );
    remember();
  }
  function update() {
    if (busy || !root.contains(toolbar)) return;
    if (plan !== ctx.plan) {
      dialog?.close();
      plan = ctx.plan;
      staff = officers(plan);
      reconcile();
      render();
    } else controls();
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (
      saved &&
      !same(saved.links, plan.span) &&
      confirm('Restore unsaved Span of Control changes? Choose Cancel to discard.')
    ) {
      base = saved.base;
      links = saved.links;
      reconcile();
    }
  } catch {
    ctx.status('Draft could not be read');
  }
  remember();
  switchView(false);
  render();
  return {
    dirty,
    update,
    destroy() {
      dialog?.close();
    },
  };
}
