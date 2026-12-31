import { reloadWorkingPlan } from './reload-working-plan.js';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
const button = (p, name) => p.getByRole('button', { name, exact: true });
async function blank(p) {
  await button(p, 'Export Excel').first().click();
  const event = p.waitForEvent('download');
  await button(p, 'Export Blank').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await event).path());
  const tab = book.worksheets[0];
  expect(tab.rowCount).toBe(1);
  return tab;
}
async function upload(p, tab) {
  await button(p, 'Import Excel').first().click();
  await p.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Edited.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await tab.workbook.xlsx.writeBuffer()),
  });
}
async function open(p, title) {
  await button(p, 'Menu').click();
  for (const name of title === 'Users'
    ? ['Audit']
    : ['Settings', 'Program', ...(title === 'List' ? ['Venues'] : [])]) {
    const header = p.locator('nav summary').getByText(name, { exact: true });
    if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
  }
  await button(p, title).click();
}
async function create(p) {
  const plan = 'Template ' + Date.now();
  await p.goto('/deploy');
  await button(p, 'New plan').click();
  await p.getByLabel('Plan name').fill(plan);
  await button(p, 'Create').click();
  await expect(p.locator('#plan')).toHaveText(plan);
  return plan;
}
async function apply(p, tab) {
  await upload(p, tab);
  await button(p, 'Apply to draft').click();
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
}
test('blank template includes hidden columns and merges subjects by Order without deleting rows', async ({
  page: p,
}) => {
  await create(p);
  await open(p, 'Subjects');
  await button(p, 'Filter Short name').click();
  await button(p, 'Hide column').click();
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual(['Order', 'Long name', 'Short name']);
  await upload(p, tab);
  await expect(p.locator('dialog[open] [role=alert]')).toContainText('Fill at least one row');
  await button(p, 'Close').click();
  tab.addRow([2, 'English test', 'EN']);
  await upload(p, tab);
  await button(p, 'Cancel').click();
  await expect(button(p, 'Save changes')).toBeDisabled();
  await apply(p, tab);
  await reloadWorkingPlan(p);
  await open(p, 'Subjects');
  await expect(p.locator('tbody tr')).toHaveCount(30);
  await expect(p.getByLabel('Long name for row 2', { exact: true })).toHaveValue('English test');
  await expect(p.getByLabel('Long name for row 1', { exact: true })).toHaveValue('Form Teacher');
});
test('templates for loads, types and venues update only supplied rows', async ({ page: p }) => {
  await create(p);
  await open(p, 'Subject Load');
  const loads = await blank(p);
  loads.addRow(['P2', 0, 1.5, 'n/a']);
  await apply(p, loads);
  await expect(p.getByLabel('EL for P2', { exact: true })).toHaveValue('1.5');
  await open(p, 'Subject Type');
  const types = await blank(p);
  types.addRow([2, 'English Language', 'EL', '', 'Yes', '']);
  await apply(p, types);
  await expect(p.getByRole('radio', { name: 'TG only for EL', exact: true })).toBeChecked();
  await open(p, 'List');
  const venues = await blank(p);
  venues.addRow(['A1-24', 'Test room']);
  await apply(p, venues);
  await expect(p.getByLabel('Venue name for row 1', { exact: true })).toHaveValue('Test room');
  await expect(p.locator('tbody tr')).toHaveCount(143);
});
test('plan notes and account additions need separate confirmation', async ({ page: p }) => {
  const name = await create(p);
  const plans = await blank(p);
  plans.addRow([name, '', 'Imported note']);
  await upload(p, plans);
  await button(p, 'Apply to draft').click();
  const row = p.locator('tbody tr').filter({ hasText: name });
  await expect(row.locator('textarea')).toHaveValue('Imported note');
  await button(row, 'Save note').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await open(p, 'Users');
  const users = await blank(p);
  users.addRow(['', 'template.user@gsps.edu.sg', 'Power User']);
  await upload(p, users);
  await button(p, 'Review additions').click();
  await expect(p.getByLabel('Email addresses')).toHaveValue('template.user@gsps.edu.sg');
  await expect(p.locator('dialog[open] select')).toHaveValue('power');
  await button(p, 'Cancel').click();
  await expect(p.locator('tbody')).not.toContainText(['template.user@gsps.edu.sg']);
});

test('Fortnight Split template supports partial rows, a blank pattern and zero', async ({ page: p }) => {
  await create(p);
  await open(p, 'Fortnight Split');
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Level / Subject',
    'Fortnight',
    'Weekly Triple',
    'Weekly Double',
    'Weekly Single',
    'Weekly Total',
    'Fortnight Triple',
    'Fortnight Double',
    'Fortnight Single',
    'Fortnight Total',
    'Comments / Remarks',
  ]);
  tab.addRow(['P4 Math', 'On', '', 0, '', '', '', 2, '', '', 'Rotate']);
  await apply(p, tab);
  await expect(p.getByLabel('Weekly Double for P4 Math', { exact: true })).toHaveValue('0');
  await expect(p.getByLabel('Fortnight Double for P4 Math', { exact: true })).toHaveValue('2');
  await expect(p.getByLabel('Comments / Remarks for P4 Math', { exact: true })).toHaveValue('Rotate');
  await expect(p.getByLabel('Weekly Triple for P4 Math', { exact: true })).toHaveValue('');
});

test('Subject Specifics defaults PD to Staff Devt and stores suffix, percentage or weekly cap', async ({
  page: p,
}) => {
  await create(p);
  await open(p, 'Subject Specifics');
  await expect(p.locator('tbody tr')).toHaveCount(30);
  await expect(p.locator('tbody input:checked')).toHaveCount(30);
  await expect(p.locator('tbody input[aria-label^="Teaching Subj?"]:checked')).toHaveCount(29);
  const pd = p.getByLabel('Staff Devt for PD', { exact: true });
  await expect(pd).toBeChecked();
  await expect(p.getByLabel('Teaching Subj? for PD', { exact: true })).toBeDisabled();
  await pd.uncheck();
  const field = (name) => p.getByLabel(name + ' for Art', { exact: true });
  await expect(field('Staff Devt')).not.toBeChecked();
  await field('Staff Devt').check();
  await expect(field('Teaching Subj?')).not.toBeChecked();
  await expect(field('Teaching Subj?')).toBeDisabled();
  await field('Specialist').check();
  await field('Append to name').check();
  await expect(button(p, 'Save changes')).toBeDisabled();
  await field('Suffix').fill('Art');
  await field('Offload').check();
  await field('Offload value').fill('101');
  await expect(button(p, 'Save changes')).toBeDisabled();
  await field('Offload value').fill('20');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await open(p, 'Subject Specifics');
  await expect(field('Teaching Subj?')).not.toBeChecked();
  await expect(field('Staff Devt')).toBeChecked();
  await expect(pd).not.toBeChecked();
  await pd.check();
  await expect(field('Teaching Subj?')).toBeDisabled();
  await expect(field('Suffix')).toHaveValue('Art');
  await expect(field('Offload value')).toHaveValue('20');
  await field('Offload method').focus();
  await field('Offload method').selectOption({ label: 'Max weekly TTB periods' });
  await expect(field('Offload method')).toHaveValue(' periods');
  await field('Offload value').fill('15.5');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  const tab = await blank(p);
  expect(tab.getCell('C1').value).toBe('Teaching Subj?');
  expect(tab.getCell('H1').value).toBe('Staff Devt');
  tab.addRow([2, 'EL', 'No', 'Yes', 'MTL', 0.2]);
  tab.getCell('F2').numFmt = '0%';
  await apply(p, tab);
  await expect(p.getByLabel('Teaching Subj? for EL', { exact: true })).not.toBeChecked();
  await expect(p.getByLabel('Offload value for EL', { exact: true })).toHaveValue('20');
  await expect(p.getByLabel('Suffix for EL', { exact: true })).toHaveValue('MTL');
  await expect(field('Offload method')).toHaveValue(' periods');
  await expect(field('Offload value')).toHaveValue('15.5');
  await field('Specialist').scrollIntoViewIfNeeded();
});

test('both history sheets compare imported workbooks without writing audit rows', async ({ page: p }) => {
  await create(p);
  await open(p, 'Users');
  for (const index of [1, 0]) {
    if (!index) {
      await button(p, 'Menu').click();
      const audit = p.locator('nav summary').getByText('Audit', { exact: true });
      if (!(await audit.evaluate((e) => e.parentElement.open))) await audit.click();
      await button(p, 'Plan history').click();
    }
    const excel = button(p, 'Export Excel').nth(index);
    const count = await p.locator('tbody tr').count();
    await excel.click();
    await expect(button(p, 'Export Blank')).toBeVisible();
    await expect(p.locator('dialog[open] input[type=file]')).toHaveCount(0);
    const event = p.waitForEvent('download');
    await button(p, 'Export All').click();
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(await (await event).path());
    book.worksheets[0].addRow(['Synthetic comparison row']);
    await button(p, 'Import Excel').nth(index).click();
    await expect(button(p, 'Export Blank')).toHaveCount(0);
    await p.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
      name: 'Audit.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await book.xlsx.writeBuffer()),
    });
    await expect(p.locator('dialog[open]')).toContainText('1 unmatched');
    await expect(button(p, 'Apply to draft')).toHaveCount(0);
    await button(p, 'Close').click();
    await expect(p.locator('tbody tr')).toHaveCount(count);
  }
});

test('Program lists support template, fixed order, Cancel, Discard and saved deletion', async ({
  page: p,
}) => {
  test.setTimeout(60000);
  await create(p);
  for (const title of ['Departments', 'Committees', 'CCAs', 'PLTs', 'Events', 'Duties']) {
    await open(p, title);
    await expect(p.locator('#path')).toContainText('Settings  ›  Program'.replaceAll('  ', ' '));
    await expect(p.locator('thead th')).toHaveCount(title === 'PLTs' ? 4 : 3);
    await expect(p.locator('thead th').last()).toContainText('Delete');
    const tab = await blank(p);
    expect(tab.getRow(1).values.slice(1)).toEqual(title === 'PLTs' ? ['Order', 'Name', 'IMP'] : ['Order', 'Name']);
    tab.addRow([1, title + ' One']);
    tab.addRow([2, title + ' Two']);
    await apply(p, tab);
    if (title === 'PLTs') {
      const toggle = p.getByRole('switch').first();
      await expect(toggle).toBeChecked();
      await expect(toggle).toHaveCSS('appearance', 'none');
      await expect(toggle.locator('..')).toContainText('IMP');
    }
    const del = button(p, 'Delete').first();
    p.once('dialog', (d) => d.dismiss());
    await del.click();
    await expect(p.locator('tbody tr')).toHaveCount(2);
    await expect(button(p, 'Save changes')).toBeDisabled();
    p.once('dialog', (d) => d.accept());
    await del.click();
    await expect(p.locator('tbody tr')).toHaveCount(1);
    p.once('dialog', (d) => d.accept());
    await button(p, 'Discard changes').click();
    await expect(p.locator('tbody tr')).toHaveCount(2);
    p.once('dialog', (d) => d.accept());
    await del.click();
    await button(p, 'Save changes').click();
    await expect(p.locator('#dirty')).toBeHidden();
    await expect(p.getByLabel('Name for row 1', { exact: true })).toHaveValue(title + ' Two');
  }
  await reloadWorkingPlan(p);
  for (const title of ['Departments', 'Events', 'Duties']) {
    await open(p, title);
    await expect(p.locator('tbody tr')).toHaveCount(1);
    await expect(p.getByLabel('Name for row 1', { exact: true })).toHaveValue(title + ' Two');
  }
});
test('source deletion preserves other subjects and generated tables have no Delete', async ({ page: p }) => {
  await create(p);
  await open(p, 'Subject Load');
  await p.getByLabel('EL for P1', { exact: true }).fill('15');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await open(p, 'Subjects');
  p.once('dialog', (d) => d.accept());
  await button(p, 'Delete').first().click();
  await reloadWorkingPlan(p);
  await open(p, 'Subjects');
  await button(p, 'Restore').click();
  await expect(p.locator('tbody tr')).toHaveCount(29);
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await open(p, 'Subject Load');
  await expect(p.getByLabel('FT for P1', { exact: true })).toHaveCount(0);
  await expect(p.getByLabel('EL for P1', { exact: true })).toHaveValue('15');
  for (const title of ['Subject Load', 'Subject Type', 'Subject Specifics', 'Fortnight Split']) {
    await open(p, title);
    await expect(p.locator('thead th[data-field=delete]')).toHaveCount(0);
    await expect(button(p, 'Delete')).toHaveCount(0);
  }
});

test('Classes and Venues delete only the selected record after Save', async ({ page: p }) => {
  await create(p);
  await open(p, 'Classes');
  await button(p, 'Add row').click();
  await p.getByLabel('Name for row 1', { exact: true }).fill('Sample');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  for (const [title, count] of [
    ['Classes', 0],
    ['List', 142],
  ]) {
    await open(p, title);
    p.once('dialog', (d) => d.accept());
    await button(p, 'Delete').first().click();
    await button(p, 'Save changes').click();
    await expect(p.locator('#dirty')).toBeHidden();
    await reloadWorkingPlan(p);
    await open(p, title);
    await expect(p.locator('tbody tr')).toHaveCount(count);
  }
});

test('HR Appointments uses the shared sheet and allows the same formal role with different short names', async ({
  page: p,
}) => {
  await create(p);
  const openHR = async () => {
    await button(p, 'Menu').click();
    for (const name of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(name, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, 'Appointments').click();
  };
  await openHR();
  await expect(p.locator('tbody tr')).toHaveCount(0);
  await expect(p.locator('thead th')).toHaveCount(4);
  await expect(p.locator('thead th').last()).toContainText('Delete');
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual(['Order', 'Formal Role Name', 'Short Name']);
  tab.addRow([1, 'School Counsellor', 'Counsellor']);
  tab.addRow([2, 'School Counsellor', 'SC']);
  await apply(p, tab);
  await reloadWorkingPlan(p);
  await openHR();
  const short = p.getByLabel('Short Name for row 2', { exact: true });
  await expect(short).toHaveValue('SC');
  await short.fill('counsellor');
  await expect(button(p, 'Save changes')).toBeDisabled();
  await short.fill('SC');
  await button(p, 'Add row').click();
  await p.getByLabel('Formal Role Name for row 3', { exact: true }).fill('Year Head');
  await p.getByLabel('Short Name for row 3', { exact: true }).fill('YH');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  p.once('dialog', (d) => d.accept());
  await button(p, 'Delete').last().click();
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await expect(p.locator('tbody tr')).toHaveCount(2);
});

test('HR Groups keeps text short names, employment switches and free notes through Excel and Save', async ({
  page: p,
}) => {
  await create(p);
  const open = async () => {
    await button(p, 'Menu').click();
    for (const name of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(name, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, 'Groups').click();
  };
  await open();
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Order',
    'Formal Group Name',
    'Short Name',
    'Is employment tag?',
    'Notes',
  ]);
  tab.addRow([1, 'Part time', '4/5', 'Yes', 'Line one\nLine two']);
  await apply(p, tab);
  await button(p, 'Add row').click();
  const toggle = p.getByRole('switch', { name: 'Is employment tag? for row 2' });
  await expect(toggle).not.toBeChecked();
  await p.getByLabel('Formal Group Name for row 2').fill('School Leaders');
  await p.getByLabel('Short Name for row 2').fill('SL');
  await toggle.click();
  await p.getByLabel('Notes for row 2').fill('Free text');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await open();
  await expect(toggle).toBeChecked();
  await expect(p.getByLabel('Short Name for row 1')).toHaveValue('4/5');
  await expect(p.getByLabel('Notes for row 1')).toHaveValue('Line one\nLine two');
  await expect(p.getByLabel('Notes for row 2')).toHaveValue('Free text');
  await expect(p.locator('thead th').last()).toContainText('Delete');
  await button(p, 'Export Excel').first().click();
  const download = p.waitForEvent('download');
  await button(p, 'Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await download).path());
  expect(book.worksheets[0].getColumn(6).hidden).toBe(true);
  expect(book.worksheets[0].getRow(2).values.slice(2, 6)).toEqual([
    'Part time',
    '4/5',
    'Yes',
    'Line one\nLine two',
  ]);
});

test('Group Membership uses both saved lists, supports Excel and has no Settings Relief', async ({
  page: p,
}) => {
  await create(p);
  const hr = async (name) => {
    await button(p, 'Menu').click();
    for (const label of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(label, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await expect(p.locator('nav').getByText('Relief', { exact: true })).toHaveCount(0);
    await button(p, name).click();
  };
  await hr('Appointments');
  const a = await blank(p);
  for (let i = 1; i <= 59; i++) a.addRow([i, 'Role', 'A' + i]);
  await apply(p, a);
  await hr('Groups');
  const g = await blank(p);
  for (let i = 1; i <= 22; i++) g.addRow([i, 'Group ' + i, 'G' + i, 'No', '']);
  await apply(p, g);
  await hr('Group Membership');
  await expect(p.locator('tbody input[type=checkbox]')).toHaveCount(1298);
  await expect(p.locator('thead th')).toHaveCount(23);
  await expect(button(p, 'Add row')).toBeHidden();
  await expect(button(p, 'Delete')).toHaveCount(0);
  const cell = (r, c) => p.getByLabel('A' + r + ' · G' + c, { exact: true });
  await expect(cell(1, 1)).not.toBeChecked();
  await cell(1, 1).check();
  await cell(1, 2).check();
  await cell(59, 22).check();
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await hr('Group Membership');
  await expect(cell(59, 22)).toBeChecked();
  await expect(cell(1, 1)).toBeChecked();
  await expect(cell(1, 2)).toBeChecked();
  const m = await blank(p);
  expect(m.getRow(1).values.slice(1, 4)).toEqual(['Appointment Shortform', 'G1', 'G2']);
  m.addRow(['A1', 'No', 'Yes']);
  await apply(p, m);
  await expect(cell(1, 1)).not.toBeChecked();
  await expect(cell(1, 2)).toBeChecked();
  await expect(cell(59, 22)).toBeChecked();
});

test('Offload Factors separates role, group and employment targets, supports percentages and deletion', async ({
  page: p,
}) => {
  await create(p);
  const hr = async (name) => {
    await button(p, 'Menu').click();
    for (const label of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(label, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, name).click();
  };
  await hr('Appointments');
  const a = await blank(p);
  a.addRow([1, 'School Counsellor', 'SC']);
  await apply(p, a);
  await hr('Groups');
  const g = await blank(p);
  g.addRow([1, 'Steering Committee', 'SC', 'No', '']);
  g.addRow([2, 'Beginning Teacher', 'BT', 'Yes', '']);
  await apply(p, g);
  await hr('Offload Factors');
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Applies to',
    'Offload %',
    'Acting offload %',
    'Weekly cap',
    'Notes',
  ]);
  tab.addRow(['Group: SC', 0.3, 0, 18.5, 'Example']);
  tab.getCell('B2').numFmt = '0%';
  await apply(p, tab);
  await expect(p.getByLabel('Offload % for row 1', { exact: true })).toHaveValue('30');
  await button(p, 'Add row').click();
  const target = p.getByLabel('Applies to for row 2');
  const checkFit = async () => {
    const space = await target.evaluate((select) => {
      const cell = select.closest('td');
      return Math.floor(
        Math.min(cell.getBoundingClientRect().right, cell.nextElementSibling.getBoundingClientRect().left) -
          select.getBoundingClientRect().right,
      );
    });
    expect(space).toBeGreaterThanOrEqual(0);
  };
  await checkFit();
  await p.setViewportSize({ width: 375, height: 760 });
  await button(p, 'Compact').click();
  await checkFit();
  await p.setViewportSize({ width: 1280, height: 800 });
  await checkFit();
  await button(p, 'Compact').click();
  await checkFit();
  await target.focus();
  await expect(target.locator('option')).toHaveCount(4);
  await expect(target.locator('option')).toHaveText(['Choose…', 'SC (Appointment)', 'BT', 'SC (Group)']);
  await target.selectOption({ label: 'SC (Group)' });
  await expect(button(p, 'Save changes')).toBeDisabled();
  await target.selectOption({ label: 'BT' });
  await p.getByLabel('Offload % for row 2', { exact: true }).fill('10');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await hr('Offload Factors');
  await expect(target.locator('option:checked')).toHaveText('BT');
  await checkFit();
  await expect(p.getByLabel('Applies to for row 1').locator('option:checked')).toHaveText('SC (Group)');
  await expect(p.getByLabel('Acting offload % for row 1')).toHaveValue('0');
  p.once('dialog', (d) => d.accept());
  await button(p, 'Delete').first().click();
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await expect(p.locator('tbody tr')).toHaveCount(1);
});

test('Exclusions shows ten columns, empty teacher list and nonblocking cross warnings', async ({
  page: p,
}) => {
  const hr = async () => {
    await button(p, 'Menu').click();
    for (const label of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(label, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, 'Exclusions').click();
  };
  await create(p);
  await hr();
  await expect(p.locator('thead th')).toHaveCount(10);
  await expect(p.locator('thead th').last()).toContainText('Delete');
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Teacher',
    'P1',
    'P2',
    'P3',
    'P4',
    'P5',
    'P6',
    'Notes',
    'Status',
  ]);
  await button(p, 'Add row').click();
  const teacher = p.getByLabel('Teacher for row 1', { exact: true });
  await expect(teacher.locator('option')).toHaveText('No teachers yet');
  await expect(button(p, 'Save changes')).toBeDisabled();
  p.once('dialog', (d) => d.accept());
  await button(p, 'Delete').click();
  await p.route('**/deploy/api/{create,state}', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const plan = json.plans.at(-1);
    const teacherId = '88888888-1234-1234-1234-123456789abc';
    plan.teachers = [{ id: teacherId, ttbName: 'Teacher A' }];
    plan.ip = {
      assignments: ['P1', 'P3'].map((level) => ({ teacherId, level, subjectId: plan.subjects[1].id })),
    };
    await route.fulfill({ response, json });
  });
  try {
    await create(p);
    await hr();
    await button(p, 'Add row').click();
    await teacher.selectOption({ label: 'Teacher A' });
    const p1 = p.getByLabel('Exclude P1 for row 1');
    await p1.check();
    await p.getByLabel('Exclude P6 for row 1').check();
    await p.getByLabel('Notes for row 1').fill('Two\nlines');
    const status = p.locator('tbody td[data-field=status]');
    await expect(status).toHaveText('⚠ 1 assignment · P1 EL');
    await expect(button(p, 'Save changes')).toBeEnabled();
    expect(await p1.evaluate((e) => getComputedStyle(e, '::after').content)).toContain('×');
    await p1.uncheck();
    await expect(status).toHaveText('');
    p.once('dialog', (d) => d.dismiss());
    await button(p, 'Delete').click();
    await expect(teacher).toBeVisible();
  } finally {
    // A background state refresh can still be using the Exclusions fixture.
    // Finish its response before Playwright tears down the page.
    await p.unrouteAll({ behavior: 'wait' });
  }
});

test('Teachers sheet previews names, marks duplicates, preserves Notes and restricts ID and Delete', async ({
  page: p,
}) => {
  const name = await create(p);
  const hr = async (title) => {
    await button(p, 'Menu').click();
    for (const label of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(label, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, title).click();
  };
  await hr('Appointments');
  const a = await blank(p);
  a.addRow([1, 'Head of Department', 'HOD']);
  await apply(p, a);
  await hr('Groups');
  const g = await blank(p);
  g.addRow([1, 'Beginning Teacher', 'BT', 'Yes', '']);
  g.addRow([2, 'Team', 'Team', 'No', '']);
  g.addRow([3, 'Part time', '4/5', 'Yes', '']);
  await apply(p, g);
  await open(p, 'Subject Specifics');
  const spec = await blank(p);
  spec.addRow([2, 'EL', 'Yes', 'Yes', 'English', '']);
  await apply(p, spec);
  await hr('Teachers');
  const add = () => button(p, 'Add row').click();
  await add();
  await expect(p.getByLabel('Status for row 1')).toHaveValue('Deploy');
  const statusField = p.getByLabel('Status for row 1');
  await statusField.selectOption('Inactive');
  await expect(statusField).toHaveValue('Inactive');
  await statusField.selectOption('Deploy');
  await expect(statusField).toHaveValue('Deploy');
  await expect(p.locator('th[data-field=status] button')).toHaveAttribute(
    'title',
    /Deploy.*Active.*Inactive/,
  );
  await p.getByLabel('Basic Name for row 1').fill('Alex');
  await add();
  await p.getByLabel('Basic Name for row 2').fill('alex');
  await expect(p.locator('td[data-field=ttbName][aria-invalid=true]')).toHaveCount(2);
  await expect(button(p, 'Save changes')).toBeDisabled();
  await p.getByLabel('Basic Name for row 2').fill('Alex');
  await p.setViewportSize({ width: 850, height: 430 });
  await p.getByLabel('Appointment for row 2').click();
  await expect(p.locator('.teacher-choices:popover-open strong')).toContainText('Appointment · Alex');
  await p.getByRole('checkbox',{name:'HOD',exact:true}).check();
  await p.getByLabel('Ag. HOD').check();
  await button(p, 'Done').click();
  await expect(p.locator('.teacher-choices:popover-open')).toHaveCount(0);
  await p.getByLabel('Offload % for row 2').fill('35');
  await p.getByLabel('Employment for row 2').click();
  await expect(p.locator('.teacher-choices:popover-open strong')).toContainText('Employment · Alex');
  await expect(p.locator('.teacher-choices:popover-open input')).toHaveCount(2);
  await p.getByRole('checkbox', { name: 'BT', exact: true }).check();
  await p.getByRole('checkbox', { name: '4/5', exact: true }).check();
  await button(p, 'Done').click();
  await expect(p.locator('.teacher-choices:popover-open')).toHaveCount(0);
  await expect(p.locator('td[data-field=ttbName]').last()).toHaveText('Alex (BT) (4/5)');
  await p.getByLabel('Subj modifier for row 2').click();
  await expect(p.locator('.teacher-choices:popover-open strong')).toContainText('Subj modifier · Alex');
  await p.getByRole('checkbox', { name: 'EL', exact: true }).check();
  await p.keyboard.press('Escape');
  await p.getByLabel('Modifiers for row 2').fill('Mentor');
  await p.getByLabel('Notes for row 2').fill('First\nSecond');
  await expect(p.locator('td[data-field=ttbName]').last()).toHaveText('Alex (BT) (4/5) (English) (Mentor)');
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await hr('Teachers');
  await expect(p.getByLabel('Notes for row 2')).toHaveValue('First\nSecond');
  await expect(p.getByLabel('Appointment for row 2')).toContainText('Ag. HOD');
  await expect(p.getByLabel('Offload % for row 2')).toHaveValue('35');
  await expect(p.locator('.teacher-custom')).toHaveCount(1);
  await expect(p.locator('td[data-field=id]').first()).toHaveText(/^[0-9a-f-]{36}$/);
  await expect(button(p, 'Delete')).toHaveCount(2);
  const id = await p.locator('td[data-field=id]').first().textContent();
  await button(p, 'Export Excel').click();
  const download = p.waitForEvent('download');
  await button(p, 'Export All').click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.getCell('H3').value).toBe('First\nSecond');
  sheet.getCell('H3').value = 'Updated\nNotes';
  await apply(p, sheet);
  await expect(p.getByLabel('Notes for row 2')).toHaveValue('Updated\nNotes');
  const original = await blank(p);
  original.addRow(['Alex', '', 'Alex', '', '', '', 'Inactive', 'Historic', '',id]);
  await apply(p, original);
  await expect(p.locator('tr.sheet-inactive td[data-field=ttbName]')).toHaveText('Alex');
  await expect(p.locator('td[data-field=ttbName]').first()).toHaveText('Alex (BT) (4/5) (English) (Mentor)');
  await hr('Exclusions');
  await add();
  await expect(p.getByLabel('Teacher for row 1').locator('option')).toHaveText([
    'Choose…',
    'Alex',
    'Alex (BT) (4/5) (English) (Mentor)',
  ]);
  await p.context().addCookies([{ name: 'gsis_local_role', value: 'kp', url: 'http://127.0.0.1:8791' }]);
  await p.reload();
  await p
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Load', exact: true })
    .click();
  await expect(p.locator('#plan')).toHaveText(name);
  await hr('Teachers');
  await expect(p.locator('td[data-field=id]')).toHaveCount(0);
  await expect(button(p, 'Delete')).toHaveCount(0);
  const tab = await blank(p);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'TTb Name',
    'Modifiers',
    'Basic Name',
    'Appointment',
    'Employment',
    'Subj modifier',
    'Status',
    'Notes',
    'Offload %',
  ]);
});

test('first status choice on new rows survives focus changes, keyboard selection and reload', async ({ page: p }) => {
  await create(p);
  async function openTeachers() {
    await button(p, 'Menu').click();
    for (const label of ['Settings', 'HR']) {
      const header = p.locator('nav summary').getByText(label, { exact: true });
      if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
    }
    await button(p, 'Teachers').click();
    await expect(button(p, 'Add row')).toBeEnabled();
  }
  await openTeachers();
  for (let i = 1; i <= 4; i++) {
    await button(p, 'Add row').click();
    const status = p.getByLabel('Status for row ' + i, { exact: true });
    if (i % 2) await status.selectOption('Inactive');
    else await status.press('End');
    const basic = p.getByLabel('Basic Name for row ' + i, { exact: true });
    await basic.fill('Example ' + i);
    await expect(status).toHaveValue('Inactive');
  }
  await button(p, 'Save changes').click();
  await expect(p.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(p);
  await openTeachers();
  await expect(p.locator('tbody td[data-field=status] select option:checked').allTextContents()).resolves.toEqual(Array(4).fill('Inactive'));
});
