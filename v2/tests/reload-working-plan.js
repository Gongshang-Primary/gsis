import { expect } from '@playwright/test';

// A different test may have published a plan in the shared local school.
// Resume this test's working plan explicitly before checking draft recovery.
export async function reloadWorkingPlan(page) {
  const header = page.locator('#plan');
  const name = await header.textContent();
  await page.reload();
  await expect(page.getByRole('button', { name: 'New plan', exact: true })).toBeVisible();
  if ((await header.textContent()) !== name) {
    const row = page.locator('tbody tr').filter({ has: page.getByText(name, { exact: true }) });
    await row.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(header).toHaveText(name);
  }
}
