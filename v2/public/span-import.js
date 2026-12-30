import { excelButtons } from './excel.js';
import { el, modal } from './ui.js';
import { spanError } from './span-policy.js';

export function importedLines(staff, links, matrix) {
  const names = new Map(), seen = new Set(), next = { ...links };
  for (const { id, name } of staff.values()) names.set(name, names.has(name) ? null : id);
  for (const [i, [name, manager]] of matrix.entries()) {
    const id = names.get(name), ro = names.get(manager);
    if (!id || (manager && !ro)) throw Error('Unknown or ambiguous name in row ' + (i + 1) + '. Use the exact exported names.');
    if (seen.has(id)) throw Error('Repeated officer in row ' + (i + 1) + '.');
    seen.add(id);
    if (manager) next[id] = ro;
    else delete next[id];
  }
  const error = spanError(staff, next);
  if (error) throw Error(error);
  return next;
}

export function reportingExcel(staff, links, apply) {
  const rows = [...staff.values()];
  const columns = [
    { label: 'Officer', value: (o) => o.name },
    { label: 'Reporting officer', value: (o) => staff.get(links[o.id])?.name || '' },
  ];
  return excelButtons({
    name: 'Reporting lines', rows, columns, maxRows: 1000,
    sheet: { visibleRows: () => rows, visibleColumns: () => columns },
    hint: 'Use exact exported names. Blank Reporting officer clears a link. Omitted officers keep their current links.',
    previewText: 'Review the full draft. Highlighted reporting officers will change. Apply to draft, then Save changes.',
    validate(matrix) {
      const next = importedLines(staff, links, matrix);
      return rows.map((o) => [o.name, staff.get(next[o.id])?.name || '']);
    },
    onImport(matrix) {
      apply(importedLines(staff, links, matrix));
    },
  });
}

export function reportingPicker(options, selected, links, stage) {
  const m = modal('Reporting contacts');
  m.add(el('p', 'Selected contacts appear in Span only. School leaders start in Layer 1. Clear their reporting lines before removing them.'));
  const search = m.field('Find a contact', '', 'search'), list = el('div', null, 'preview');
  const known = new Map(options.map((o) => [o.id, o]));
  const previous = new Map(selected.map((o) => [o.id, o]));
  const rows = [...options, ...selected.filter((o) => !known.has(o.id))]
    .sort((a, b) => Number(b.leader) - Number(a.leader) || a.name.localeCompare(b.name));
  const checks = rows.map((o) => {
    const prior = previous.get(o.id);
    const status = !known.has(o.id) ? 'Unavailable, clear selection' :
      prior && (o.name !== prior.name || o.role !== prior.role || o.leader !== prior.leader) ? 'Updated' : '';
    const label = el('label', [o.name, o.leader && 'SL', o.role, status].filter(Boolean).join(' · '));
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!prior;
    checkbox.style.width = 'auto';
    label.style.display = 'flex';
    label.prepend(checkbox);
    list.append(label);
    return { label, checkbox, o };
  });
  search.oninput = () => {
    for (const { label } of checks)
      label.hidden = !label.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
  };
  m.add(list);
  if (!checks.length) m.add(el('p', 'No eligible contacts outside this plan.'));
  m.submit('Apply to draft', () => {
    const chosen = checks.filter(({ checkbox }) => checkbox.checked).map(({ o }) => o);
    if (chosen.some((o) => !known.has(o.id))) throw Error('Clear unavailable contacts before applying.');
    for (const o of selected)
      if (!chosen.some((c) => c.id === o.id) && (links[o.id] || Object.values(links).includes(o.id)))
        throw Error('Clear the reporting lines for ' + o.name + ' before removing this contact.');
    stage(chosen);
  });
  m.show();
  return m;
}
