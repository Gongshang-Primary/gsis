import { test, expect } from '@playwright/test';

test('Edit Info keeps inactive contact IDs editable without activating them', async ({ page, baseURL }) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const name = 'Directory ' + crypto.randomUUID().slice(0, 8);
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true });
  const edit = async () => {
    await button('Menu').click();
    await button('Edit Info').click();
    await expect(button('Add contact')).toBeVisible();
  };
  await page.goto('/contacts/');
  await edit();
  await button('Add contact').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Display name').fill(name);
  await expect(dialog.getByLabel('GSPS email (optional)')).toHaveValue('');
  await expect(dialog.getByLabel('Status')).toHaveValue('Active');
  await dialog.getByLabel('Status').selectOption('Inactive');
  await button('Add contact', dialog).click();
  await expect(dialog).toHaveCount(0);
  const show = page.getByLabel('Show inactive staff');
  const status = page.getByLabel(name + ' · Status');
  const email = page.getByLabel(name + ' · GSPS email');
  const address = 'test.' + crypto.randomUUID().slice(0, 8) + '@gsps.edu.sg';
  await expect(show).toBeChecked();
  await expect(email).toHaveValue('');
  await email.fill(address);
  await show.click();
  await expect(show).toBeChecked();
  await expect(email).toBeVisible();
  await button('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await expect(status).toHaveValue('Inactive');
  await page.reload();
  await edit();
  await expect(show).not.toBeChecked();
  await expect(email).toBeHidden();
  await show.check();
  await expect(email).toHaveValue(address);
  await expect(status).toHaveValue('Inactive');
  await status.selectOption('Active');
  await button('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await page.reload();
  await edit();
  await expect(show).not.toBeChecked();
  await expect(email).toBeVisible();
  await expect(status).toHaveValue('Active');
  const details = page.getByLabel('Show directory details');
  const fields = new Map([
    ['Basic Name', 'Sample'],
    ['Role', 'Teacher'],
    ['EO Appt Level', 'EO'],
    ['Appointment Status', 'Acting'],
    ['Employment Modifier', 'Part time'],
    ['Subject Modifier', 'Art'],
    ['MK Modifier', 'MK'],
  ]);
  const cell = (field) => page.getByLabel(name + ' · ' + field, { exact: true });
  await expect(details).not.toBeChecked();
  await expect(cell('MK Modifier')).toHaveCount(0);
  await cell('EXT').fill('123');
  await details.check();
  await expect(cell('EXT')).toHaveValue('123');
  for (const [label, value] of fields) {
    if (label === 'MK Modifier') await cell(label).selectOption(value);
    else await cell(label).fill(value);
  }
  await details.click();
  await expect(details).toBeChecked();
  await button('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await page.reload();
  await edit();
  await details.check();
  await expect(cell('EXT')).toHaveValue('123');
  for (const [label, value] of fields) await expect(cell(label)).toHaveValue(value);
  await cell('MK Modifier').selectOption('');
  await status.selectOption('Inactive');
  await button('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await expect(email).toBeHidden();
  await show.check();
  await expect(email).toHaveValue(address);
  await expect(status).toHaveValue('Inactive');
  await details.check();
  await expect(cell('MK Modifier')).toHaveValue('');
});
