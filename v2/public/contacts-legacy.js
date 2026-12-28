import { compareStaff } from './contacts-directory.js';
import { excelButtons } from './excel.js';
import { sheet } from './table.js';
import { button, el } from './ui.js';

// Only the display fields below may appear in the table or workbook.
const sourceFields = [
  'TTb Name',
  'Basic Name',
  'Statutory Name',
  'iCON Alias (@moe.edu.sg)',
  'CES Alias (@schools.gov.sg)',
  'GSPS Alias (@gsps.edu.sg)',
  'Mobile No',
  'EXT',
  'Day of Birth',
  'Month of birth',
  'Role',
  'EO Appt Level',
  'Appointment Status',
  'Employment Modifier',
  'Subject Modifier',
  'Active',
  'MK Modifier',
];
const privileged = (role) => role === 'Admin' || role === 'KP';
const normal = (text) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

function staffData({ fields, rows }) {
  const labels = sourceFields.filter((field) => fields.includes(field));
  if (!labels.includes('TTb Name')) throw Error('Staff data is missing TTb Name.');
  const indices = labels.map((label) => fields.indexOf(label));
  const selected = rows.map(({ values, id: recordId, computed }, id) => ({
    recordId,
    computed: indices.map((i) => !!computed?.[i]),
    original: indices.map((i) => String(values[i] ?? '')),
    controls: [],
    id,
    values: indices.map((i) => String(values[i] ?? '')),
    name: String(values[indices[0]] ?? ''),
    inactive: values[fields.indexOf('Active')] === 'N',
  }));
  return { labels, rows: selected };
}

function accessData(state) {
  const people = new Map(state.people.map((person) => [person.emails?.gsps?.toLowerCase(), person]));
  const lookup = (item) => people.get(item.email.toLowerCase()) || item;
  const rows = state.access
    .filter((item) => item.active === 'Y' && item.roles.some(privileged))
    .sort((a, b) => compareStaff(lookup(a), lookup(b)))
    .map(({ email, name, roles }, id) => ({
      id,
      values: [
        email.split('@')[0],
        name || '',
        roles
          .filter(privileged)
          .map((r) => (r === 'KP' ? 'SMC' : r))
          .join(', '),
      ],
    }));
  return { labels: ['User alias', 'Name', 'Frontend role'], rows };
}

const derived = new Set(['TTb Name', 'EO Appt Level']);
const clean = (field, value) => (field === 'Mobile No' ? value.replace(/\s/g, '') : value.trim());

export function renderLegacy(root, state, { api, status, refresh }, kind) {
  let table,
    disposed = false,
    saving = false,
    request,
    added = 0;
  const roles = state.user.roles;
  const data = kind === 'data';
  const name = data ? 'Edit Info' : 'Users';
  const changes = new Map();
  const dirty = () => !!(added || changes.size);
  async function load() {
    if (!roles.some(privileged) || (!data && kind !== 'access')) {
      status('Admin or SMC access required.');
      return;
    }
    status('Loading ' + name + '…');
    const source = data ? await api('data') : null;
    if (disposed) return;
    const { labels, rows } = data ? staffData(source) : accessData(state);
    const pending = state.viewState?.pending || source?.viewState?.pending;
    const editable = data && roles.includes('Admin') && source.editable === true && !pending;
    const writable = (row, i) => editable && !derived.has(labels[i]) && !row.computed[i];
    const toolbar = el('div', null, 'toolbar directory');
    const grid = el('fieldset', null, 'legacy-staff');
    const search = el('input');
    search.type = 'search';
    search.placeholder = data ? 'Find by TTb Name' : 'Find by name or alias';
    search.setAttribute('aria-label', search.placeholder);
    search.oninput = () => table.refresh();
    const save = button('Save changes', submit, 'primary');
    const add = button('Add row', addRow);
    const discard = button('Discard changes', () => {
      if (!saving && confirm('Discard this draft and reload the saved contacts?')) {
        refresh(false);
      }
    });
    const locked = () => saving || !!request;
    function sync() {
      save.disabled = saving || !dirty();
      save.textContent = saving ? 'Saving…' : request ? 'Retry save' : 'Save changes';
      add.disabled = grid.disabled = locked();
      discard.disabled = saving || !dirty();
      const count = changes.size + added * sourceFields.length;
      status(
        saving
          ? 'Saving…'
          : request
            ? 'Save unconfirmed. Retry the same save or refresh to check.'
            : dirty()
              ? count > 300
                ? 'Save up to 300 cells at a time.'
                : 'Unsaved changes'
              : 'Up to date',
      );
    }
    function update(row, i, value) {
      if (locked() || !writable(row, i)) return;
      row.values[i] = clean(labels[i], value);
      const changed = row.values[i] !== row.original[i];
      row.controls[i].classList.toggle('changed', changed);
      if (!row.isNew) {
        const key = row.id + '|' + i;
        if (changed)
          changes.set(key, {
            id: row.recordId,
            field: labels[i],
            expected: row.original[i],
            value: row.values[i],
          });
        else changes.delete(key);
      }
      sync();
    }
    function cell(row, i) {
      if (!writable(row, i)) return row.values[i];
      const field = labels[i],
        options = source.lists?.[field];
      const input = el(Array.isArray(options) ? 'select' : 'input');
      input.setAttribute('aria-label', row.name + ' · ' + field);
      if (Array.isArray(options)) {
        for (const v of new Set(['', ...options, row.values[i]])) input.add(new Option(v, v));
      } else {
        input.autocomplete = 'off';
        input.maxLength = 500;
        if (field === 'Mobile No') input.type = 'tel';
      }
      input.value = row.values[i];
      input.oninput = () => update(row, i, input.value);
      row.controls[i] = input;
      return input;
    }
    const columns = labels.map((label, i) => ({
      key: 'col' + i,
      label,
      pin: i === 0,
      value: (row) => row.values[i],
      render: (row) => cell(row, i),
    }));
    function addRow() {
      if (!editable || locked()) return;
      const row = {
        id: rows.length,
        recordId: 'contact-' + crypto.randomUUID(),
        name: 'New contact ' + ++added,
        isNew: true,
        original: labels.map(() => ''),
        values: labels.map((f) => (f === 'Active' ? 'Y' : '')),
        controls: [],
        computed: [],
      };
      rows.push(row);
      search.value = '';
      table.append(row);
      table.refresh();
      table.reveal(row.id, 'col' + labels.indexOf('Basic Name'));
      sync();
    }
    function payload() {
      const additions = rows
        .filter((r) => r.isNew)
        .map((r) => ({
          id: r.recordId,
          values: Object.fromEntries(
            labels.flatMap((label, i) => (writable(r, i) ? [[label, r.values[i]]] : [])),
          ),
        }));
      return { requestId: crypto.randomUUID(), changes: [...changes.values()], additions };
    }
    async function submit() {
      if (!editable || !dirty() || saving || disposed) return;
      if (changes.size + added * sourceFields.length > 300) return status('Save up to 300 cells at a time.');
      for (const row of rows)
        for (const [i, field] of labels.entries()) {
          if (!writable(row, i) || (!row.isNew && row.original[i] === row.values[i])) continue;
          const v = row.values[i];
          if ((field === 'Basic Name' && !v) || (field === 'Mobile No' && v && !/^\d{8}$/.test(v))) {
            table.reveal(row.id, 'col' + i);
            return status(
              field === 'Basic Name' ? 'Enter a basic name.' : 'Enter eight digits or leave Mobile No blank.',
            );
          }
        }
      request ??= payload();
      saving = true;
      sync();
      let confirmed = false;
      try {
        const result = await api('save-data', request);
        if (!result?.saved) throw Error('Save unconfirmed.');
        confirmed = true;
      } catch (e) {
        if (disposed) return;
        if ([400, 403, 409, 413, 422].includes(e.status) && e.code !== 'CONTACTS_RECOVERY_REQUIRED') {
          saving = false;
          request = null;
          sync();
          status(e.message);
          return;
        }
        try {
          confirmed = (await api('save-receipt', { requestId: request.requestId }))?.saved === true;
        } catch {
          /* Preserve the original request and all edits until confirmed. */
        }
      }
      if (disposed) return;
      if (!confirmed) {
        saving = false;
        sync();
        return;
      }
      changes.clear();
      added = 0;
      request = null;
      try {
        await refresh();
      } catch {
        if (disposed) return;
        saving = false;
        save.disabled = true;
        save.textContent = 'Saved';
        status('Changes saved. Refresh to load the updated records.');
      }
    }
    function importRows(matrix, apply = false) {
      if (!editable || locked() || disposed) throw Error('Reload the staff sheet first.');
      const seen = new Set(),
        edits = [];
      for (const values of matrix) {
        const matches = rows.filter((r) => !r.isNew && r.name === values[0]);
        if (!values[0] || matches.length !== 1 || seen.has(values[0]))
          throw Error('Keep one row per existing TTb Name.');
        seen.add(values[0]);
        const [row] = matches;
        for (const [i, raw] of values.entries()) {
          if (!writable(row, i)) continue;
          const input = row.controls[i],
            v = clean(labels[i], raw);
          if (v.length > 500 || (input.options && !Array.from(input.options).some((o) => o.value === v)))
            throw Error('Check ' + labels[i] + ' for ' + row.name + '.');
          if (v !== row.values[i]) edits.push({ row, i, v });
        }
      }
      if (apply) {
        for (const { row, i, v } of edits) {
          row.controls[i].value = v;
          update(row, i, v);
        }
        table.refresh();
      }
    }
    root.append(toolbar, grid);
    table = sheet(grid, {
      key: 'contacts-' + kind,
      columns,
      rows,
      sessionView: { hidden: [], filters: {}, sort: null },
      includeRow: (row) =>
        normal(data ? row.name : row.values.slice(0, 2).join(' ')).includes(normal(search.value)),
      afterLayout: (visible) => {
        if (editable) sync();
        else
          status(
            pending
              ? 'Editing paused while Contacts updates.'
              : 'View only · ' + visible.length + ' of ' + rows.length,
          );
      },
    });
    toolbar.append(search);
    if (editable) toolbar.append(add, save, discard);
    toolbar.append(
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({
        name,
        rows,
        columns,
        sheet: table,
        maxRows: Math.max(500, rows.length),
        ...(editable
          ? {
              hint: 'Use Export All. Keep TTb Name unchanged. Blank cells clear editable fields.',
              validate: (matrix) => importRows(matrix),
              onImport: (matrix) => importRows(matrix, true),
            }
          : {}),
      }),
    );
    if (roles.includes('Admin')) {
      const link = el('a', 'Classic Contacts', 'account-link');
      link.href = '/temp/classic';
      link.title = 'Original administration, recalculation and recovery tools';
      toolbar.append(link);
    }
  }
  load().catch((error) => {
    if (!disposed) status(error.message || 'Could not load ' + name + '.');
  });
  return {
    dirty,
    saving: () => saving,
    destroy() {
      disposed = true;
      table?.destroy();
    },
  };
}
