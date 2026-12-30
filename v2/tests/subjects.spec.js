import { reloadWorkingPlan } from './reload-working-plan.js';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function open(page) {
  await button(page, 'Menu').click();
  for (const name of ['Settings', 'Program'])
    await page.locator('nav summary').getByText(name, { exact: true }).click();
  await button(page, 'Subjects').click();
  await expect(page.locator('tbody tr')).toHaveCount(30);
}
test('editable subject names, fixed order, drafts, filtering and Excel', async ({ page }) => {
  await page.goto('/deploy');
  await button(page, 'New plan').click();
  const plan = 'Subjects ' + Date.now();
  await page.getByLabel('Plan name').fill(plan);
  await button(page, 'Create').click();
  await expect(page.locator('#plan')).toHaveText(plan);
  await open(page);
  await expect(page.locator('thead th')).toHaveCount(4);
  await expect(page.locator('td[data-field="order"] textarea')).toHaveCount(0);
  const long = page.getByLabel('Long name for row 1', { exact: true });
  const short = page.getByLabel('Short name for row 1', { exact: true });
  await expect(long).toHaveValue('Form Teacher');
  await short.fill('el');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await expect(page.locator('td[aria-invalid=true]')).toHaveCount(2);
  await expect(page.locator('#drafts')).toContainText('Subjects');
  await reloadWorkingPlan(page);
  await open(page);
  await button(page, 'Restore').click();
  await expect(short).toHaveValue('el');
  await short.fill('FTX');
  await long.fill('Form Teacher Period');
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(page);
  await open(page);
  await expect(long).toHaveValue('Form Teacher Period');
  await button(page, 'Filter Short name').click();
  await button(page, 'Sort A to Z').click();
  await expect(page.locator('tbody td[data-field="order"]').first()).toHaveText('25');
  await button(page, 'Export Excel').click();
  const event = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await event).path());
  const tab = book.worksheets[0];
  expect(tab.getRow(1).values.slice(1)).toEqual(['Order', 'Long name', 'Short name', '_PlanRowId']);
  expect(tab.getColumn(4).hidden).toBe(true);
  expect(tab.getRow(2).values.slice(1,4)).toEqual(['1', 'Form Teacher Period', 'FTX']);
  tab.getCell('B2').value = 'Form period';
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Subjects.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await button(page, 'Apply to draft').click();
  await expect(long).toHaveValue('Form period');
  await button(page, 'Add row').click();
  await page.getByLabel('Long name for row 31', { exact: true }).fill('School programme');
  await page.getByLabel('Short name for row 31', { exact: true }).fill('SP');
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await expect(page.locator('tbody tr')).toHaveCount(31);
});
