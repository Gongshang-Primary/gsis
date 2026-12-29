import { button, el, modal } from './ui.js';
import { statuses, teacherFields } from './teacher-policy.js';

// The server resolves staff identity to this plan's row IDs. Never match by name.
export function contactChanges(base, rows, contacts, locked) {
  const saved = new Map(base.map((row) => [row.id, row]));
  const sources = new Map(contacts.map((row) => [row.id, row]));
  const choices = [];
  let skipped = 0;
  for (const row of rows) {
    const prior = saved.get(row.id), source = sources.get(row.id);
    if (!source || !prior) continue;
    for (const field of ['basicName', 'status']) {
      const value = source[field]?.trim();
      if (!value || value === row[field] || (field === 'status' && !statuses.includes(value))) continue;
      if (row[field] !== prior[field] || locked(row.id, field)) {
        skipped++;
        continue;
      }
      choices.push({ id: row.id, name: row.ttbName, field, before: row[field], value });
    }
  }
  return { choices, skipped };
}

export function previewContacts({ choices, skipped }, apply) {
  const dialog = modal('Refresh from Contacts', true);
  if (skipped) dialog.add(el('p', skipped + ' changes skipped to protect unsaved edits or locked cells.'));
  if (!choices.length) {
    dialog.add(el('p', 'No updates available for matched teachers.'));
    return dialog.show();
  }
  dialog.add(el('p', 'Choose changes for this draft. Review any assignment changes before saving.'));
  const list = el('div', null, 'sources');
  const items = choices.map((change) => {
    const row = el('label'), input = el('input');
    input.type = 'checkbox';
    input.style.width = 'auto';
    input.checked = true;
    row.append(input, change.name + ' · ' + teacherFields[change.field] + ' · ' + change.before + ' → ' + change.value);
    list.append(row);
    return { change, input };
  });
  const tools = el('div', null, 'buttons');
  for (const [label, checked] of [['Select all', true], ['Clear selection', false]])
    tools.append(button(label, () => {
      for (const item of items) item.input.checked = checked;
    }));
  dialog.add(tools, list);
  dialog.submit('Apply to draft', () => {
    const selected = items.filter((item) => item.input.checked).map((item) => item.change);
    if (!selected.length) throw Error('Choose at least one change.');
    apply(selected);
  });
  dialog.show();
}
