import { test, expect } from '@playwright/test';
test('blank plan, independent copy, row note, and audit', async ({ page }) => {
  const name = 'Term ' + Date.now();
  const button = (n) => page.getByRole('button', { name: n, exact: true });
  await page.goto('/deploy');
  await button('New plan').click();
  await page.getByLabel('Plan name').fill(name);
  await button('Create').click();
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  await button('Duplicate').first().click();
  await page.getByLabel('Plan name').fill(name + ' copy');
  await page.locator('dialog').getByRole('button', { name: 'Duplicate' }).click();
  const row = page.locator('tbody tr').filter({ hasText: name + ' copy' });
  await expect(row).toHaveCount(1);
  const note = row.locator('textarea');
  for (const value of ['first', 'second']) {
    await note.fill(value);
    await row.getByText('Save note').click();
    await expect(note).toBeEditable();
    await expect(row.getByText('Save note')).toBeDisabled();
  }
  await page.reload();
  await expect(note).toHaveValue('second');
  await button('Menu').click();
  await page.locator('nav').getByText('Audit', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Audit' })).toBeVisible();
});
