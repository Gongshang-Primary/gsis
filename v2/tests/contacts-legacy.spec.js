import ExcelJS from 'exceljs';
import worker from '../contacts-temp/worker.js';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test.beforeAll(async () => {
  await import('../contacts-temp/build.mjs');
});
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function openInfo(
  page,
  { role = 'Admin', editable = true, pending = false, fail = false, path = '/temp/' } = {},
) {
  const email = 'admin@gsps.edu.sg',
    saves = [];
  let name = 'Sam';
  await page.setViewportSize({ width: 390, height: 790 });
  await page.route('https://original.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) {
      const response = await worker.fetch(new Request(url), {
        ASSETS: {
          fetch: async (request) => {
            const file = new URL(request.url).pathname.slice(1);
            const contentType = file.endsWith('.css')
              ? 'text/css'
              : file.endsWith('.js')
                ? 'application/javascript'
                : 'text/html';
            const body = await readFile(
              fileURLToPath(
                new URL(
                  '../.wrangler/contacts-temp/' + file + (file === 'contacts' ? '.html' : ''),
                  import.meta.url,
                ),
              ),
            );
            return new Response(body, { headers: { 'Content-Type': contentType } });
          },
        },
      });
      return route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    const reply = (data) => route.fulfill({ json: { ok: true, data } });
    switch (url.pathname) {
      case '/api/session':
        return reply({ user: { email } });
      case '/api/bootstrap':
        return reply({ user: { email, roles: [role] }, people: [], access: [], groups: [] });
      case '/api/deployment':
        return reply({ available: true });
      case '/api/data':
        return reply({
          editable,
          viewState: { pending },
          fields: [
            'TTb Name',
            'Basic Name',
            'Statutory Name',
            'Mobile No',
            'Role',
            'EO Appt Level',
            'Active',
          ],
          lists: { Role: ['Teacher', 'VP'], Active: ['Y', 'N'] },
          rows: [
            {
              id: 'stable-secret',
              values: ['Alex', 'Alex', name, '88888888', 'Teacher', '', 'Y'],
              computed: [true, false, false, false, false, true, false],
            },
          ],
        });
      case '/api/save-data': {
        const payload = route.request().postDataJSON();
        saves.push(payload);
        if (fail === 'conflict')
          return route.fulfill({
            status: 409,
            json: { ok: false, error: 'Record changed. Reload and review.' },
          });
        if (fail && saves.length === 1)
          return route.fulfill({ status: 503, json: { ok: false, error: 'Gateway timeout' } });
        name = payload.changes.find((c) => c.field === 'Statutory Name')?.value || name;
        return reply({ saved: true, requestId: payload.requestId });
      }
      case '/api/save-receipt':
        return reply({ saved: false });
      default:
        return route.abort();
    }
  });
  await page.goto('https://original.test' + path);
  await click(page, 'Menu');
  await page.locator('nav').getByRole('button', { name: 'Edit Info' }).click();
  await expect(page.locator('tbody tr:visible').first()).toContainText('Alex');
  return saves;
}
test('admin edits the original record and confirms the same save after a timeout', async ({ page }) => {
  const saves = await openInfo(page, { fail: true });
  const field = page.getByLabel('Alex · Statutory Name', { exact: true });
  await field.fill('Sam Tan');
  await page.getByLabel('Alex · Mobile No', { exact: true }).fill('8999 9999');
  await page.getByLabel('Alex · Role', { exact: true }).selectOption('VP');
  await expect(page.locator('td:first-child input')).toHaveCount(0);
  await click(page, 'Save changes');
  await expect(field).not.toBeEditable();
  await click(page, 'Retry save');
  await expect(field).toBeEditable();
  await expect(field).toHaveValue('Sam Tan');
  expect(saves).toHaveLength(2);
  expect(saves[0]).toEqual(saves[1]);
  expect(saves[0].changes).toEqual([
    { id: 'stable-secret', field: 'Statutory Name', value: 'Sam Tan', expected: 'Sam' },
    { id: 'stable-secret', field: 'Mobile No', value: '89999999', expected: '88888888' },
    { id: 'stable-secret', field: 'Role', value: 'VP', expected: 'Teacher' },
  ]);
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('homepage uses original API, supports new rows and keeps the classic tools reachable', async ({
  page,
}) => {
  const saves = await openInfo(page, { path: '/' });
  await expect(page.locator('#version')).toHaveText('v0.9');
  await expect(page.getByRole('link', { name: 'Classic Contacts' })).toHaveAttribute('href', '/temp/classic');
  await click(page, 'Add row');
  await page.getByLabel('New contact 1 · Basic Name', { exact: true }).fill('Mary');
  await click(page, 'Save changes');
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0].changes).toEqual([]);
  expect(saves[0].additions[0].values).toMatchObject({ 'Basic Name': 'Mary', Active: 'Y' });
  expect(saves[0].additions[0].values).not.toHaveProperty('TTb Name');
});
for (const mode of [{ role: 'KP' }, { editable: false }, { pending: true }]) {
  test('no edits for ' + JSON.stringify(mode), async ({ page }) => {
    await openInfo(page, mode);
    await expect(page.locator('tbody input,tbody select')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
  });
}
test('invalid mobiles and conflicting saves preserve the admin draft', async ({ page }) => {
  const saves = await openInfo(page, { fail: 'conflict' });
  const mobile = page.getByLabel('Alex · Mobile No', { exact: true });
  await mobile.fill('88');
  await click(page, 'Save changes');
  await expect(page.locator('#history')).toContainText('eight digits');
  expect(saves).toHaveLength(0);
  await mobile.fill('88880001');
  await click(page, 'Save changes');
  await expect(page.locator('#history')).toContainText('Record changed');
  await expect(mobile).toHaveValue('88880001');
  await expect(mobile).toBeEditable();
  expect(saves).toHaveLength(1);
});
test('no write when a different account takes over the session', async ({ page }) => {
  const saves = await openInfo(page);
  await page.getByLabel('Alex · Basic Name', { exact: true }).fill('New Name');
  await page.route('https://original.test/api/session', (r) =>
    r.fulfill({ json: { ok: true, data: { user: { email: 'different@gsps.edu.sg' } } } }),
  );
  await click(page, 'Save changes');
  await expect(page.locator('#history')).toContainText('Account changed');
  expect(saves).toHaveLength(0);
});

test('admin imports an edited workbook to a draft without exposing IDs or changing computed fields', async ({
  page,
}) => {
  const saves = await openInfo(page);
  await click(page, 'Export Excel');
  const file = page.waitForEvent('download');
  await click(page, 'Export All');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await file).path());
  const sheet = book.worksheets[0];
  expect(sheet.getRow(2).values).not.toContain('stable-secret');
  sheet.getCell('C2').value = 'Updated Name';
  sheet.getCell('F2').value = 'HOD';
  await click(page, 'Import Excel');
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'changed.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await book.xlsx.writeBuffer(),
    });
  await click(page, 'Apply to draft');
  await expect(page.getByLabel('Alex · Statutory Name', { exact: true })).toHaveValue('Updated Name');
  expect(saves).toHaveLength(0);
  await click(page, 'Save changes');
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0].changes).toEqual([
    { id: 'stable-secret', field: 'Statutory Name', value: 'Updated Name', expected: 'Sam' },
  ]);
});
