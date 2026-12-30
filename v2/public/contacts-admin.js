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

function statusChoice(value, publishedStatus) {
  const select = el('select');
  for (const option of [publishedStatus === 'Deploy' ? 'Deploy' : 'Active', 'Inactive']) {
    const override = publishedStatus && publishedStatus !== option;
    select.add(new Option(override ? option + ' (override)' : option, option));
  }
  if (publishedStatus) select.title = 'Published status: ' + publishedStatus + '. Overrides apply only to Contacts.';
  select.value = value;
  return select;
}

export function renderProfiles(root, state, { api, status, refresh, showInactive, onVisibilityChange }) {
  let disposed = false,
    saving = false,
    table;
  const changed = new Map();
  async function start() {
    const { rows, fields, editable, directoryFields = [] } = await api('data');
    if (disposed) return;
    const included = (row) => !row.inactive || (editable && showInactive);
    const workbookRows = [];
    for (const row of rows) {
      row.inactive = row.status === 'Inactive';
      if (included(row)) workbookRows.push(row);
    }
    if (editable) {
      const toggle = el('label', null, 'contacts-check'),
        check = el('input'),
        controls = el('div', null, 'toolbar');
      check.type = 'checkbox';
      check.checked = showInactive;
      check.onchange = () => {
        if (
          !check.checked &&
          rows.some((r) => r.inactive && r.inputs.some((input) => input.classList.contains('changed')))
        ) {
          check.checked = true;
          return status('Save inactive staff changes before hiding them.');
        }
        showInactive = check.checked;
        onVisibilityChange(showInactive);
        workbookRows.splice(0, workbookRows.length, ...rows.filter(included));
        table.refresh();
      };
      toggle.append(check, 'Show inactive staff');
      controls.append(
        button('Add contact', () => {
          if (changed.size) return status('Save changes first.');
          const dialog = modal('Add contact');
          dialog.add(
            el(
              'p',
              'Adds a contact outside Deploy. Choose Inactive to keep this person out of the active directory.',
            ),
          );
          const name = dialog.field('Display name'),
            email = dialog.field('GSPS email (optional)', '', 'email'),
            label = el('label', 'Status'),
            choice = statusChoice('Active'),
            requestId = crypto.randomUUID();
          name.required = true;
          email.autocomplete = 'off';
          label.append(choice);
          dialog.add(label);
          dialog.submit('Add contact', async () => {
            const selected = choice.value;
            await api('add-contact', {
              name: name.value.trim(),
              email: email.value.trim(),
              status: selected,
              requestId,
            });
            if (selected === 'Inactive') onVisibilityChange(true);
            await refresh();
          });
          dialog.show();
        }),
      );
      if (rows.length) controls.append(toggle);
      if (directoryFields.length && rows.some((row) => row.directoryOnly)) {
        const details = el('label', null, 'contacts-check'),
          show = el('input');
        show.type = 'checkbox';
        show.onchange = () => {
          if (
            !show.checked &&
            [...changed.values()].some((change) => directoryFields.includes(change.field))
          ) {
            show.checked = true;
            return status('Save directory details before hiding them.');
          }
          draw(show.checked);
        };
        details.append(show, 'Show directory details');
        controls.append(details);
      }
      root.append(controls);
      if (rows.some((row) => row.publishedStatus))
        root.append(el('small', 'Changes affect Contacts until Deploy publishes again. Choose the published status to clear an override.', 'hint'));
    }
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
      const expected = row.original[i],
        value = raw.trim();
      if (expected === value) changed.delete(key);
      else changed.set(key, {
        id: row.id, field: labels[i], value, expected,
        ...(labels[i] === 'Status' && row.edition != null ? { edition: row.edition } : {}),
      });
      row.inputs[i].classList.toggle('changed', changed.has(key));
      save.disabled = !changed.size;
      status(changed.size ? changed.size + ' unsaved changes' : '');
    }
    const labels = [...fields, 'Status', ...directoryFields];
    for (const row of rows) {
      row.inputs = [];
      row.original = [...row.values, row.status, ...(row.directoryValues ?? [])];
    }
    // No value accessor means this column stays out of the Excel workbook.
    const statusColumn = {
      key: 'status',
      label: 'Status',
      private: true,
      render: (r) => {
        const source = r.directoryOnly ? undefined : r.publishedStatus;
        if (!r.status || (!r.directoryOnly && !['Deploy', 'Active', 'Inactive'].includes(source)))
          return r.status || '';
        if (r.inputs[fields.length]) return r.inputs[fields.length];
        const select = statusChoice(r.status, source);
        select.setAttribute('aria-label', r.name + ' · Status');
        select.onchange = () => update(r, fields.length, select.value);
        r.inputs[fields.length] = select;
        return select;
      },
    };
    const details = directoryFields.map((label, index) => {
      const i = fields.length + 1 + index;
      return {
        key: 'directory' + index,
        label,
        private: true,
        value: (r) => r.inputs[i]?.value ?? r.original[i] ?? '',
        render: (r) => {
          if (!r.directoryOnly) return '';
          if (r.inputs[i]) return r.inputs[i];
          const mk = label === 'MK Modifier';
          const input = el(mk ? 'select' : 'input');
          if (mk) input.append(new Option('', ''), new Option('MK', 'MK'));
          else input.maxLength = 150;
          input.autocomplete = 'off';
          input.value = r.original[i] ?? '';
          input.setAttribute('aria-label', r.name + ' · ' + label);
          input.oninput = () => update(r, i, input.value);
          r.inputs[i] = input;
          return input;
        },
      };
    });
    const columns = [
      { key: 'name', label: 'TTb Name', value: (r) => r.name, pin: true, private: true },
      ...(editable ? [statusColumn] : []),
      ...fields.map((label, i) => ({
        key: 'profile' + i,
        label,
        private: true,
        value: (r) => r.inputs[i]?.value ?? r.values[i],

        render: (r) => {
          if (!editable) return r.values[i];
          if (r.inputs[i]) return r.inputs[i];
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
        const matches = rows.filter((r) => r.name === name);
        if (names.has(name) || matches.length !== 1 || !included(matches[0]))
          throw Error('Match each TTb Name to one contact. Show inactive staff to include them.');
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
    const sessionView = { filters: {}, hidden: [], sort: null };
    function draw(showDetails) {
      table?.destroy();
      const visible = columns.slice();
      if (showDetails && editable) visible.splice(2, 0, ...details);
      table = sheet(grid, {
        key: 'contacts-info',
        sessionView,
        columns: visible,
        rows,
        includeRow: included,
      });
    }
    draw(false);
    bar.append(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({
        sheet: {
          visibleRows: () => table.visibleRows(),
          visibleColumns: () => table.visibleColumns().filter((column) => columns.includes(column)),
        },
        name: 'Contact profiles',
        rows: workbookRows,
        columns,
        ...(editable
          ? {
              validate,
              onImport,
              hint: 'Match TTb Names. Blank fields clear saved values. Status and directory details stay unchanged.',
            }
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
