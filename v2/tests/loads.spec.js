import { reloadWorkingPlan } from './reload-working-plan.js';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const cell = (p, name) => p.getByLabel(name + ' for P1', { exact: true });
async function open(page, title = 'Subject Load') {
  await button(page, 'Menu').click();
  for (const name of ['Settings', 'Program']) {
    const header = page.locator('nav summary').getByText(name, { exact: true });
    if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
  }
  await button(page, title).click();
}
async function start(page) {
  const name = 'Load ' + Date.now();
  await page.goto('/deploy');
  await button(page, 'New plan').click();
  await page.getByLabel('Plan name').fill(name);
  await button(page, 'Create').click();
  await expect(page.locator('#plan')).toHaveText(name);
  await open(page);
  return name;
}
async function save(page) {
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await expect(page.locator('#notice')).toBeHidden();
}
test('all subject loads start blank, retain half periods and n/a, and survive subject changes', async ({
  page,
}) => {
  await start(page);
  await expect(page.locator('thead th')).toHaveCount(31);
  await expect(page.locator('tbody tr')).toHaveCount(6);
  await expect(page.locator('tbody textarea')).toHaveCount(180);
  expect(
    await page.locator('tbody textarea').evaluateAll((nodes) => nodes.every((n) => n.value === '')),
  ).toBe(true);
  await expect(button(page, 'Add row')).toBeHidden();
  await cell(page, 'EL').fill('2.25');
  await expect(cell(page, 'EL')).toHaveValue('2.25');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await expect(page.locator('#drafts')).toContainText('Subject Load');
  await reloadWorkingPlan(page);
  await open(page);
  await button(page, 'Restore').click();
  await cell(page, 'EL').fill('2.5');
  await cell(page, 'FT').fill('0');
  await cell(page, 'LSP').fill('N/A');
  await cell(page, 'PD').fill('.5');
  await save(page);
  await open(page, 'Subjects');
  await page.getByLabel('Short name for row 2', { exact: true }).fill('English');
  await button(page, 'Add row').click();
  await page.getByLabel('Short name for row 31', { exact: true }).fill('XYZ');
  await save(page);
  await reloadWorkingPlan(page);
  await open(page);
  await expect(page.locator('thead th')).toHaveCount(32);
  await expect(cell(page, 'English')).toHaveValue('2.5');
  await expect(cell(page, 'FT')).toHaveValue('0');
  await expect(cell(page, 'PD')).toHaveValue('0.5');
  await expect(cell(page, 'LSP')).toHaveValue('n/a');
  await expect(page.locator('td[data-color=Grey]')).toHaveCount(1);
  await expect(cell(page, 'XYZ')).toHaveValue('');
  await button(page, 'Export Excel').click();
  const event = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await event).path());
  const tab = book.worksheets[0];
  expect(tab.getRow(2).values.slice(1, 6)).toEqual(['P1', 0, 2.5, 'n/a', '']);
  tab.getCell('C2').value = 4.5;
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Loads.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await button(page, 'Apply to draft').click();
  await expect(cell(page, 'English')).toHaveValue('4.5');
  await save(page);
});
test('lock is per cell, remote rename keeps the local draft', async ({ browser, page, baseURL }) => {
  const name = await start(page);
  const second = await browser.newContext({ baseURL });
  try {
    await second.addCookies([{ url: baseURL, name: 'gsis_local_role', value: 'kp' }]);
    const kp = await second.newPage();
    await kp.goto('/deploy');
    await button(kp.locator('tbody tr').filter({ hasText: name }), 'Load').click();
    await open(kp);
    await cell(page, 'EL').fill('6.5');
    await expect(cell(kp, 'EL')).toBeDisabled();
    await expect(cell(kp, 'EL')).toHaveValue('');
    await cell(page, 'EL').blur();
    await expect(cell(kp, 'EL')).toBeEditable();
    await cell(kp, 'Math').fill('7');
    await save(kp);
    await expect(cell(page, 'Math')).toHaveValue('7');
    await open(kp, 'Subjects');
    await kp.getByLabel('Short name for row 2', { exact: true }).fill('English');
    await save(kp);
    await expect(cell(page, 'English')).toHaveValue('6.5');
    await save(page);
    await open(kp);
    await expect(cell(kp, 'English')).toHaveValue('6.5');
  } finally {
    await second.close();
  }
});

test('subject types share one lock and one choice per subject', async ({ browser, page, baseURL }) => {
  const name = await start(page);
  await open(page, 'Subject Type');
  await expect(page.locator('thead th')).toHaveCount(6);
  await expect(page.locator('tbody tr')).toHaveCount(30);
  await expect(page.locator('tbody textarea')).toHaveCount(0);
  await expect(page.locator('tbody tr').nth(1)).toContainText('English Language');
  const radio = (p, label) => p.getByRole('radio', { name: label + ' for EL', exact: true });
  const second = await browser.newContext({ baseURL });
  try {
    await second.addCookies([{ url: baseURL, name: 'gsis_local_role', value: 'kp' }]);
    const kp = await second.newPage();
    await kp.goto('/deploy');
    await button(kp.locator('tbody tr').filter({ hasText: name }), 'Load').click();
    await open(kp, 'Subject Type');
    await radio(kp, 'TG only').check();
    await expect(radio(page, 'Both')).toBeDisabled();
    await expect(radio(page, 'TG only')).not.toBeChecked();
    await radio(kp, 'TG only').blur();
    await expect(radio(page, 'Both')).toBeEnabled();
    await save(kp);
    await expect(radio(page, 'TG only')).toBeChecked();
    await radio(page, 'Both').check();
    await expect(radio(page, 'TG only')).not.toBeChecked();
    await save(page);
    await open(page, 'Subjects');
    await page.getByLabel('Short name for row 2', { exact: true }).fill('English');
    await save(page);
    await expect(kp.getByRole('radio', { name: 'Both for English', exact: true })).toBeChecked();
    await open(page, 'Subject Type');
    await expect(page.getByRole('radio', { name: 'Both for English', exact: true })).toBeChecked();
  } finally {
    await second.close();
  }
});

test('subject type workbook uses saved order and stages one choice', async ({ page }) => {
  await start(page);
  await open(page, 'Subject Type');
  await button(page, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await download).path());
  const tab = book.worksheets[0];
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Order',
    'Long name',
    'Short name',
    'Class only',
    'TG only',
    'Both',
  ]);
  expect(tab.getCell('C3').value).toBe('EL');
  tab.getCell('D3').value = '';
  tab.getCell('E3').value = 'Yes';
  tab.getCell('F3').value = '';
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Types.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await button(page, 'Apply to draft').click();
  await expect(page.getByRole('radio', { name: 'TG only for EL', exact: true })).toBeChecked();
  await save(page);
});

test('Fortnight Split retains both planning patterns and derives totals from the selected Plan', async ({
  page,
}) => {
  await start(page);
  await cell(page, 'EL').fill('15');
  await cell(page, 'LSP').fill('1.5');
  await save(page);
  await open(page, 'Fortnight Split');
  await expect(page.locator('tbody tr')).toHaveCount(180);
  const labels = page.locator('td[data-field=label]');
  await expect(labels.nth(0)).toHaveText('P1 FT');
  await expect(labels.nth(30)).toHaveText('P2 FT');
  await expect(labels.last()).toHaveText('P6 PD');
  const row = page.locator('tbody tr').nth(1);
  const input = (key) => page.getByLabel(key + ' for P1 EL', { exact: true });
  const toggle = input('Fortnight');
  await expect(input('Fortnight Double')).toBeDisabled();
  await expect(row.locator('[data-field=wTotal]')).toHaveText('15');
  await input('Weekly Triple').fill('2');
  await expect(row.locator('.split-warning')).toHaveCount(1);
  await input('Weekly Double').fill('2');
  await input('Weekly Single').fill('5');
  await expect(row.locator('.split-warning')).toHaveCount(0);
  await toggle.check();
  await expect(row.locator('[data-field=fTotal]')).toHaveText('30');
  await input('Fortnight Double').fill('1.5');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await input('Fortnight Double').fill('4');
  await input('Fortnight Triple').fill('4');
  await input('Fortnight Single').fill('10');
  await input('Comments / Remarks').fill('LSP\n5 singles');
  await toggle.uncheck();
  await expect(input('Fortnight Double')).toBeDisabled();
  await save(page);
  await reloadWorkingPlan(page);
  await open(page, 'Fortnight Split');
  await expect(input('Comments / Remarks')).toHaveValue('LSP\n5 singles');
  await expect(input('Fortnight Double')).toHaveValue('4');
  await toggle.check();
  await expect(row.locator('[data-field=fTotal]')).toHaveText('30');
  await page.getByLabel('Fortnight for P1 LSP', { exact: true }).check();
  await expect(page.locator('tbody tr').nth(2).locator('[data-field=fTotal]')).toHaveText('3');
});

test('Fortnight Split lock and draft follow the subject during rename', async ({
  browser,
  page,
  baseURL,
}) => {
  const name = await start(page);
  await open(page, 'Fortnight Split');
  const second = await browser.newContext({ baseURL });
  try {
    await second.addCookies([{ url: baseURL, name: 'gsis_local_role', value: 'kp' }]);
    const kp = await second.newPage();
    await kp.goto('/deploy');
    await button(kp.locator('tbody tr').filter({ hasText: name }), 'Load').click();
    await open(kp, 'Fortnight Split');
    const single = (p, subject) => p.getByLabel('Weekly Single for P1 ' + subject, { exact: true });
    await single(page, 'EL').fill('5');
    await expect(single(kp, 'EL')).toBeDisabled();
    await single(page, 'EL').blur();
    await expect(single(kp, 'EL')).toBeEnabled();
    await expect(single(kp, 'EL')).toHaveValue('');
    await open(kp, 'Subjects');
    await kp.getByLabel('Short name for row 2', { exact: true }).fill('English');
    await save(kp);
    await expect(single(page, 'English')).toHaveValue('5');
    await save(page);
    await open(kp, 'Fortnight Split');
    await expect(single(kp, 'English')).toHaveValue('5');
  } finally {
    await second.close();
  }
});
