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
  const pending = page.locator('header #dirty');
  await expect(page.locator('main').getByText(/Pending changes/)).toHaveCount(0);
  await expect(pending).toBeHidden();
  for (const value of ['first', 'second']) {
    await note.fill(value);
    await expect(pending).toHaveText('Pending (1)');
    await pending.click();
    await expect(page.locator('#drafts')).toHaveText(name + ' copy · Notes');
    await page.keyboard.press('Escape');
    await row.getByText('Save note').click();
    await expect(note).toBeEditable();
    await expect(pending).toBeHidden();
    await expect(row.getByText('Save note')).toBeDisabled();
  }
  await page.reload();
  await expect(note).toHaveValue('second');
  await button('Menu').click();
  await page.locator('nav').getByText('Audit', { exact: true }).click();
  await page.locator('nav').getByText('Plan history', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plan history' })).toBeVisible();
});

test('a remote save keeps the draft note and cursor in place', async ({ page, context }) => {
  const name = 'Focus ' + Date.now();
  await page.goto('/deploy');
  await page.getByRole('button', { name: 'New plan' }).click();
  await page.getByLabel('Plan name').fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  const note = page.getByLabel('Notes for ' + name);
  await note.fill('abc');
  await note.press('ArrowLeft');
  const response = await context.request.post('/deploy/api/create', {
    data: { name: name + ' remote', expectedActor: 'admin@gsps.edu.sg' },
  });
  expect(response.ok()).toBeTruthy();
  await expect(page.getByLabel('Notes for ' + name + ' remote')).toBeVisible();
  const active = page.getByLabel('Notes for ' + name, { exact: true });
  await expect(active).toBeFocused();
  await page.keyboard.type('x');
  await expect(active).toHaveValue('abxc');
});
