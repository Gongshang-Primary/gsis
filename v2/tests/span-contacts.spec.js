import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';

test('reporting contacts remain separate and Excel only stages reviewed lines', async ({ page }) => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Lines').addRows([['Officer', 'Reporting officer'], ['Ari', 'Head']]);
  await page.route('**/deploy/span-test', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('/deploy/span-test');
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(page.url()).hostname);
  await page.evaluate(async () => {
    const { span } = await import('/deploy/span.js');
    const root = document.querySelector('main');
    const plan = { id: 'draft', revision: 2, groups: [], appointments: [], span: {},
      teachers: [{ id: 'one', ttbName: 'Ari', status: 'Deploy' }] };
    const ctx = {
      plan, user: { role: 'power', email: 'admin@example.test' }, online: true,
      request: async () => ({ rows: [{ id: 'contact:two', name: 'Head', role: 'Principal', leader: true }] }),
      mutate: async (action, data) => {
        root.dataset.saved = JSON.stringify({ action, ...data });
        ctx.plan = { ...plan, span: data.span, spanContacts: data.spanContacts };
      },
      alert() {}, refreshPending() {}, status() {},
    };
    const reader = span(root, ctx);
    if (root.textContent.includes('Reporting contacts') || root.textContent.includes('Import Excel'))
      throw Error('Only administrators may select contacts or import.');
    reader.destroy();
    root.replaceChildren();
    ctx.user.role = 'admin';
    span(root, ctx);
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Reporting contacts').click();
  await page.getByLabel('Head · SL · Principal').check();
  await button('Apply to draft').click();
  await expect(page.locator('.span-card[data-id="contact:two"]')).toContainText('Head');
  await button('Import Excel').click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'Reporting.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await expect(page.getByRole('dialog', { name: 'Preview reporting lines' })).toContainText('Ari');
  await expect(page.locator('.span-pool')).toContainText('Ari');
  await button('Apply to draft').click();
  await expect(page.locator('.span-card[data-id="contact:two"]')).toContainText('Ari');
  await expect(page.locator('main')).not.toHaveAttribute('data-saved');
  await button('Save changes').click();
  const saved = JSON.parse(await page.locator('main').getAttribute('data-saved'));
  expect(saved.action).toBe('span');
  expect(saved.span).toEqual({ one: 'contact:two' });
  expect(saved.spanContacts.map((c) => c.id)).toEqual(['contact:two']);
  expect(saved.teachers).toBeUndefined();
});
