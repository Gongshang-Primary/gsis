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
// Multi-valued columns keep their display text for sorting, conditions and export.
function filterValues(c, r) {
  const items = c.filterValues?.(r);
  return items?.length ? items : [value(c, r)];
}
function matches(c, r, filter) {
  if (!filter) return true;
  const x = value(c, r);
  return (
    (!filter.values || filterValues(c, r).some((item) => filter.values.includes(item))) &&
    (!filter.colour || filter.colour === colour(c, r)) &&
    (!filter.condition || conditions[filter.condition](x.toLowerCase(), filter.query.toLowerCase()))
  );
}

// Keep the native bottom scrollbar. The second scrollport has a permanent
// thumb even when the platform hides native bars until the user scrolls.
const tableScrolls = new WeakMap();
let nextScrollId = 0;
// Single-row strips can pass null to opt out of tracking vertical page scroll.
export function installTableScroll(host, content = host.querySelector('table'), header = content?.tHead ?? undefined) {
  if (!content) return;
  const prior = tableScrolls.get(host);
  if (prior?.content === content && prior?.header === header && prior?.bar.parentElement === host) {
    prior.refresh();
    return prior;
  }
  prior?.destroy();
  const bar = element('div', null, 'sheet-scroll-top');
  const track = element('div', null, 'sheet-scroll-track');
  const thumb = element('div', null, 'sheet-scroll-thumb');
  host.classList.add('sheet-scroll-host');
  header?.classList.add('sheet-scroll-header');
  content.id ||= 'sheet-content-' + ++nextScrollId;
  bar.hidden = true;
  bar.tabIndex = 0;
  bar.setAttribute('role', 'scrollbar');
  bar.setAttribute('aria-label', 'Scroll table horizontally');
  bar.setAttribute('aria-orientation', 'horizontal');
  bar.setAttribute('aria-controls', content.id);
  bar.setAttribute('aria-valuemin', '0');
  track.append(thumb);
  bar.append(track);
  host.prepend(bar);

  let maximum = 0, travel = 0, drag, clip, height = 0, frame, observed = false;
  let mirroredLeft = 0;
  function sync() {
    const left = Math.max(0, Math.min(maximum, host.scrollLeft));
    if (bar.scrollLeft !== left) bar.scrollLeft = left;
    mirroredLeft = bar.scrollLeft;
    thumb.style.transform = 'translateX(' + (maximum ? Math.round(left * travel / maximum) : 0) + 'px)';
    bar.setAttribute('aria-valuenow', String(Math.round(left)));
  }
  function move(left) {
    host.scrollLeft = Math.max(0, Math.min(maximum, left));
    sync();
  }
  host.addEventListener('scroll', sync, { passive: true });
  bar.onscroll = () => {
    // Ignore a mirrored scroll event arriving after the next drag step.
    if (bar.scrollLeft !== mirroredLeft && bar.scrollLeft !== host.scrollLeft) move(bar.scrollLeft);
  };
  bar.onkeydown = (event) => {
    const page = Math.round(host.clientWidth * 0.9);
    const target = {
      Home: 0, End: maximum, ArrowLeft: host.scrollLeft - 40, ArrowRight: host.scrollLeft + 40,
      PageUp: host.scrollLeft - page, PageDown: host.scrollLeft + page,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    move(target);
  };
  bar.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0 || !travel) return;
    bar.setPointerCapture(event.pointerId);
    if (event.target !== thumb)
      move((event.clientX - bar.getBoundingClientRect().left - thumb.offsetWidth / 2) * maximum / travel);
    drag = { x: event.clientX, left: host.scrollLeft, id: event.pointerId };
  };
  bar.onpointermove = (event) => {
    if (drag?.id === event.pointerId && travel)
      move(drag.left + (event.clientX - drag.x) * maximum / travel);
  };
  bar.onlostpointercapture = () => { drag = null; };

  // overflow-x captures sticky on both axes. Move its sticky inset only
  // when an outer scroll moves this grid under the page or dialog edge.
  function follow(event) {
    if (event && event.target !== window && (event.target === host || !event.target.contains(host))) return;
    const inset = parseFloat(getComputedStyle(host).getPropertyValue('--sheet-top')) || 0;
    const edge = Math.max(0, clip ? clip.getBoundingClientRect().top + clip.clientTop : 0);
    const shift = Math.max(0, Math.min(host.clientHeight - height,
      edge + inset - host.getBoundingClientRect().top - host.clientTop));
    // Scope frequent page scroll changes to the two moving elements. Updating
    // their shared ancestor also restyles every body cell in a large report.
    const offset = shift + 'px';
    bar.style.setProperty('--sheet-scroll-shift', offset);
    if (header) header.style.setProperty('--sheet-scroll-shift', offset);
    else if (host.classList.contains('level-sheets'))
      host.style.setProperty('--sheet-scroll-shift', offset);
  }
  function refresh() {
    if (bar.parentElement !== host || !host.contains(content)) return destroy();
    const width = host.clientWidth;
    if (!width) {
      window.removeEventListener('scroll', follow, true);
      return;
    }
    maximum = Math.max(0, host.scrollWidth - width);
    bar.hidden = !maximum;
    bar.setAttribute('aria-valuemax', String(maximum));
    if (maximum) {
      const size = bar.clientWidth;
      const grip = Math.min(size, Math.max(30, Math.round(size * width / host.scrollWidth)));
      track.style.width = size + maximum + 'px';
      thumb.style.width = grip + 'px';
      travel = size - grip;
    }
    const headerHeight = header?.offsetHeight || 0;
    height = bar.offsetHeight + headerHeight;
    host.style.setProperty('--sheet-scroll-height', bar.offsetHeight + 'px');
    host.style.setProperty('--sheet-header-height', headerHeight + 'px');
    if (header !== null && (header || maximum)) {
      clip = host.parentElement;
      while (clip && !/auto|scroll/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement;
      if (observed) window.addEventListener('scroll', follow, { passive: true, capture: true });
      follow();
    } else window.removeEventListener('scroll', follow, true);
    sync();
  }
  function destroy() {
    if (tableScrolls.get(host)?.bar !== bar) return;
    resize.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', follow, true);
    host.removeEventListener('scroll', sync);
    bar.remove();
    host.classList.remove('sheet-scroll-host');
    header?.classList.remove('sheet-scroll-header');
    header?.style.removeProperty('--sheet-scroll-shift');
    for (const key of ['--sheet-scroll-height', '--sheet-header-height', '--sheet-scroll-shift'])
      host.style.removeProperty(key);
    tableScrolls.delete(host);
  }
  const view = { refresh, destroy, bar, header, content };
  tableScrolls.set(host, view);
  // Showing or hiding the bar changes the host height. Make that change
  // outside the resize delivery and release removed views even on hidden tabs.
  const resize = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    if (bar.parentElement !== host || !host.contains(content)) return destroy();
    observed = !!host.clientWidth;
    if (!observed) window.removeEventListener('scroll', follow, true);
    else frame = requestAnimationFrame(refresh);
  });
  for (const node of [content, host, header, bar]) if (node) resize.observe(node);
  refresh();
  return view;
}

// Views last for this page visit only, including redraws of an existing grid.
const visits = new WeakMap();
export function sheet(container, { key, columns, rows, defaultOrder, afterLayout, sessionView, includeRow, omitFolded }) {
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
  const visit = visits.get(container);
  const previousLeft = container.querySelector('.sheet-scroll')?.scrollLeft || 0;
  const view = sessionView ??
    (visit?.key === key ? visit?.view : null) ?? { hidden: [], filters: {}, sort: null };
  visits.set(container, { key, view });
  let displayed = [],
    temporary = null,
    popup;
  // A read only directory uses a separate picker for hidden columns. Keep
  // their data for sorting and filtering, without building invisible cells.
  const project = omitFolded && !grouped;
  const renderedColumns = () => project ? columns.filter((c) => !hidden(c)) : columns;
  let rendered = renderedColumns();
  scroller.append(table);
  container.replaceChildren(scroller);

  function append(row) {
    const tr = body.insertRow();
    tr.classList.toggle('sheet-inactive', !!row.inactive);
    records.set(row, tr);
    fillCells(tr, row);
    displayed.push(row);
    if (temporary) temporary.displayed.push(row);
  }
  function fillCells(tr, row) {
    for (const c of rendered) {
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
  }
  rows.forEach(append);

  const matchesColumns = (row) => columns.every((c) => matches(c, row, view.filters[c.key]));
  function selectRows() {
    temporary = null;
    const filters = columns.filter((c) => view.filters[c.key]);
    displayed = [...records.keys()].filter((r) => (!includeRow || includeRow(r)) &&
      filters.every((c) => matches(c, r, view.filters[c.key])));
    const sort = view.sort;
    const c = columns.find((col) => col.key === sort?.key);
    displayed.sort((a, b) => {
      if (!!a.inactive !== !!b.inactive) return a.inactive ? 1 : -1;
      if (a.inactive) return compare(a.name ?? '', b.name ?? '');
      if (!c) return defaultOrder?.(a, b) ?? 0;
      if (sort.colour) return Number(colour(c, b) === sort.colour) - Number(colour(c, a) === sort.colour);
      return compare(c.sortValue?.(a) ?? value(c, a), c.sortValue?.(b) ?? value(c, b)) * sort.direction;
    });
  }

  function applyView() {
    selectRows();
    layout();
  }

  function hidden(c) {
    return view.hidden.includes(c.key) && temporary?.field !== c.key;
  }

  function foldCell(cell, folded) {
    cell.classList.toggle('sheet-folded', folded);
    cell.setAttribute('aria-hidden', String(folded));
  }

  function showRows() {
    const visible = new Set(displayed);
    for (const [r, tr] of records) {
      const hide = !visible.has(r);
      if (tr.hidden !== hide) tr.hidden = hide;
    }
    // Restoring filtered rows can expose rows outside the current sort order.
    let i = 0;
    for (const tr of body.rows) {
      if (tr.hidden) continue;
      if (tr !== records.get(displayed[i++])) {
        body.append(...displayed.map((r) => records.get(r)));
        break;
      }
    }
  }

  function layout() {
    const left = headers.size ? scroller.scrollLeft : 0;
    showRows();
    headers.clear();
    const next = renderedColumns();
    if (next.length !== rendered.length || next.some((c, i) => c !== rendered[i])) {
      rendered = next;
      for (const [row, tr] of records) {
        tr.replaceChildren();
        fillCells(tr, row);
      }
    }
    head.replaceChildren();
    bands?.replaceChildren();
    rendered.forEach((c, i) => {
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
      if (!project) for (const tr of records.values()) foldCell(tr.cells[i], folded);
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
    measure(left);
  }

  function measure(left) {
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
    rendered.forEach((c, i) => {
      const pinned = c.pin && offset + widths[i] <= available - 110;
      const left = pinned ? offset + 'px' : '';
      if ((force && (!project || c.pin)) || head.cells[i].style.left !== left) {
        for (const tr of table.rows) {
          if (tr === bands) continue;
          tr.cells[i].classList.toggle('sheet-pin', !!pinned);
          tr.cells[i].style.left = left;
        }
      }
      if (pinned) offset += widths[i];
    });
    // Keep keyboard focus and scrollIntoView targets clear of frozen columns.
    scroller.style.scrollPaddingInlineStart = offset + 'px';
    scroller.style.setProperty('--sheet-unpinned-width', Math.max(0, available - offset) + 'px');
    if (force) scrolling?.refresh();
  }

  function collapse(c, fold) {
    view.hidden = view.hidden.filter((k) => k !== c.key);
    if (fold) view.hidden.push(c.key);
    popup?.close();
    layout();
    headers.get(c)?.firstChild.focus({ preventScroll: true });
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
      popup?.close();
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
      popup?.close();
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
          popup?.close();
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
    const values = [...new Set(source.flatMap((r) => filterValues(c, r)))].sort(compare);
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
      const hint = !visible.length && c.emptyFilterHint?.(search.value);
      if (hint) list.append(element('p', hint, 'muted'));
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
      popup?.close();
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
    const td = records.get(row).cells[rendered.indexOf(columns[i])];
    td.scrollIntoView({ block: 'center', inline: 'center' });
    td.querySelector('input,select,textarea,button')?.focus({ preventScroll: true });
  }

  // Class info has one horizontal scrollport shared by all six levels.
  let scrolling;
  applyView();
  if (!scroller.closest('.level-sheets')) scrolling = installTableScroll(scroller, table);
  scroller.scrollLeft = previousLeft;
  const resize = new ResizeObserver(() => pin());
  resize.observe(scroller);
  return {
    compact: () => measure(scroller.scrollLeft),
    refresh: applyView,
    refilter() {
      selectRows();
      showRows();
      return displayed;
    },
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
      scrolling?.destroy();
    },
  };
}
