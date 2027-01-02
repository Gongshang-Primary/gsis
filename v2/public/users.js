import { alias, button, el, modal } from './ui.js';
import { sheet } from './table.js';
import { excelButtons, excelExport } from './excel.js';

const standardRoles = { user: 'User', power: 'Power User', admin: 'Admin' };
const calendarRoles = { ...standardRoles, 'parent-cal': 'Parent Calendar' };
const calendarAccess =
  'Users can view published events and propose events. Parent Calendar editors can choose which events appear on the parent calendar and edit their parent titles and details. Power Users can also create, edit and delete events, publish changes, hide years and sync published events to Google through Helper. Admins manage settings and access.';

const deployAccess =
  'Assigned Users can read all Deploy plans, settings, assignments, reports, history and Users. A school email alone does not grant access. Power Users can edit and publish plans. Only Admins and the PAL editors they select can change the FT switch and manually edit PAL teachers for that plan. Admins manage access.';

function rolePicker(dialog, current, roles, description) {
  const label = el('label', current ? 'New role' : 'Role');
  const select = el('select');
  for (const [role, name] of Object.entries(roles)) {
    select.add(new Option(name, role));
  }
  select.value = current || 'user';
  label.append(select);
  dialog.add(label, el('p', description, 'muted'));
  return select;
}

function userTable(root, toolbar, options) {
  const grid = el('div');
  root.append(toolbar, grid);
  const table = sheet(grid, options);
  toolbar.append(
    button('Compact', () => table.compact(), 'push'),
    button('Columns', (e) => table.columnsMenu(e.currentTarget)),
    (options.readOnly ? excelExport : excelButtons)({ ...options, sheet: table }),
  );
  return table;
}

export function users(root, ctx) {
  const reader = ctx.module === 'deploy' && ['user', 'power'].includes(ctx.user.role);
  if ((!reader && ctx.user.role !== 'admin') || !ctx.state.access) {
    root.append(el('p', 'Only admins can manage users.', 'muted'));
    return { update() {}, destroy() {} };
  }
  const suite = ctx.module && !['contacts', 'deploy'].includes(ctx.module);
  const contacts = ctx.module === 'contacts';
  const calendar = ctx.module === 'calendar';
  const roles = calendar ? calendarRoles : standardRoles;
  const roleName = (role) => roles[role] || 'No access';
  const venues = ctx.module === 'venues';
  const description = venues
    ? 'Anyone with a school account can book an open room. Add a Power User here, then assign them to a room in Room settings.'
    : calendar
    ? calendarAccess
    : contacts
      ? 'All school accounts can use Contacts. Power Users can view staff details.'
      : suite
        ? 'Access applies only to this module.'
        : deployAccess;
  if (venues || calendar || (!contacts && !suite)) root.append(el('p', description, 'muted'));
  const { members, history, revision } = ctx.state.access;
  const admins = members.filter((m) => m.role === 'admin').length;
  const controls = [];
  let dialog;
  function action(label, click, restricted = false, cls = '') {
    const control = button(label, click, cls);
    if (restricted) control.title = 'Keep at least 2 admins.';
    controls.push({ control, restricted });
    return control;
  }

  function edit(operation, member, imported) {
    const add = operation === 'add';
    const remove = operation === 'remove';
    const title = add ? 'Add users' : remove ? 'Remove user' : 'Change role';
    const m = modal(title);
    dialog = m;
    let emails;
    if (add) {
      emails = m.field('Email addresses');
      emails.required = true;
      emails.placeholder = 'name@gsps.edu.sg; other@gsps.edu.sg';
      emails.autocomplete = 'off';
      m.add(
        el(
          'p',
          'Separate email addresses with semicolons. The same role applies to everyone in this list.',
          'muted',
        ),
      );
    } else {
      m.add(el('strong', member.email, 'user-identity'), el('p', 'Current role · ' + roleName(member.role)));
      if (venues && member.role === 'power')
        m.add(el('p', 'Changing or removing this role clears this person’s room assignments. Any room that loses its last owner closes for bookings. Assign another owner first to keep it open.'));
      if (remove)
        m.add(
          el(
            'p',
            contacts || ['calendar', 'lord', 'roster', 'venues'].includes(ctx.module)
              ? 'This account will keep standard school access.'
              : suite
                ? 'This user will lose access to this module.'
                : 'This user will lose access to Deploy.',
          ),
        );
    }
    const picker = remove ? null : rolePicker(m, member?.role, roles, description);
    if (imported) {
      emails.value = imported.emails.join('; ');
      picker.value = imported.role;
    }
    m.submit(add ? title : remove ? 'Confirm removal' : 'Confirm change', async () => {
      if (member && picker?.value === member.role) throw Error('Select a different role.');
      const list = add
        ? emails.value
            .split(';')
            .map((item) => item.trim())
            .filter(Boolean)
        : [member.email];
      if (!list.length) throw Error('Enter at least one email address.');
      await ctx.mutate('users', {
        operation,
        emails: list.join(';'),
        role: picker?.value ?? member.role,
        revision,
      });
    });
    m.show();
  }

  function actions(member) {
    const row = el('div', null, 'actions');
    const required = member.role === 'admin' && admins <= 2;
    row.append(action('Change role', () => edit('change', member), required));
    return row;
  }

  const toolbar = el('div', null, 'toolbar');
  if (!reader) toolbar.append(
    action('Add users', () => edit('add'), false, 'primary'),
    el('span', admins + ' admins · Minimum 2', 'users-minimum'),
  );
  function additions(matrix) {
    if (!ctx.online || ctx.state.access?.revision !== revision)
      throw Error('Reconnect and check the current directory.');
    const seen = new Set(),
      emails = [];
    let role;
    for (const [name, raw, label] of matrix) {
      const email = raw.toLowerCase();
      if (
        !/^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?@gsps\.edu\.sg$/.test(email) ||
        email.includes('..') ||
        email.length > 76 ||
        seen.has(email)
      )
        throw Error('Use unique school email addresses.');
      seen.add(email);
      if (name && name !== alias(email)) throw Error('Leave User blank or match the email alias.');
      const selected = Object.keys(roles).find((key) => roles[key].toLowerCase() === label.toLowerCase());
      if (!selected) throw Error(calendar ? 'Use User, Parent Calendar, Power User or Admin.' : 'Use User, Power User or Admin.');
      const existing = members.find((m) => m.email === email);
      if (existing) {
        if (existing.role !== selected) throw Error('Use Change role to update an existing user.');
        continue;
      }
      if (role && role !== selected) throw Error('Add one role per workbook.');
      role = selected;
      emails.push(email);
    }
    if (!emails.length) throw Error('No new users to add.');
    return { role, emails };
  }
  const directory = userTable(root, toolbar, {
    name: 'Users',
    readOnly: reader,
    ...(reader ? {} : {
    hint: 'Enter Email and Role for new users. Leave User blank. Add one role per import.',
    previewText: 'Review new accounts. Access changes only after you confirm Add users.',
    applyLabel: 'Review additions',
    validate(matrix) {
      const { emails, role } = additions(matrix);
      return emails.map((email) => [alias(email), email, roleName(role)]);
    },
    onImport(matrix) {
      edit('add', null, additions(matrix));
    },
    }),
    key: (contacts ? 'contacts:' : '') + 'users:' + ctx.user.email,
    rows: members.map((m) => ({ ...m, id: m.email })),
    columns: [
      { key: 'name', label: 'User', pin: true, private: true, value: (r) => alias(r.email) },
      { key: 'email', label: 'Email', private: true, value: (r) => r.email },
      { key: 'role', label: 'Role', value: (r) => roleName(r.role) },
      ...(reader ? [] : [{ key: 'actions', label: 'Actions', render: actions },
      {
        key: 'delete',
        label: 'Delete',
        render: (member) =>
          action('Delete', () => edit('remove', member), member.role === 'admin' && admins <= 2, 'danger'),
      }]),
    ],
  });

  const auditBar = el('div', null, 'toolbar users-history');
  auditBar.append(el('h2', 'Access history'));
  if (history.length === 100) auditBar.append(el('span', 'Latest 100 changes', 'muted'));
  const audit = userTable(root, auditBar, {
    name: 'Access history',
    readOnly: reader,
    key: (contacts ? 'contacts:' : '') + 'users-history:' + ctx.user.email,
    rows: history.map((entry, i) => ({ ...entry, id: String(i) })),
    columns: [
      {
        key: 'at',
        label: 'Time (SG)',
        sortValue: (r) => r.at,
        value: (r) => new Date(r.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }),
      },
      { key: 'actor', label: 'Changed by', private: true, value: (r) => alias(r.actor) },
      { key: 'email', label: 'User email', private: true, value: (r) => r.email },
      { key: 'before', label: 'Before', value: (r) => roleName(r.before) },
      { key: 'after', label: 'After', value: (r) => roleName(r.after) },
    ],
  });

  function update() {
    if ((!reader && ctx.user.role !== 'admin') || ctx.state.access?.revision !== revision) return ctx.redraw();
    for (const { control, restricted } of controls) control.disabled = restricted || !ctx.online;
  }
  update();
  return {
    update,
    destroy() {
      dialog?.close();
      directory.destroy();
      audit.destroy();
    },
  };
}
