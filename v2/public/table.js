const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const conditions = {
  'Is empty': (x) => !x,
  'Is not empty': (x) => !!x,
  'Text contains': (x, y) => x.includes(y),
  'Text does not contain': (x, y) => !x.includes(y),
  'Text starts with': (x, y) => x.startsWith(y),
  'Text ends with': (x, y) => x.endsWith(y),
  'Is equal to': (x, y) => x === y,
  'Is not equal to': (x, y) => x !== y,
  'Greater than': (x, y) => !!x && +x > +y,
  'Greater than or equal to': (x, y) => !!x && +x >= +y,
  'Less than': (x, y) => !!x && +x < +y,
  'Less than or equal to': (x, y) => !!x && +x <= +y,
};

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, action) {
  const b = element('button', text);
  b.type = 'button';
  b.onclick = action;
  return b;
}
function choice(text, checked, change) {
  const label = element('label');
  const input = element('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => change(input.checked);
  label.append(input, text);
  return label;
}
function select(label, options, selected) {
  const input = element('select');
  input.setAttribute('aria-label', label);
  input.add(new Option(label, ''));
  for (const value of options) input.add(new Option(value, value));
  input.value = selected || '';
  return input;
}

const value = (c, r) => String((c.value ? c.value(r) : r[c.key]) ?? '');
const colour = (c, r) => (r.inactive ? 'Grey' : c.colour?.(r) || 'No colour');
function matches(c, r, filter) {
  if (!filter) return true;
  const x = value(c, r);
  return (
    (!filter.values || filter.values.includes(x)) &&
    (!filter.colour || filter.colour === colour(c, r)) &&
    (!filter.condition || conditions[filter.condition](x.toLowerCase(), filter.query.toLowerCase()))
  );
}

// The caller supplies a user and table scoped key. Only view preferences persist.
export function sheet(container, { key, columns, rows, defaultOrder, afterLayout, sessionView, includeRow }) {
  const scroller = element('div', null, 'sheet-scroll');
  const table = element('table', null, 'sheet-grid');
  const grouped = columns.some((c) => c.group);
  const tracks = grouped ? table.appendChild(element('colgroup')) : null;
  const header = table.createTHead();
  const bands = grouped ? header.insertRow() : null;
  const head = header.insertRow();
  if (grouped) for (const c of columns) tracks.append(element('col'));
  const body = table.createTBody();
  const records = new Map();
  const headers = new Map();
  const storageKey = 'gsis.sheet.' + key;
  const previousLeft = container.querySelector('.sheet-scroll')?.scrollLeft || 0;
  // A caller supplied view keeps private search terms in memory for this session only.
  const view = sessionView ?? { hidden: [], filters: {}, sort: null };
  try {
    const saved = !sessionView && JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.hidden) && saved.filters) Object.assign(view, saved);
  } catch {
    /* Storage unavailable. Keep the view in memory. */
  }
  let displayed = [],
    temporary = null,
    popup;
  scroller.append(table);
  container.replaceChildren(scroller);

  function append(row) {
    const tr = body.insertRow();
    tr.classList.toggle('sheet-inactive', !!row.inactive);
    records.set(row, tr);
    for (const c of columns) {
      const td = tr.insertCell();
      td.dataset.row = row.id;
      td.dataset.field = c.key;
      td.dataset.color = row.inactive ? 'grey' : colour(c, row);
      td.append(c.render ? c.render(row) : value(c, row));
      const th = headers.get(c);
      if (th) {
        foldCell(td, hidden(c));
        td.classList.toggle('sheet-pin', th.classList.contains('sheet-pin'));
        td.style.left = th.style.left;
      }
    }
    displayed.push(row);
    if (temporary) temporary.displayed.push(row);
  }
  rows.forEach(append);

  const matchesColumns = (row) => columns.every((c) => matches(c, row, view.filters[c.key]));
  function applyView() {
    temporary = null;
    displayed = [...records.keys()].filter((r) => (!includeRow || includeRow(r)) && matchesColumns(r));
    const sort = view.sort;
    const c = columns.find((col) => col.key === sort?.key);
    displayed.sort((a, b) => {
      if (!!a.inactive !== !!b.inactive) return a.inactive ? 1 : -1;
      if (a.inactive) return compare(a.name ?? '', b.name ?? '');
      if (!c) return defaultOrder?.(a, b) ?? 0;
      if (sort.colour) return Number(colour(c, b) === sort.colour) - Number(colour(c, a) === sort.colour);
      return compare(c.sortValue?.(a) ?? value(c, a), c.sortValue?.(b) ?? value(c, b)) * sort.direction;
    });
    layout();
  }

  function hidden(c) {
    return view.hidden.includes(c.key) && temporary?.field !== c.key;
  }

  function foldCell(cell, folded) {
    cell.classList.toggle('sheet-folded', folded);
    cell.setAttribute('aria-hidden', String(folded));
  }

  function layout() {
    const left = scroller.scrollLeft;
    const visible = new Set(displayed);
    for (const [r, tr] of records) tr.hidden = !visible.has(r);
    body.append(...displayed.map((r) => records.get(r)));
    headers.clear();
    head.replaceChildren();
    bands?.replaceChildren();
    columns.forEach((c, i) => {
      const folded = hidden(c);
      const th = element('th');
      th.scope = 'col';
      th.dataset.field = c.key;
      const active = !!view.filters[c.key];
      const sort = view.sort?.key === c.key ? view.sort : null;
      if (sort)
        th.setAttribute('aria-sort', sort.colour ? 'other' : sort.direction > 0 ? 'ascending' : 'descending');
      if (bands) {
        if (c.group && i && columns[i - 1].group === c.group) bands.lastElementChild.colSpan++;
        else {
          const band = element('th', c.group || '');
          band.scope = 'colgroup';
          bands.append(band);
        }
      }
      const trigger = button(folded ? '▾' : (c.heading ?? c.label), () =>
        folded ? collapse(c, false) : filterMenu(trigger, c),
      );
      const title = (folded ? 'Show ' : 'Filter ') + c.label + (active ? ' (filtered)' : '');
      trigger.title = c.tooltip ?? title;
      if (c.tooltip) trigger.setAttribute('aria-description', c.tooltip);
      trigger.setAttribute('aria-label', title);
      if (!folded) {
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.append(element('span', sort ? (sort.colour ? '◆' : sort.direction > 0 ? '↑' : '↓') : '▾'));
      }
      th.classList.toggle('sheet-filtered', active);
      th.classList.toggle('sheet-folded', folded);
      for (const tr of records.values()) foldCell(tr.cells[i], folded);
      th.append(trigger);
      headers.set(c, th);
      head.append(th);
    });
    if (bands)
      for (const cell of bands.cells) {
        const start = Array.from(bands.cells)
          .slice(0, cell.cellIndex)
          .reduce((n, t) => n + t.colSpan, 0);
        if (columns.slice(start, start + cell.colSpan).every(hidden)) cell.textContent = '';
      }
    afterLayout?.(displayed, records);
    compact();
    scroller.scrollLeft = left;
  }

  function compact() {
    const left = scroller.scrollLeft;
    table.style.width = '';
    table.style.tableLayout = '';
    for (const th of headers.values()) th.style.width = '';
    if (tracks) for (const col of tracks.children) col.style.width = '';
    const widths = [...head.cells].map((th) => Math.ceil(th.getBoundingClientRect().width));
    widths.forEach((w, i) => {
      (tracks?.children[i] ?? head.cells[i]).style.width = w + 'px';
    });
    table.style.width = widths.reduce((a, b) => a + b, 0) + 'px';
    table.style.tableLayout = 'fixed';
    scroller.scrollLeft = left;
    pin(true);
  }

  function pin(force = false) {
    let offset = 0;
    const widths = [...head.cells].map((th) => th.offsetWidth);
    const available = scroller.clientWidth;
    columns.forEach((c, i) => {
      const pinned = c.pin && offset + widths[i] <= available - 110;
      const left = pinned ? offset + 'px' : '';
      if (force || head.cells[i].style.left !== left) {
        for (const tr of table.rows) {
          if (tr === bands) continue;
          tr.cells[i].classList.toggle('sheet-pin', !!pinned);
          tr.cells[i].style.left = left;
        }
      }
      if (pinned) offset += widths[i];
    });
    followPage();
  }

  // An overflow-x container captures CSS sticky on both axes.
  function followPage() {
    const { top, height } = table.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(scroller).getPropertyValue('--sheet-top')) || 0;
    header.style.transform =
      'translateY(' + Math.max(0, Math.min(inset - top, height - header.offsetHeight)) + 'px)';
  }

  function persist() {
    popup?.close();
    if (sessionView) return;
    try {
      const filters = { ...view.filters };
      for (const c of columns) if (c.private) delete filters[c.key];
      localStorage.setItem(storageKey, JSON.stringify({ ...view, filters }));
    } catch {
      /* In memory only. */
    }
  }
  function collapse(c, fold) {
    view.hidden = view.hidden.filter((k) => k !== c.key);
    if (fold) view.hidden.push(c.key);
    persist();
    layout();
    headers.get(c).firstChild.focus({ preventScroll: true });
  }

  function menu(anchor, title) {
    popup?.close();
    const panel = element('dialog', null, 'sheet-menu');
    popup = panel;
    panel.setAttribute('aria-label', title);
    panel.onclose = () => panel.remove();
    panel.onclick = (e) => {
      if (e.target === panel) panel.close();
    };
    const content = element('div');
    panel.append(content);
    document.body.append(panel);
    const rect = anchor.getBoundingClientRect();
    panel.style.left = Math.max(6, Math.min(rect.left, innerWidth - 310)) + 'px';
    panel.style.top = Math.max(6, Math.min(rect.bottom + 3, innerHeight - 525)) + 'px';
    return content;
  }
  function footer(panel, apply) {
    const actions = element('footer');
    actions.append(
      button('Cancel', () => popup.close()),
      button('OK', apply),
    );
    panel.append(actions);
    popup.showModal();
  }
  function columnsMenu(anchor) {
    const panel = menu(anchor, 'Columns');
    const hiddenKeys = new Set(view.hidden);
    panel.append(element('strong', 'Show columns'));
    for (const c of columns)
      panel.append(
        choice(c.label, !hiddenKeys.has(c.key), (show) =>
          show ? hiddenKeys.delete(c.key) : hiddenKeys.add(c.key),
        ),
      );
    footer(panel, () => {
      view.hidden = [...hiddenKeys];
      persist();
      layout();
    });
  }

  function filterMenu(anchor, c) {
    const panel = menu(anchor, c.label);
    const filter = view.filters[c.key] || {};
    const source = [...records.keys()].filter(
      (r) =>
        (!includeRow || includeRow(r)) &&
        columns.every((other) => other === c || matches(other, r, view.filters[other.key])),
    );
    const colours = [...new Set(source.map((r) => colour(c, r)))];
    const sort = (options) => {
      view.sort = options && { key: c.key, ...options };
      persist();
      applyView();
    };
    const sortColour = select('Sort by colour', colours);
    sortColour.onchange = () => sort({ colour: sortColour.value });
    const filterColour = select('Filter by colour', colours, filter.colour);
    const condition = select('Filter by condition', Object.keys(conditions), filter.condition);
    const query = element('input');
    query.value = filter.query || '';
    query.placeholder = 'Value';
    query.setAttribute('aria-label', 'Condition value');
    condition.onchange = () => {
      query.hidden = conditions[condition.value]?.length !== 2;
    };
    condition.onchange();
    panel.append(
      button('Sort A to Z', () => sort({ direction: 1 })),
      button('Sort Z to A', () => sort({ direction: -1 })),
    );
    if (view.sort) panel.append(button('Clear sort', () => sort(null)));
    if (view.filters[c.key])
      panel.append(
        button('Clear filter', () => {
          delete view.filters[c.key];
          persist();
          applyView();
        }),
      );
    panel.append(
      button('Hide column', () => collapse(c, true)),
      sortColour,
      filterColour,
      condition,
      query,
    );
    const values = [...new Set(source.map((r) => value(c, r)))].sort(compare);
    const chosen = new Set(filter.values || values);
    const list = element('div', null, 'sheet-values');
    const count = element('small');
    const search = element('input');
    search.type = 'search';
    search.placeholder = 'Search';
    search.setAttribute('aria-label', 'Search values');
    const shown = () => values.filter((v) => v.toLowerCase().includes(search.value.toLowerCase()));
    function refresh() {
      const visible = shown();
      count.textContent = 'Displaying ' + visible.length;
      list.replaceChildren(
        ...visible.map((v) =>
          choice(v || '(Blanks)', chosen.has(v), (yes) => (yes ? chosen.add(v) : chosen.delete(v))),
        ),
      );
    }
    search.oninput = refresh;
    const tools = element('div', null, 'sheet-tools');
    tools.append(
      button('Select all', () => {
        shown().forEach((v) => chosen.add(v));
        refresh();
      }),
      button('Clear', () => {
        shown().forEach((v) => chosen.delete(v));
        refresh();
      }),
      count,
    );
    panel.append(element('strong', 'Filter by values'), tools, search, list);
    refresh();
    footer(panel, () => {
      const restricted = values.some((v) => !chosen.has(v));
      if (condition.value || filterColour.value || restricted) {
        view.filters[c.key] = {
          condition: condition.value,
          query: query.value,
          colour: filterColour.value,
          values: restricted ? [...chosen] : null,
        };
      } else delete view.filters[c.key];
      persist();
      applyView();
    });
  }

  function restore() {
    if (!temporary) return;
    const { displayed: original, left, top } = temporary;
    displayed = original;
    temporary = null;
    layout();
    scroller.scrollLeft = left;
    window.scrollTo({ top, behavior: 'instant' });
  }
  function reveal(rowId, field) {
    const row = [...records.keys()].find((r) => String(r.id) === String(rowId));
    const i = columns.findIndex((c) => c.key === field);
    if (!row || i < 0) return;
    const original = temporary?.displayed || displayed;
    temporary ??= { displayed: original, left: scroller.scrollLeft, top: window.scrollY };
    temporary.field = field;
    displayed = original.includes(row) ? original.slice() : [...original, row];
    layout();
    const td = records.get(row).cells[i];
    td.scrollIntoView({ block: 'center', inline: 'center' });
    td.querySelector('input,select,textarea,button')?.focus({ preventScroll: true });
  }

  applyView();
  scroller.scrollLeft = previousLeft;
  const resize = new ResizeObserver(() => pin());
  resize.observe(scroller);
  window.addEventListener('scroll', followPage, { passive: true });
  return {
    compact,
    refresh: applyView,
    matchesColumns,
    reveal,
    restore,
    append,
    columnsMenu,
    visibleRows: () => displayed.slice(),
    visibleColumns: () => columns.filter((c) => !hidden(c)),
    destroy() {
      popup?.close();
      resize.disconnect();
      window.removeEventListener('scroll', followPage);
    },
  };
}
