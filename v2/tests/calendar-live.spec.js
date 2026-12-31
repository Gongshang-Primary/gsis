import { calendarView } from './calendar-navigation.mjs';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const path = '/v2/calendar/';
const button = (root, name) => root.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');
const field = (page, label) => dialog(page).getByLabel(label, { exact: true });
const row = (page, title) =>
  page.locator('#content tbody tr').filter({ has: page.getByText(title, { exact: true }) });
const selectedYear = (page) => page.getByLabel('Calendar year', { exact: true });
async function save(page, name = 'Apply changes', commit = true) {
  await button(dialog(page), name).click();
  await expect(dialog(page)).toHaveCount(0);
  if (commit && name !== 'Show to teachers') {
    await button(page, 'Save').click();
    await expect(button(page, 'Save')).toBeDisabled();
    await expect(page.locator('.cal-local')).toContainText('No unsaved edits');
  }
}

test('Calendar tabs show live edits, merge separate fields and keep conflicting drafts open', async ({
  page: first,
  context,
  baseURL,
}) => {
  test.setTimeout(75000);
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
  await calendarView(first, 'Events');
  await button(first, 'List').click();

  await second.goto(path);
  await calendarView(second, 'Events');
  await button(second, 'List').click();
  await selectedYear(second).selectOption(year);
  for (const page of [first, second]) await expect(selectedYear(page)).toHaveValue(year);

  await test.step('An idle tab sees the new event without a refresh', async () => {
    await button(first, 'Add event').click();
    await field(first, 'Event name').fill(title);
    await field(first, 'Venue').fill('Library');
    await save(first, 'Apply changes', false);
    await expect(row(second, title)).toHaveCount(0);
    await button(first, 'Save').click();
    await expect(row(second, title)).toContainText('Library', { timeout: 7000 });
  });

  await test.step('Both edits of the same event survive when the fields differ', async () => {
    for (const page of [first, second]) await button(row(page, title), 'Edit').click();
    await field(first, 'Venue').fill('Music Room');
    await field(second, 'Notes').fill('Bring worksheets');
    await save(first);
    await expect(field(second, 'Notes')).toHaveValue('Bring worksheets');
    await save(second);
    for (const page of [second, first]) {
      await expect(row(page, title)).toContainText('Music Room', { timeout: 7000 });
      await expect(row(page, title)).not.toContainText('Bring worksheets');
      await button(row(page, title), 'Edit').click();
      await expect(field(page, 'Notes')).toHaveValue('Bring worksheets');
      await page.keyboard.press('Escape');
      await expect(selectedYear(page)).toHaveValue(year);
    }
  });

  await test.step('A conflicting second edit stays in the local draft and cannot replace the first edit', async () => {
    for (const page of [first, second]) await button(row(page, title), 'Edit').click();
    await field(first, 'Venue').fill('Hall');
    await field(second, 'Venue').fill('Canteen');
    await save(first);
    await save(second, 'Apply changes', false);
    await button(second, 'Save').click();
    await expect(second.locator('.cal-save-error')).toContainText(/changed/i);
    await button(row(second, title), 'Edit').click();
    await expect(field(second, 'Venue')).toHaveValue('Canteen');

    // Check persistence independently while the second user's unsaved draft is still open.
    await first.reload();
    await calendarView(first, 'Events');
    await button(first, 'List').click();
    await selectedYear(first).selectOption(year);
    await expect(row(first, title)).toContainText('Hall');
    await button(row(first, title), 'Edit').click();
    await expect(field(first, 'Notes')).toHaveValue('Bring worksheets');
    await expect(field(second, 'Notes')).toHaveValue('Bring worksheets');
    await expect(field(second, 'Venue')).toHaveValue('Canteen');
  });
});

test('School calendar saves day notes, staff tags, formatting and a single event spanning both shifts', async ({
  page,
  baseURL,
}) => {
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  const click = (name) => button(page, name).click();
  await page.goto(path);
  await expect(selectedYear(page)).toBeVisible();
  const years = await selectedYear(page).locator('option').allTextContents();
  const year = Array.from({ length: 40 }, (_, i) => String(2050 + i)).find((y) => !years.includes(y));
  await click('New year');
  await field(page, 'Year').fill(year);
  await save(page, 'Create year');
  await click('Split shifts');
  await dialog(page).getByLabel('Two after-school shifts').check();
  await save(page);
  await calendarView(page, 'Glossary');
  await click('Add Tag');
  await field(page, 'Tag').fill('CCA');
  await field(page, 'Meaning').fill('Activity');
  await save(page, 'Apply Tag');
  await calendarView(page, 'Conditional Formatting');
  await click('Add Rule');
  await field(page, 'Rule name').fill('CCA rule');
  await field(page, 'Glossary tag').selectOption('CCA');
  await field(page, 'Fill hex').fill('#ABCDEF');
  await save(page, 'Apply Rule');
  await calendarView(page, 'Events');
  const day = year + '-01-02';
  const note = 'Day note ' + day;
  await click('Add note · ' + note);
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Day note', exact: true }).fill('Staff reminder');
  await click('Save');
  await expect(button(page, 'Save')).toBeDisabled();
  await click('Add · ' + day + ' · After School · PM(ii)');
  await expect(field(page, 'Shift')).toHaveValue('PM_II');
  await field(page, 'Shift').selectOption('BOTH');
  await field(page, 'Tag').selectOption('CCA');
  const hidden = field(page, 'Keep hidden from general staff? Usually used for tentative planning.');
  await expect(hidden).toBeChecked();
  await hidden.uncheck();
  await field(page, 'Event name').fill('Football');
  await field(page, 'Audience').selectOption('Staff and parents');
  await field(page, 'Parent title').fill('Team practice');
  await save(page);
  await click('Publish');
  await save(page, 'Show to teachers', false);
  await page.reload();
  await calendarView(page, 'Events');
  await selectedYear(page).selectOption(year);
  await expect(button(page, 'Staff reminder · ' + note)).toHaveText('Staff reminder');
  const cards = page.locator('.cal-event').filter({ hasText: '[CCA] Football' });
  await expect(cards.first()).toHaveCSS('background-color', 'rgb(171, 205, 239)');
  await calendarView(page, 'Weekly view');
  await expect(page.locator('.cal-event').filter({ hasText: '[CCA] Football' })).toHaveCount(1);
  await calendarView(page, 'Parent view');
  await expect(page.locator('tbody')).toContainText('Team practice');
  await expect(page.locator('tbody')).not.toContainText(/Football|CCA|Staff reminder/);
});

test('Weekly view keeps the final December date above the phone screen edge', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T02:00:00Z'));
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(path);
  // Previous cases can leave only future calendar years in this shared test school.
  await button(page, 'Today').click();
  await expect(page.getByLabel('Week containing')).toHaveValue('2026-12-31');
  const cell = page.locator('.cal-cell[data-date="2026-12-31"]').first();
  await expect(cell).toBeInViewport({ ratio: 0.98 });
  await expect(page.locator('#content .sheet-scroll')).toBeInViewport({ ratio: 0.99 });
});
