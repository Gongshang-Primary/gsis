import { button, el, modal } from './ui.js';
import { sheet } from './table.js';
import { excelButtons } from './excel.js';
import { subjects } from './contacts-signature.js';

export function renderSettings(root, state, { api, status, refresh, temp }) {
  const selected = new Set(state.signatureSettings?.subjects ?? subjects.map(([code]) => code));
  let saving = false;
  const inputs = subjects.map(([code, name]) => {
    const label = el('label', null, 'contacts-check'),
      input = el('input');
    input.type = 'checkbox';
    input.value = code;
    input.checked = selected.has(code);
    input.onchange = () => {
      save.disabled = !dirty();
      status(dirty() ? 'Unsaved changes' : '');
    };
    label.append(input, name);
    root.append(label);
    return input;
  });
  const dirty = () => inputs.some((input) => input.checked !== selected.has(input.value));
  const save = button(
    temp ? 'Save to v0.9' : 'Save changes',
    async () => {
      saving = save.disabled = true;
      for (const input of inputs) input.disabled = true;
      try {
        await api('save-signature-settings', {
          expectedRevision: state.signatureSettings?.revision ?? 0,
          subjects: inputs.filter((input) => input.checked).map((input) => input.value),
        });
        await refresh();
      } catch (e) {
        status(e.message);
      } finally {
        saving = save.disabled = false;
        for (const input of inputs) input.disabled = false;
      }
    },
    'primary',
  );
  save.disabled = true;
  root.append(save);
  return { saving: () => saving, dirty };
}

export function renderProfiles(root, state, { api, status, refresh }) {
  let disposed = false,
    saving = false,
    table;
  const changed = new Map();
  async function start() {
    const { rows, fields, editable } = await api('data');
    if (disposed) return;
    if (editable)
      root.append(
        button('Add contact', () => {
          if (changed.size) return status('Save changes first.');
          const dialog = modal('Add contact');
          dialog.add(
            el('p', 'This creates a directory entry only. Published staff already appear automatically.'),
          );
          const name = dialog.field('Display name'),
            email = dialog.field('GSPS email', '', 'email'),
            requestId = crypto.randomUUID();
          dialog.submit('Add contact', async () => {
            await api('add-contact', { name: name.value, email: email.value, requestId });
            await refresh();
          });
          dialog.show();
        }),
      );
    if (!rows.length) {
      status('No staff to display.');
      return;
    }
    const bar = el('div', null, 'toolbar'),
      grid = el('div', null, 'contact-form');
    root.append(bar, grid);
    const save = button(
      'Save changes',
      async () => {
        saving = true;
        root.inert = true;
        try {
          await api('save-data', { requestId: crypto.randomUUID(), changes: [...changed.values()] });
          changed.clear();
          save.disabled = true;
          await refresh();
        } catch (e) {
          status(e.message);
        } finally {
          saving = false;
          root.inert = false;
        }
      },
      'primary push',
    );
    save.disabled = true;
    function update(row, i, raw) {
      const key = row.id + ':' + i;
      const expected = row.values[i],
        value = raw.trim();
      if (expected === value) changed.delete(key);
      else changed.set(key, { id: row.id, field: fields[i], value, expected });
      row.inputs[i].classList.toggle('changed', changed.has(key));
      save.disabled = !changed.size;
      status(changed.size ? changed.size + ' unsaved changes' : '');
    }
    for (const row of rows) row.inputs = [];
    const columns = [
      { key: 'name', label: 'TTb Name', value: (r) => r.name, pin: true, private: true },
      ...fields.map((label, i) => ({
        key: 'profile' + i,
        label,
        private: true,
        value: (r) => r.inputs[i]?.value ?? r.values[i],

        render: (r) => {
          if (!editable) return r.values[i];
          const input = el('input');
          input.value = r.values[i];
          input.autocomplete = 'off';
          input.style.minWidth = label.includes('email') ? '225px' : '136px';
          input.setAttribute('aria-label', r.name + ' · ' + label);
          input.oninput = () => update(r, i, input.value);
          r.inputs[i] = input;
          return input;
        },
      })),
    ];
    function validate(matrix) {
      const names = new Set();
      for (const [name] of matrix) {
        if (names.has(name) || rows.filter((r) => r.name === name).length !== 1)
          throw Error('Match each TTb Name to one published record.');
        names.add(name);
      }
    }
    function onImport(matrix) {
      validate(matrix);
      for (const [name, ...values] of matrix) {
        const row = rows.find((r) => r.name === name);
        values.forEach((value, i) => {
          row.inputs[i].value = value;
          update(row, i, value);
        });
      }
      table.refresh();
    }
    table = sheet(grid, {
      key: 'contacts-info',
      sessionView: { filters: {}, hidden: [], sort: null },
      columns,
      rows,
    });
    bar.append(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({
        sheet: table,
        name: 'Contact profiles',
        rows,
        columns,
        ...(editable
          ? { validate, onImport, hint: 'Match published TTb Names. Blank fields clear saved values.' }
          : {}),
      }),
    );
    if (editable) bar.append(save);
  }
  start().catch((e) => {
    if (!disposed) status(e.message);
  });
  return {
    destroy() {
      disposed = true;
      table?.destroy();
    },
    dirty: () => changed.size > 0,
    saving: () => saving,
  };
}
