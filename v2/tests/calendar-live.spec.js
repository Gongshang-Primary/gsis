import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const path = '/v2/calendar/';
const button = (root, name) => root.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');
const field = (page, label) => dialog(page).getByLabel(label, { exact: true });
const row = (page, title) =>
  page.locator('#content tbody tr').filter({ has: page.getByText(title, { exact: true }) });
const selectedYear = (page) => page.getByLabel('Calendar year', { exact: true });
async function save(page, name = 'Save changes') {
  await button(dialog(page), name).click();
  await expect(dialog(page)).toHaveCount(0);
}

test('Calendar tabs show live edits, merge separate fields and keep conflicting drafts open', async ({
  page: first,
  context,
  baseURL,
}) => {
  test.setTimeout(45000);
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  const second = await context.newPage();
  const title = 'Calendar rehearsal ' + randomUUID();
  await first.goto(path);
  await expect(selectedYear(first)).toBeVisible();
  const years = await selectedYear(first).locator('option').allTextContents();
  const year = Array.from({ length: 50 }, (_, i) => String(2099 - i)).find((y) => !years.includes(y));
  expect(year).toBeTruthy();
  await button(first, 'New year').click();
  await field(first, 'Year').fill(year);
  await save(first, 'Create year');
  await button(first, 'Events').click();

  await second.goto(path);
  await selectedYear(second).selectOption(year);
  for (const page of [first, second]) await expect(selectedYear(page)).toHaveValue(year);

  await test.step('An idle tab sees the new event without a refresh', async () => {
    await button(first, 'Add event').click();
    await field(first, 'Event').fill(title);
    await field(first, 'Venue').fill('Library');
    await save(first);
    await expect(row(second, title)).toContainText('Library', { timeout: 7000 });
  });

  await test.step('Both edits of the same event survive when the fields differ', async () => {
    for (const page of [first, second]) await button(row(page, title), 'Edit').click();
    await field(first, 'Venue').fill('Music Room');
    await field(second, 'Planning notes').fill('Bring worksheets');
    await save(first);
    await expect(field(second, 'Planning notes')).toHaveValue('Bring worksheets');
    await save(second);
    for (const page of [second, first]) {
      await expect(row(page, title)).toContainText('Music Room', { timeout: 7000 });
      await expect(row(page, title)).toContainText('Bring worksheets', { timeout: 7000 });
      await expect(selectedYear(page)).toHaveValue(year);
    }
  });

  await test.step('A conflicting second edit stays in the form and cannot replace the first edit', async () => {
    for (const page of [first, second]) await button(row(page, title), 'Edit').click();
    await field(first, 'Venue').fill('Hall');
    await field(second, 'Venue').fill('Canteen');
    await save(first);
    await button(dialog(second), 'Save changes').click();
    await expect(dialog(second).getByRole('alert')).toContainText(/changed/i);
    await expect(field(second, 'Venue')).toHaveValue('Canteen');

    // Check persistence independently while the second user's unsaved draft is still open.
    await first.reload();
    await selectedYear(first).selectOption(year);
    await expect(row(first, title)).toContainText('Hall');
    await expect(row(first, title)).toContainText('Bring worksheets');
    await expect(field(second, 'Venue')).toHaveValue('Canteen');
  });
});
