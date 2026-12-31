import { reloadWorkingPlan } from './reload-working-plan.js';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const cell = (page, label, row) => page.getByLabel(label + ' for row ' + row, { exact: true });
const name = (page, row) => cell(page, 'Name', row);

async function openClasses(page, { recovery = false } = {}) {
  await button(page, 'Menu').click();
  for (const item of ['Settings', 'Program']) {
    const header = page.locator('nav').getByText(item, { exact: true });
    await header.click();
  }
  await button(page, 'Classes').click();
  if (recovery) await expect(button(page, 'Add row')).toBeDisabled();
  else await expect(button(page, 'Add row')).toBeEnabled();
}

async function create(page) {
  const plan = 'Classes ' + randomUUID();
  await page.goto('/deploy');
  await button(page, 'New plan').click();
  await page.getByLabel('Plan name').fill(plan);
  await button(page, 'Create').click();
  await expect(page.locator('#plan')).toHaveText(plan);
  await openClasses(page);
  await expect(page.locator('tbody tr')).toHaveCount(0);
  return plan;
}

async function save(page) {
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await expect(page.locator('#notice')).toBeHidden();
}

async function sample(page) {
  const plan = await create(page);
  await button(page, 'Add row').click();
  await name(page, 1).fill('Zephyr');
  await cell(page, 'P1 formed', 1).check();
  await cell(page, 'P1 ability', 1).selectOption('HA');
  await button(page, 'Add row').click();
  await name(page, 2).fill('Aster');
  await cell(page, 'P6 formed', 2).check();
  await save(page);
  return plan;
}

test('fixed Order, blank rows, private recovery and level totals across filters', async ({ page }) => {
  await sample(page);
  await button(page, 'Add row').click();
  await save(page);
  await expect(page.locator('tbody td[data-field="order"]')).toHaveText(['1', '2', '3']);
  await expect(page.locator('td[data-field="order"] :is(input,textarea,select)')).toHaveCount(0);
  await button(page, 'Filter Name').click();
  await page.getByLabel('Zephyr', { exact: true }).uncheck();
  await button(page, 'OK').click();
  await expect(name(page, 1)).toBeHidden();
  await expect(page.locator('.class-counts b')).toHaveText(['1', '0', '0', '0', '0', '1']);
  await name(page, 2).fill(' zePHYR ');
  await expect(page.locator('header #dirty')).toHaveText('Pending (1)');
  await expect(page.locator('#drafts')).toContainText('· Classes');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await button(page, '2 errors').click();
  await button(page, 'Row 1 · Duplicate name').click();
  await expect(name(page, 1)).toBeVisible();
  await expect(page.locator('td[aria-invalid="true"]')).toHaveCount(2);
  await name(page, 1).fill('Aster');
  await button(page, 'Restore view').click();
  await save(page);
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(name(page, 1)).toHaveValue('Aster');
  await expect(name(page, 2)).toBeVisible();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('HA');
  await cell(page, 'P1 formed', 1).uncheck();
  await expect(cell(page, 'P1 ability', 1)).toBeDisabled();
  await cell(page, 'Short name', 1).fill('K');
  await cell(page, 'Short name', 3).fill(' k ');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await reloadWorkingPlan(page);
  await openClasses(page, { recovery: true });
  await button(page, 'Restore').click();
  await expect(button(page, '2 errors')).toBeVisible();
  await cell(page, 'Short name', 3).fill('');
  await save(page);
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(cell(page, 'Short name', 1)).toHaveValue('K');
  await expect(cell(page, 'P1 formed', 1)).not.toBeChecked();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('');
});

test('separate planners lock only the active cell and merge private edits', async ({
  page,
  browser,
  baseURL,
}) => {
  const plan = await sample(page);
  const second = await browser.newContext({ baseURL });
  try {
    await second.addCookies([{ url: baseURL, name: 'gsis_local_role', value: 'kp' }]);
    const kp = await second.newPage();
    await kp.goto('/deploy');
    await expect(kp.locator('#account')).toContainText('Kp');
    const row = kp.locator('tbody tr').filter({ hasText: plan });
    await button(row, 'Load').click();
    await openClasses(kp);
    await name(page, 1).fill('Juniper');
    await expect(name(kp, 1)).toBeDisabled();
    await expect(kp.locator('td[data-editor="Admin"]')).toHaveCount(1);
    await expect(name(kp, 1)).toHaveValue('Zephyr');
    await expect(name(kp, 2)).toBeEnabled();
    await name(page, 1).blur();
    await expect(name(kp, 1)).toBeEnabled();
    await expect(name(kp, 1)).toHaveValue('Zephyr');
    await name(kp, 2).fill('Magnolia');
    await expect(name(page, 2)).toBeDisabled();
    await save(kp);
    await expect(name(page, 2)).toHaveValue('Magnolia');
    await expect(name(page, 1)).toHaveValue('Juniper');
    await save(page);
    await expect(name(kp, 1)).toHaveValue('Juniper');
    await expect(name(kp, 2)).toHaveValue('Magnolia');
  } finally {
    await second.close();
  }
});

async function exportBook(page, mode) {
  await button(page, 'Export Excel').click();
  const pending = page.waitForEvent('download');
  await button(page, mode).click();
  const download = await pending;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await download.path());
  return workbook;
}

async function upload(page, workbook) {
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Classes.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  });
}

test('Classes Excel respects personal views and validates before staging imports', async ({ page }) => {
  await sample(page);
  await button(page, 'Filter Short name').click();
  await button(page, 'Hide column').click();
  await button(page, 'Filter Name').click();
  await button(page, 'Sort A to Z').click();
  const visible = (await exportBook(page, 'Export Visible')).worksheets[0];
  expect(visible.getRow(1).values.slice(1)).toEqual(['Order', 'Name', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6']);
  expect(visible.getCell('B2').value).toBe('Aster');
  const workbook = await exportBook(page, 'Export All');
  const sheet = workbook.worksheets[0];
  expect(sheet.getRow(1).values.slice(1)).toEqual([
    'Order',
    'Name',
    'Short name',
    'P1',
    'P2',
    'P3',
    'P4',
    'P5',
    'P6',
    '_PlanRowId',
  ]);
  expect(sheet.getColumn(10).hidden).toBe(true);
  expect(sheet.getCell('B2').value).toBe('Zephyr');
  expect(sheet.getCell('D2').value).toBe('HA');
  expect(sheet.getCell('I3').value).toBe('Yes');
  sheet.getCell('D2').value = 'unknown';
  await upload(page, workbook);
  await expect(page.getByRole('alert').filter({ hasText: 'P1 must be blank' })).toBeVisible();
  await button(page, 'Close').click();
  sheet.getCell('D2').value = 'MA';
  await upload(page, workbook);
  await button(page, 'Cancel').click();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('HA');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await upload(page, workbook);
  await button(page, 'Apply to draft').click();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('MA');
  await button(page, 'Undo').click();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('HA');
  await button(page, 'Redo').click();
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('MA');
  await save(page);
  await expect(button(page, 'Undo')).toBeDisabled();
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('MA');
});

test('disconnect pauses editing without losing drafts and Discard restores the saved value', async ({
  page,
  context,
}) => {
  await sample(page);
  await name(page, 1).fill('Private draft');
  await context.setOffline(true);
  await expect(name(page, 1)).toBeDisabled();
  await expect(button(page, 'Save changes')).toBeDisabled();
  await expect(name(page, 1)).toHaveValue('Private draft');
  await context.setOffline(false);
  await expect(name(page, 1)).toBeEnabled();
  await expect(name(page, 1)).toHaveValue('Private draft');
  await reloadWorkingPlan(page);
  await openClasses(page, { recovery: true });
  await button(page, 'Discard').click();
  await expect(name(page, 1)).toHaveValue('Zephyr');
  await expect(button(page, 'Save changes')).toBeDisabled();
});

test('empty Classes exports a header template and accepts an externally edited copy', async ({ page }) => {
  await create(page);
  const book = await exportBook(page, 'Export Blank');
  const tab = book.worksheets[0];
  expect(tab.rowCount).toBe(1);
  expect(tab.getRow(1).values.slice(1)).toEqual([
    'Order',
    'Name',
    'Short name',
    'P1',
    'P2',
    'P3',
    'P4',
    'P5',
    'P6',
  ]);
  tab.addRow([1, 'Rose', 'R', 'Yes']);
  await upload(page, book);
  await button(page, 'Apply to draft').click();
  await expect(name(page, 1)).toHaveValue('Rose');
  await save(page);
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(name(page, 1)).toHaveValue('Rose');
});

test('Classes Excel keeps row identity, reads cached formulas and repairs invalid values in preview', async ({
  page,
}) => {
  await sample(page);
  const book = await exportBook(page, 'Export All');
  const sheet = book.worksheets[0];
  sheet.getCell('A2').value = 2;
  sheet.getCell('B2').value = { formula: 'UPPER("azalea")', result: 'AZALEA' };
  sheet.getCell('D2').value = 'unknown';
  await upload(page, book);
  await expect(page.getByRole('alert').filter({ hasText: 'P1 must be blank' })).toBeVisible();
  await page.getByLabel('P1 in import row 1', { exact: true }).fill('LA');
  await button(page, 'Check changes').click();
  await button(page, 'Apply to draft').click();
  await expect(name(page, 1)).toHaveValue('AZALEA');
  await expect(cell(page, 'P1 ability', 1)).toHaveValue('LA');
});

test('Classes Excel removes omitted rows only with explicit replacement and supports undo', async ({
  page,
}) => {
  await sample(page);
  const book = await exportBook(page, 'Export All');
  const sheet = book.worksheets[0];
  sheet.spliceRows(3, 1);
  await button(page, 'Import Excel').click();
  await page.getByLabel('Replace all rows, including removal of omitted rows').check();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Classes.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  page.once('dialog', (d) => d.accept());
  await button(page, 'Apply to draft').click();
  await expect(page.locator('tbody td[data-field="order"]')).toHaveCount(1);
  await button(page, 'Undo').click();
  await expect(name(page, 2)).toHaveValue('Aster');
  await button(page, 'Redo').click();
  await save(page);
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(page.locator('tbody td[data-field="order"]')).toHaveCount(1);
});

test('a spreadsheet block cannot silently become a single class name', async ({ page, context }) => {
  await create(page);
  await button(page, 'Add row').click();
  await name(page, 1).fill('Original');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const paste = async (text) => {
    await page.evaluate((s) => navigator.clipboard.writeText(s), text);
    await name(page, 1).selectText();
    await name(page, 1).press('Control+v');
  };
  await paste('Oak\tO\nPine\tP');
  await expect(name(page, 1)).toHaveValue('Original');
  await expect(page.locator('#history')).toContainText('Export Blank');
  await paste('Pine\r\n');
  await expect(name(page, 1)).toHaveValue('Pine');
  await paste('Oak');
  await expect(name(page, 1)).toHaveValue('Oak');
  await save(page);
  await reloadWorkingPlan(page);
  await openClasses(page);
  await expect(name(page, 1)).toHaveValue('Oak');
});

test('GSiS breadcrumb checks a private Deploy draft before leaving', async ({ page, baseURL }) => {
  await create(page);
  await button(page, 'Add row').click();
  await name(page, 1).fill('Unsaved class');
  await page.setViewportSize({ width: 360, height: 740 });
  const home = page.locator('#path').getByRole('link', { name: 'GSiS', exact: true });
  await expect(home).toHaveAttribute('href', '/');
  let message;
  page.once('dialog', async dialog => {
    message = dialog.message();
    await dialog.dismiss();
  });
  await home.click();
  expect(message).toMatch(/private draft/);
  await expect(name(page, 1)).toHaveValue('Unsaved class');
  page.once('dialog', dialog => dialog.accept());
  await home.press('Enter');
  await expect(page).toHaveURL(new URL('/', baseURL).href);
});
