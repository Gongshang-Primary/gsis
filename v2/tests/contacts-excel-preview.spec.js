import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';

test('A reordered contact workbook maps and previews by unique name', async ({ page, baseURL }) => {
  test.setTimeout(90000);
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), 'Local Worker only');
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === baseURL ? r.continue() : r.abort()));
  const { user } = await (await page.request.get('/contacts/api/bootstrap', { maxRedirects: 0 })).json();
  expect(user.role).toBe('admin');
  const names = ['Aster', 'Birch'].map((n) => n + ' ' + crypto.randomUUID().slice(0, 8));
  const omitted = 'Cedar ' + crypto.randomUUID().slice(0, 8);
  const post = async (action, body) => {
    const res = await page.request.post('/contacts/api/' + action, {
      data: { ...body, expectedActor: user.email, requestId: crypto.randomUUID() },
      headers: { Origin: baseURL },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(200);
    return res.json();
  };
  for (const name of [...names, omitted]) await post('add-contact', { name, status: 'Inactive' });
  const choice = (name) => page.getByRole('button', { name, exact: true });
  const ext = (name) => page.getByLabel(name + ' · EXT', { exact: true });
  await page.goto('/contacts/');
  await choice('Menu').click();
  await choice('Edit Info').click();
  await page.getByLabel('Show inactive staff').check();
  await ext(names[0]).fill('111');
  await ext(names[1]).fill('222');
  await ext(omitted).fill('333');
  await choice('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await expect(ext(names[0])).toHaveValue('111');
  await choice('Export Excel').click();
  const waiting = page.waitForEvent('download');
  await choice('Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await waiting).path());
  const sheet = book.worksheets[0];
  const headers = sheet.getRow(1).values;
  expect(headers).not.toContain('Status');
  const position = headers.indexOf('EXT');
  expect(position).toBeGreaterThan(1);
  const source = sheet
    .getSheetValues()
    .slice(2)
    .filter((row) => names.includes(row[1]));
  expect(source).toHaveLength(2);
  const [first, second] = source;
  // Import only the new contacts, in reverse order. Omitted profiles must stay intact.
  if (sheet.rowCount > 3) sheet.spliceRows(4, sheet.rowCount - 3);
  expect(first[position]).not.toBe(second[position]);
  // Set the edited value equal to the previous first row. A positional preview would miss it.
  sheet.getRow(2).values = second;
  sheet.getRow(3).values = first;
  sheet.getRow(2).getCell(position).value = first[position];
  await choice('Import Excel').click();
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'updated.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await book.xlsx.writeBuffer(),
    });
  const preview = page.getByRole('dialog', { name: 'Preview contact profiles' });
  await expect(preview).toBeVisible();
  const markers = await preview
    .locator('tr')
    .evaluateAll((rows, j) => rows.slice(1).map((row) => row.cells[j - 1].style.background), position);
  await choice('Apply to draft').click();
  await expect(ext(second[1])).toHaveValue(first[position]);
  await expect(ext(first[1])).toHaveValue(first[position]);
  const read = async () =>
    (await (await page.request.get('/contacts/api/bootstrap', { maxRedirects: 0 })).json()).inactivePeople;
  expect((await read()).find((p) => p.name === second[1]).ext).toBe(second[position]);
  await choice('Save changes').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  const saved = await read();
  expect(saved.find((p) => p.name === second[1]).ext).toBe(first[position]);
  expect(saved.find((p) => p.name === omitted).ext).toBe('333');
  expect(markers[0]).not.toBe('');
  expect(markers[1]).toBe('');
});
