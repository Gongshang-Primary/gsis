import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { projection } from '../server/contacts-projection.mjs';

const classes = ['Gc', 'Gt', 'P', 'Rp', 'Rs', 'I', 'D', 'E'];
const forms = [...classes.map((code) => '1' + code), '2Gc', '3Rp', '4Rs', '5I', '6E'];
const leaders = ['Zed', 'Yen', 'Xiu'];
const mk = [
  ['Z Centre', 'Ctr Hd'],
  ['Y Deputy', 'Deputy Ctr Hd'],
  ['U Educator', 'MKE'],
  ['V Educator', 'MKE'],
  ['B Part Time', 'MKE', 'FAJT'],
  ['A Support', 'OSO', 'OSO'],
];
const active = ['A Principal', ...leaders, ...forms.map((code) => 'FT ' + code), 'A Non FT', ...mk.map(([name]) => name)];
function directory(includeInactive) {
  const teacher = (ttbName, status, appointmentId = '') => ({
    id: ttbName,
    staffId: 'private-' + ttbName,
    ttbName,
    basicName: ttbName,
    status,
    appointmentId,
  });
  const roles = ['SL', 'HOD', 'Jnr KP'];
  const appointments = [...roles, ...new Set(mk.map(([, role]) => role))];
  const rows = forms.map((id) => ({ id, level: 'P' + id[0], classId: id.slice(1) }));
  const plan = {
    name: 'School',
    classes: classes.map((id) => ({ id, short: id })),
    groups: [
      ...[...roles, 'MK'].map((id) => ({ id, short: id })),
      ...['FAJT', 'OSO'].map((id) => ({ id, short: id, employment: true })),
    ],
    appointments: appointments.map((id) => ({ id, short: id })),
    memberships: Object.fromEntries(appointments.map((id) => [id, roles.includes(id) ? [id] : ['MK']])),
    teachers: [
      teacher('A Former', 'Inactive', 'SL'),
      ...mk.map(([name, role, employmentIds]) => ({ ...teacher(name, 'Active', role), employmentIds })),
      teacher('A Non FT', 'Deploy'),
      ...forms.map((code) => teacher('FT ' + code, 'Deploy')),
      ...leaders.map((name, i) => teacher(name, 'Active', roles[i])),
    ].reverse(),
    subjects: [
      { id: 'form', short: 'FT' },
      { id: 'math', short: 'Math' },
    ],
    ip: {
      rows,
      assignments: [
        ...rows.map(({ id, level, classId }) => ({
          level,
          classId,
          rowId: id,
          subjectId: 'form',
          formTeacher: true,
          teacherId: 'FT ' + id,
        })),
        { level: 'P1', rowId: '1Gc', classId: 'Gc', subjectId: 'math', teacherId: 'A Non FT' },
      ],
    },
  };
  const store = { sql: { exec: () => [{ data: JSON.stringify(plan) }] } };
  const extra = [{ ...teacher('B Former', 'Inactive'), directoryOnly: true }];
  extra.push({ ...teacher('A Principal', 'Active'), directoryOnly: true });
  const profiles = new Map([['private-A Principal', { directoryRole: 'P', directoryEoLevel: 'SL' }]]);
  return projection(store, profiles, extra, includeInactive ? { includeInactive } : undefined);
}

test('Contacts omits inactive staff by default and never sends staff IDs', () => {
  const ordinary = directory();
  expect(ordinary.people.map((p) => p.name).sort()).toEqual([...active].sort());
  expect(ordinary.inactivePeople ?? []).toEqual([]);
  const { people, inactivePeople } = directory(true);
  expect(people.map((p) => p.name).sort()).toEqual([...active].sort());
  expect(inactivePeople.map((p) => p.name).sort()).toEqual(['A Former', 'B Former']);
  expect([...people, ...inactivePeople].some((p) => 'staffId' in p)).toBe(false);
});

test('Directory orders primary and MK staff and shows status and inactive rows on request', async ({
  page,
}) => {
  const user = { email: 'admin@gsps.edu.sg', role: 'admin' };
  await page.route('https://directory.test/contacts/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice('/contacts/'.length);
    if (!name) return route.fulfill({ contentType: 'text/html', body: '<main id="page"></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public/' + name, import.meta.url)) });
  });
  const open = async () => {
    await page.goto('https://directory.test/contacts/');
    await page.evaluate(async (state) => {
      const { renderDirectory } = await import('./contacts-directory.js');
      renderDirectory(document.querySelector('#page'), state, { status: () => {} });
    }, { ...directory(true), user });
  };
  await open();
  const toggle = page.getByRole('checkbox', { name: 'Show inactive staff', exact: true });
  const rows = page.locator('.directory tbody tr:not([hidden])');
  const names = rows.locator('.directory-name');
  await expect(toggle).not.toBeChecked();
  await expect(names).toHaveText(active);
  await expect(page.locator('th[data-field="status"].sheet-folded')).toHaveCount(1);
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Columns' });
  await dialog.getByRole('checkbox', { name: 'Status', exact: true }).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: 'Filter Status', exact: true })).toBeVisible();
  await toggle.check();
  await expect(rows.locator('td[data-field="status"]')).toHaveText([
    'Active', ...leaders.map(() => 'Active'),
    ...forms.map(() => 'Deploy'),
    'Deploy',
    ...mk.map(() => 'Active'),
    'Inactive',
    'Inactive',
  ]);
  await page.getByLabel('Search contacts').fill('Former');
  await expect(names).toHaveCount(2);
  await expect(names).toContainText(['A Former', 'B Former']);
  await toggle.uncheck();
  await expect(names).toHaveCount(0);
  await open();
  await expect(toggle).not.toBeChecked();
  await expect(names).toHaveText(active);
});
