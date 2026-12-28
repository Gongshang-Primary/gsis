import { compareStaff } from './contacts-directory.js';
import { excelButtons } from './excel.js';
import { sheet } from './table.js';
import { button, el } from './ui.js';

// Keep the temporary source and access sheets read only. Build rows from the
// v0.9 display fields only, excluding staff IDs, revision tokens and metadata.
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
  const selected = rows.map(({ values }, id) => ({
    id,
    values: indices.map((i) => String(values[i] ?? '')),
    name: String(values[indices[0]] ?? ''),
    inactive: values[fields.indexOf('Active')] === 'N',
  }));
  return { labels, rows: selected };
}

function accessData(state) {
  const people = new Map(state.people.map((person) => [person.emails.gsps.toLowerCase(), person]));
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

export function renderLegacy(root, state, { api, status }, kind) {
  let table,
    disposed = false;
  const roles = state.user.roles;
  const data = kind === 'data';
  const name = data ? 'Edit Info' : 'Sys Admin';
  async function load() {
    if (!roles.some(privileged) || (!data && kind !== 'access')) {
      status('Admin or SMC access required.');
      return;
    }
    status('Loading ' + name + '…');
    const source = data ? await api('data') : null;
    if (disposed) return;
    const { labels, rows } = data ? staffData(source) : accessData(state);
    const columns = labels.map((label, index) => ({
      key: 'col' + index,
      label,
      pin: index === 0,
      value: (row) => row.values[index],
    }));
    const toolbar = el('div', null, 'toolbar directory'),
      grid = el('div');
    const search = el('input');
    search.type = 'search';
    search.placeholder = data ? 'Find by TTb Name' : 'Find by name or alias';
    search.setAttribute('aria-label', search.placeholder);
    search.oninput = () => table.refresh();
    root.append(toolbar, grid);
    table = sheet(grid, {
      key: 'contacts-' + kind,
      columns,
      rows,
      sessionView: { hidden: [], filters: {}, sort: null },
      includeRow: (row) =>
        normal(data ? row.name : row.values.slice(0, 2).join(' ')).includes(normal(search.value)),
      afterLayout: (visible) => status('View only · ' + visible.length + ' of ' + rows.length),
    });
    toolbar.append(
      search,
      button('Compact', () => table.compact()),
      button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      excelButtons({ name, rows, columns, sheet: table, maxRows: Math.max(500, rows.length) }),
    );
    if (roles.includes('Admin')) {
      const link = el('a', 'Open v0.9 Contacts', 'account-link');
      link.href = 'https://contacts.gsps.edu.sg/';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title =
        'Choose ' + name + ' to manage ' + (data ? 'staff details' : 'user roles') + ' in v0.9 Contacts';
      toolbar.append(link);
    }
  }
  load().catch((error) => {
    if (!disposed) status(error.message || 'Could not load ' + name + '.');
  });
  return {
    destroy() {
      disposed = true;
      table?.destroy();
    },
  };
}
