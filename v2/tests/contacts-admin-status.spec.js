import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function open(page, editable = true) {
  await page.route('https://contacts.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({ contentType: 'text/html', body: '<main></main><p id="notice"></p>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://contacts.test/');
  await page.evaluate(async (editable) => {
    const { renderProfiles } = await import('./contacts-admin.js');
    const root = document.querySelector('main');
    const rows = [
      { name: 'Teacher', status: 'Deploy', publishedStatus: 'Deploy' },
      { name: 'Staff', status: 'Inactive', publishedStatus: 'Active' },
      { name: 'Former', status: 'Inactive', publishedStatus: 'Inactive' },
      { name: 'Independent', status: 'Active', directoryOnly: true },
      { name: 'Legacy', status: 'Deploy' },
    ].map((row) => ({ id: row.name, values: [''], ...row }));
    let showInactive = false, handle;
    window.saves = [];
    function refresh() {
      handle?.destroy();
      root.replaceChildren();
      handle = renderProfiles(root, {}, {
        showInactive,
        onVisibilityChange: (visible) => { showInactive = visible; },
        refresh,
        status: (message) => { document.querySelector('#notice').textContent = message; },
        api: async (action, body) => {
          if (action === 'data')
            return { editable, rows: structuredClone(rows), fields: ['Mobile'], directoryFields: ['Group'] };
          if (action !== 'save-data') throw Error(action);
          window.saves.push(body.changes);
          for (const change of body.changes) rows.find((row) => row.id === change.id).status = change.value;
          return { saved: true };
        },
      });
    }
    refresh();
  }, editable);
}

test('admin can override and restore published Contacts status without changing the published choices', async ({ page }) => {
  await open(page);
  const status = (name) => page.getByLabel(name + ' · Status', { exact: true });
  const save = page.getByRole('button', { name: 'Save changes' });
  const show = page.getByLabel('Show inactive staff');
  await expect(status('Teacher').locator('option')).toHaveText(['Deploy', 'Inactive (override)']);
  await expect(status('Independent').locator('option')).toHaveText(['Active', 'Inactive']);
  await expect(status('Legacy')).toHaveCount(0);
  await expect(status('Staff')).not.toBeVisible();
  await status('Teacher').selectOption('Inactive');
  await status('Teacher').selectOption('Deploy');
  await expect(save).toBeDisabled();
  await show.check();
  await expect(status('Staff').locator('option')).toHaveText(['Active', 'Inactive (override)']);
  await expect(status('Former').locator('option')).toHaveText(['Active (override)', 'Inactive']);
  await status('Teacher').selectOption('Inactive');
  await status('Staff').selectOption('Active');
  await status('Former').selectOption('Active');
  await status('Independent').selectOption('Inactive');
  await show.click();
  await expect(show).toBeChecked();
  await expect(page.locator('#notice')).toContainText('Save inactive staff changes');
  await page.getByLabel('Show directory details').check();
  await expect(status('Teacher')).toHaveValue('Inactive');
  await save.click();
  await expect(save).toBeDisabled();
  expect(await page.evaluate(() => window.saves)).toEqual([[
    { id: 'Teacher', field: 'Status', value: 'Inactive', expected: 'Deploy' },
    { id: 'Staff', field: 'Status', value: 'Active', expected: 'Inactive' },
    { id: 'Former', field: 'Status', value: 'Active', expected: 'Inactive' },
    { id: 'Independent', field: 'Status', value: 'Inactive', expected: 'Active' },
  ]]);
  await status('Teacher').selectOption('Deploy');
  await status('Former').selectOption('Inactive');
  await save.click();
  await expect(save).toBeDisabled();
  expect(await page.evaluate(() => window.saves[1])).toEqual([
    { id: 'Teacher', field: 'Status', value: 'Deploy', expected: 'Inactive' },
    { id: 'Former', field: 'Status', value: 'Inactive', expected: 'Active' },
  ]);
  await show.uncheck();
  await expect(status('Teacher')).toBeVisible();
  await expect(status('Former')).not.toBeVisible();
});

test('read only profiles offer no status editor', async ({ page }) => {
  await open(page, false);
  await expect(page.locator('tbody')).toContainText('Teacher');
  await expect(page.getByLabel(/ · Status$/)).toHaveCount(0);
  await expect(page.getByLabel('Show inactive staff')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
});
