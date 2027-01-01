import { button, el, modal } from './ui.js';
import { sheet } from './table.js';
import { excelButtons, excelExport } from './excel.js';

export const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
export const plusDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
export function pick(label, options, value, onchange) {
  const select = el('select');
  select.setAttribute('aria-label', label);
  for (const option of options) {
    const [id, text] = Array.isArray(option) ? option : [option, option];
    select.add(new Option(text, id));
  }
  if (value !== undefined) select.value = value;
  if (onchange) select.onchange = () => onchange(select.value);
  return select;
}
export function dateControl(label, value, change) {
  const field = el('input');
  field.type = 'date';
  field.value = value;
  field.setAttribute('aria-label', label);
  field.onchange = () => {
    if (field.value) change(field.value);
  };
  return field;
}
export function requiredDate(label, read, change, onInvalid) {
  const field = dateControl(label, read(), value => {
    // Chromium emits change for each digit while typing a year. Redrawing
    // on a partial year detaches the input before the next keystroke.
    if (field.validity.valid) change(value);
  });
  field.min = '2000-01-01';
  field.max = '2099-12-31';
  field.onblur = () => {
    if (field.value && field.validity.valid) return;
    const invalid = field.value;
    field.value = read();
    if (invalid) onInvalid?.(invalid);
  };
  return field;
}
export function weekControl(value, change) {
  return requiredDate('Week containing', () => value, change, change);
}
export function form(title, fields, values, submit, action = 'Save changes', extraAction) {
  const dialog = modal(title);
  const inputs = {};
  for (const [key, label, type = 'text', extra] of fields) {
    const initial = values[key] ?? '';
    let input;
    if (Array.isArray(type) || type === 'area') {
      const wrapper = el('label', label);
      input = type === 'area' ? el('textarea') : pick(label, type, initial);
      if (type === 'area') input.value = initial;
      wrapper.append(input);
      dialog.add(wrapper);
    } else {
      input = dialog.field(label, initial, type);
      if (type === 'checkbox') input.checked = !!initial;
    }
    Object.assign(input, extra || {});
    inputs[key] = input;
  }
  dialog.submit(action, async () =>
    submit(
      Object.fromEntries(
        Object.entries(inputs).map(([k, v]) => [k, v.type === 'checkbox' ? v.checked : v.value.trim()]),
      ),
    ),
  );
  if (extraAction) dialog.actions.prepend(extraAction(dialog));
  dialog.show();
  return inputs;
}
export function confirmAction(title, detail, action, fn) {
  const dialog = modal(title);
  dialog.add(el('p', detail));
  dialog.submit(action, fn);
  dialog.show();
}
export function actions(...buttons) {
  const group = el('div', null, 'buttons');
  group.append(...buttons.filter(Boolean));
  return group;
}
export function panel(root, email) {
  const tabs = el('div', null, 'toolbar'),
    tools = el('div', null, 'toolbar'),
    controls = el('div', null, 'toolbar'),
    grid = el('div');
  root.replaceChildren(tabs, tools, controls, grid);
  let table;
  function render(name, rows, fields, options = {}) {
    table?.destroy();
    const columns = fields.map(([key, label, render, value, tooltip], index) => ({
      tooltip,
      key,
      label,
      pin: index === 0,
      render,
      ...(key === 'actions' ? {} : { value: value || ((row) => row[key] ?? '') }),
    }));
    let records;
    table = sheet(grid, {
      key: email + ':' + name,
      rows,
      columns,
      sessionView: { hidden: [], filters: {}, sort: null },
      afterLayout: (displayed, byRow) => {
        records = byRow;
        options.onVisibleCount?.(displayed.length);
        options.onVisibleRows?.(displayed, byRow);
      },
    });
    const args = { name, rows, columns, sheet: table, ...options };
    controls.replaceChildren(
      button('Fit', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      options.onImport ? excelButtons(args) : excelExport(args),
    );
    return { node: grid.querySelector('table'), records, refresh: table.refresh };
  }
  return {
    tabs,
    tools,
    render,
    showContent(content) {
      table?.destroy();
      table = null;
      controls.replaceChildren();
      grid.replaceChildren(content);
    },
    destroy() {
      table?.destroy();
    },
  };
}
