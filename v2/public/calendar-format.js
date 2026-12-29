import { el, button, modal } from './ui.js';
import { actions, confirmAction, form, pick, today } from './suite-calendar-ui.js';
import { systemRules } from './suite-calendar-policy.js';

const lower = (s) => (s || '').toLowerCase();
const validColour = (s) => /^#[\da-f]{6}$/i.test(s);
const colours = ['fill', 'text', 'border'];
const rulesFor = (year) => year.formatting ?? systemRules();
const locked = (rule) => rule.id.startsWith('SYS_');
const systemNames = {
  SYS_TODAY: 'Today',
  SYS_WEEKEND: 'Weekend',
  SYS_RAMADAN: 'Ramadan',
  SYS_PSLE: 'PSLE',
};
const drafts = new WeakMap();

export function tagOptions(current, existing = '') {
  const tags = (current.glossary || []).filter((t) => t.active || lower(t.tag) === lower(existing));
  return [
    ['', 'Choose tag…'],
    ...tags.map((t) => [
      lower(existing) === lower(t.tag) ? existing : t.tag,
      '[' + t.tag + '] ' + t.meaning + (t.active ? '' : ' (inactive)'),
    ]),
  ];
}

function paint(node, style) {
  if (validColour(style.fill)) node.style.backgroundColor = style.fill;
  if (validColour(style.text)) node.style.color = style.text;
  if (validColour(style.border)) {
    node.style.borderColor = style.border;
    node.style.boxShadow = 'inset 0 0 0 2px ' + style.border;
  }
  return node;
}

function eventMatch(rule, event) {
  switch (rule.type) {
    case 'tag':
      return lower(rule.value) === lower(event.tag);
    case 'title':
      return lower(event.title).includes(lower(rule.value));
    case 'lane':
      return rule.value === event.lane;
    default:
      return false;
  }
}

// Priority applies independently to each colour. A text-only rule leaves
// backgrounds and borders from lower-priority rules intact.
export function calendarFormatter(current) {
  const rules = rulesFor(current).filter((rule) => rule.active);
  const now = today();
  const todayBorder = rules.find((r) => r.type === 'today')?.border;
  // A year can have fifty lanes. Resolve a day once per draw, not once per cell.
  const dateStyles = new Map();
  const ranges = new Map();
  for (const rule of rules) {
    if (rule.type === 'date') ranges.set(rule, rule.value.split('|'));
    if (rule.type === 'ramadan' && current.ramadan)
      ranges.set(rule, [current.ramadan.start, current.ramadan.end]);
  }
  function apply(node, date, events) {
    if (date === now && validColour(todayBorder)) {
      node.classList.add('calendar-screen-today');
      node.style.setProperty('--calendar-today', todayBorder);
    }
    const plainDay = date && !events.length;
    if (plainDay && dateStyles.has(date)) return paint(node, dateStyles.get(date));
    const style = {};
    const weekend = date && [0, 6].includes(new Date(date).getUTCDay());
    for (const rule of rules) {
      if (rule.type === 'today') continue;
      const range = ranges.get(rule);
      const dayMatch =
        date && (range ? date >= range[0] && date <= range[1] : rule.type === 'weekend' && weekend);
      if (!dayMatch && !events.some((event) => eventMatch(rule, event))) continue;
      for (const key of colours) if (!style[key] && validColour(rule[key])) style[key] = rule[key];
    }
    if (plainDay) dateStyles.set(date, style);
    return paint(node, style);
  }
  return {
    day: (node, date, events = []) => apply(node, date, events),
    event: (node, event) => apply(node, null, [event]),
    label: (event) => (event.tag ? '[' + event.tag + '] ' + event.title : event.title),
  };
}

function glossary({ board, current, admin, save }) {
  const tags = current.glossary || [];
  const fmt = calendarFormatter(current);
  function edit(row) {
    const fields = form(
      row ? 'Edit Tag' : 'Add Tag',
      [
        [
          'tag',
          'Tag',
          'text',
          { maxLength: 22, required: true, readOnly: !!row, placeholder: '[SDT] or SDT' },
        ],
        ['meaning', 'Meaning', 'area', { required: true, maxLength: 500 }],
        ['active', 'Active', 'checkbox'],
      ],
      row || { active: true },
      ({ tag, meaning, active }) => {
        tag = tag.replace(/^\[(.*)\]$/, '$1').trim();
        if (!tag || tag.length > 20 || /[\[\]]/.test(tag))
          throw Error('Enter a tag of 1 to 20 characters.');
        if (!meaning) throw Error('Enter the meaning.');
        return save((y) => {
          const list = (y.glossary ??= []);
          if (list.some((t) => t.id !== row?.id && lower(t.tag) === lower(tag)))
            throw Error('This tag already exists.');
          if (row)
            Object.assign(
              list.find((t) => t.id === row.id),
              { meaning, active },
            );
          else list.push({ id: crypto.randomUUID(), tag, meaning, active });
        }, 'Glossary saved.');
      },
      'Apply Tag',
    );
    fields.active.closest('label').classList.add('cf-check');
    fields.meaning.classList.add('cf-meaning');
  }
  function remove(row) {
    confirmAction('Delete [' + row.tag + ']?', row.meaning, 'Delete', () =>
      save((y) => {
        const matches = (value) => lower(value) === lower(row.tag);
        if (
          y.events.some((e) => matches(e.tag)) ||
          rulesFor(y).some((r) => !locked(r) && r.type === 'tag' && matches(r.value))
        )
          throw Error('This tag is in use. Mark it inactive to keep existing references.');
        y.glossary = y.glossary.filter((t) => t.id !== row.id);
      }, 'Tag deleted.'),
    );
  }
  const fields = [
    ['tag', 'Tag', (row) => fmt.event(el('strong', '[' + row.tag + ']', 'cf-sample'), { tag: row.tag })],
    ['meaning', 'Meaning'],
  ];
  if (admin) {
    board.tools.append(button('Add Tag', () => edit(), 'primary'));
    fields.push(
      ['active', 'Status', null, (row) => (row.active ? 'Active' : 'Inactive')],
      [
        'actions',
        'Actions',
        (row) =>
          actions(
            button('Edit', () => edit(row)),
            button('Delete', () => remove(row), 'danger'),
          ),
      ],
    );
  }
  board.render(
    'Glossary',
    tags.filter((t) => admin || t.active).map((t) => ({ ...t, inactive: !t.active })),
    fields,
  );
}

function dateLimits(year) {
  return { min: year + '-01-01', max: year + '-12-31' };
}

function ramadanDates({ year, current, save }) {
  form(
    'Ramadan dates',
    [
      ['start', 'Start date', 'date', dateLimits(year)],
      ['end', 'End date', 'date', dateLimits(year)],
    ],
    current.ramadan || {},
    ({ start, end }) => {
      if (!!start !== !!end || end < start) throw Error('Enter both dates in order, or clear both.');
      return save((y) => {
        if (start) y.ramadan = { start, end };
        else delete y.ramadan;
      }, 'Ramadan dates saved.');
    },
    'Apply changes',
  );
}

function describe(rule, current) {
  switch (rule.type) {
    case 'tag':
      return 'Tag [' + rule.value + ']';
    case 'title':
      return 'Title contains “' + rule.value + '”';
    case 'lane':
      return 'Lane · ' + rule.value;
    case 'date':
      return rule.value.replace('|', ' to ');
    case 'today':
      return 'Current date · screen only';
    case 'weekend':
      return 'Saturday or Sunday';
    case 'ramadan':
      return current.ramadan
        ? current.ramadan.start + ' to ' + current.ramadan.end
        : 'Set Ramadan dates';
  }
}

function colourPicker(key, value) {
  const label = key[0].toUpperCase() + key.slice(1);
  const group = el('div', null, 'cf-colour');
  const enabled = el('input');
  enabled.type = 'checkbox';
  enabled.checked = !!value;
  const title = el('label', null, 'cf-check');
  title.append(enabled, label);
  const swatch = el('input');
  swatch.type = 'color';
  swatch.setAttribute('aria-label', label + ' colour');
  const hex = el('input');
  hex.type = 'text';
  hex.maxLength = 7;
  hex.setAttribute('aria-label', label + ' hex');
  swatch.value = hex.value = value || (key === 'fill' ? '#FFF2CC' : '#12324B');
  swatch.oninput = () => {
    hex.value = swatch.value.toUpperCase();
    enabled.checked = true;
  };
  hex.oninput = () => {
    enabled.checked = true;
    if (validColour(hex.value)) swatch.value = hex.value;
  };
  group.append(title, swatch, hex);
  return { group, read: () => (enabled.checked ? hex.value.toUpperCase() : '') };
}

function editRule({ current, year, save }, rule) {
  const m = modal((rule ? 'Edit' : 'Add') + ' Conditional Formatting Rule');
  m.error.closest('dialog').classList.add('cf-dialog');
  const tags = tagOptions(current, rule?.type === 'tag' ? rule.value : '');
  const type = pick(
    'Match type',
    [
      ['tag', 'Glossary tag'],
      ['lane', 'Display lane'],
      ['title', 'Title contains'],
      ['date', 'Date range'],
      ['weekend', 'Weekend'],
    ],
    rule?.type || (tags.length > 1 ? 'tag' : 'lane'),
  );
  const tag = pick('Glossary tag', tags, rule?.type === 'tag' ? rule.value : tags[1]?.[0]);
  const lane = pick('Display lane', current.lanes, rule?.type === 'lane' ? rule.value : undefined);
  const title = el('input');
  title.maxLength = 200;
  title.value = rule?.type === 'title' ? rule.value : '';
  const interval = el('div', null, 'cf-dates');
  const [start = '', end = ''] = rule?.type === 'date' ? rule.value.split('|') : [];
  const from = Object.assign(el('input'), { type: 'date', value: start, ...dateLimits(year) });
  const until = Object.assign(el('input'), { type: 'date', value: end, ...dateLimits(year) });
  function field(name, input) {
    const label = el('label', name);
    label.append(input);
    return label;
  }
  interval.append(field('Start date', from), field('End date', until));
  const inputs = {
    tag: field('Glossary tag', tag),
    lane: field('Display lane', lane),
    title: field('Title contains', title),
    date: interval,
  };
  m.add(field('Match type', type), ...Object.values(inputs));
  type.onchange = () => {
    for (const [key, container] of Object.entries(inputs)) {
      container.hidden = key !== type.value;
      for (const control of container.querySelectorAll('input,select'))
        control.disabled = container.hidden;
    }
  };
  type.onchange();
  const defaultStyle = rule || { fill: '#FFF2CC' };
  const pickers = colours.map((key) => colourPicker(key, defaultStyle[key]));
  const sample = el('strong', 'Sample event', 'cf-sample');
  const coloursBlock = el('div', null, 'cf-colours');
  const read = () => Object.fromEntries(colours.map((k, i) => [k, pickers[i].read()]));
  coloursBlock.append(...pickers.map((p) => p.group), sample);
  coloursBlock.oninput = () => {
    sample.removeAttribute('style');
    paint(sample, read());
  };
  coloursBlock.oninput();
  m.add(coloursBlock);
  const notes = m.field('Rule name / note', rule?.notes || '');
  notes.maxLength = 500;
  const active = m.field('Active', '', 'checkbox');
  active.checked = rule?.active ?? true;
  active.closest('label').classList.add('cf-check');
  m.submit('Apply Rule', () => {
    if (type.value === 'date' && (!from.value || !until.value || until.value < from.value))
      throw Error('Enter both dates in order.');
    const value = {
      tag: tag.value,
      lane: lane.value,
      title: title.value.trim(),
      date: from.value + '|' + until.value,
      weekend: '',
    }[type.value];
    if (!value && type.value !== 'weekend')
      throw Error(
        type.value === 'tag' && tags.length === 1
          ? 'Add an active tag in Glossary first.'
          : 'Choose a match value.',
      );
    const style = read();
    if (!Object.values(style).some(Boolean)) throw Error('Select a colour.');
    if (Object.values(style).some((c) => c && !validColour(c)))
      throw Error('Use six digit colours such as #FFF2CC.');
    return save((y) => {
      const list = (y.formatting ??= systemRules());
      const next = {
        id: rule?.id || crypto.randomUUID(),
        type: type.value,
        value,
        notes: notes.value.trim(),
        active: active.checked,
        ...style,
      };
      if (!rule) list.unshift(next);
      else {
        const index = list.findIndex((r) => r.id === rule.id);
        if (index === -1)
          throw Error('This rule has been removed. Refresh to review the current rules.');
        list[index] = next;
      }
    }, 'Rule saved.');
  });
  m.show();
}

function formatting(options) {
  const { board, current, ctx, year, save } = options;
  const original = rulesFor(current);
  const savedIds = original.map((r) => r.id);
  const pending = drafts.get(board);
  const lookup = new Map(original.map((rule) => [rule.id, rule]));
  // Keep a local priority draft through live redraws, but never overwrite a
  // different ordering or remove rules added by another administrator.
  let order = [...savedIds];
  if (pending?.year === year) {
    if (JSON.stringify(pending.savedIds) === JSON.stringify(savedIds)) order = pending.order;
    else {
      drafts.delete(board);
      ctx.status('Rule order changed. Review the current order before editing.');
    }
  }
  const add = button('Add Rule', () => editRule(options), 'primary');
  const dates = button('Ramadan dates', () => ramadanDates(options));
  const reset = button('Reset order', () => {
    order = [...savedIds];
    render();
  });
  let saving = false;
  const apply = button(
    'Apply Priority Order',
    async () => {
      saving = true;
      reset.disabled = apply.disabled = true;
      try {
        const reordered = order.map((id) => lookup.get(id));
        drafts.delete(board);
        await save((y) => {
          y.formatting = reordered;
        }, 'Priority saved.');
      } catch (error) {
        drafts.set(board, { year, savedIds, order });
        saving = false;
        reset.disabled = apply.disabled = false;
        ctx.status(error.message);
      }
    },
    'primary',
  );
  const notice = el('span', null, 'cf-notice');
  notice.setAttribute('role', 'status');
  board.tools.append(add, dates, apply, reset, notice);
  function move(id, index) {
    const old = order.indexOf(id);
    if (saving || old < 0 || index === old || index < 0 || index >= order.length) return;
    order.splice(index, 0, ...order.splice(old, 1));
    render();
  }
  function remove(rule) {
    confirmAction('Delete rule?', describe(rule, current), 'Delete', () =>
      save((y) => {
        y.formatting = rulesFor(y).filter((r) => r.id !== rule.id);
      }, 'Rule deleted.'),
    );
  }
  function render() {
    const dirty = order.some((id, i) => id !== savedIds[i]);
    if (dirty) drafts.set(board, { year, savedIds, order });
    else drafts.delete(board);
    apply.disabled = reset.disabled = !dirty;
    add.disabled = dates.disabled = dirty;
    notice.textContent = dirty
      ? 'Unsaved priority changes'
      : 'Top rule wins each colour. Drag or use the arrows.';
    const rows = order.map((id, i) => {
      const rule = lookup.get(id);
      return {
        ...rule,
        priority: i + 1,
        name: systemNames[id] || rule.notes || 'Custom rule',
        condition: describe(rule, current),
        inactive: !rule.active,
      };
    });
    let dragging = null;
    function priority(rule) {
      const handle = el('strong', '☰ ' + rule.priority, 'cf-handle');
      handle.title = 'Drag to change priority';
      handle.draggable = true;
      handle.ondragstart = (e) => {
        dragging = rule.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', rule.id);
      };
      handle.ondragend = () => {
        dragging = null;
      };
      const arrow = (direction, text, name) => {
        const index = rule.priority - 1 + direction;
        const b = button(text, () => move(rule.id, index));
        b.disabled = index < 0 || index >= rows.length;
        b.setAttribute('aria-label', 'Move ' + rule.name + ' ' + name);
        return b;
      };
      const group = actions(handle, arrow(-1, '↑', 'up'), arrow(1, '↓', 'down'));
      group.classList.add('cf-priority');
      return group;
    }
    function sample(rule) {
      const preview = paint(el('span', 'Sample event', 'cf-sample'), rule);
      preview.title = colours
        .filter((key) => rule[key])
        .map((key) => key + ' ' + rule[key])
        .join(' · ');
      return preview;
    }
    function tools(rule) {
      if (locked(rule)) return el('small', 'System');
      const edit = button('Edit', () => editRule(options, rule));
      const del = button('Delete', () => remove(rule), 'danger');
      edit.disabled = del.disabled = dirty;
      return actions(edit, del);
    }
    const oldGrid = board.tools.parentElement.querySelector('.sheet-scroll');
    const scroll = oldGrid?.scrollTop || 0;
    board.render('Conditional Formatting', rows, [
      ['priority', 'Priority', priority],
      ['name', 'Rule'],
      ['condition', 'Match'],
      ['sample', 'Preview', sample, (r) => colours.map((key) => r[key]).join(' / ')],
      ['active', 'Status', null, (r) => (r.active ? 'Active' : 'Inactive')],
      ['actions', 'Actions', tools],
    ]);
    const grid = board.tools.parentElement.querySelector('.sheet-scroll');
    grid.scrollTop = scroll;
    for (const tr of grid.querySelectorAll('tbody tr')) {
      tr.ondragover = (e) => {
        if (dragging) {
          e.preventDefault();
          tr.classList.add('cf-drop-target');
        }
      };
      tr.ondragleave = () => tr.classList.remove('cf-drop-target');
      tr.ondrop = (e) => {
        if (!dragging) return;
        e.preventDefault();
        tr.classList.remove('cf-drop-target');
        move(dragging, order.indexOf(tr.cells[0].dataset.row));
      };
    }
  }
  render();
}

export function calendarSettings(options) {
  if (options.tab === 'Glossary') return glossary(options);
  if (options.admin && options.tab === 'Conditional Formatting') return formatting(options);
}
