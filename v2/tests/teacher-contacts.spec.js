import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('Teachers refresh stages selected changes with undo, no save and no publication', async ({ page }) => {
  await page.route('https://deploy.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://deploy.test/');
  await page.evaluate(async () => {
    const { teachers } = await import('./classes.js');
    const { emptyTeacher } = await import('./teacher-policy.js');
    window.calls = [];
    const plan = {
      id: 'plan', revision: 1, groups: [], appointments: [], offloads: [], loads: [],
      classes: [], safety: [], subjects: [], specifics: {}, ip: { rows: [], assignments: [] },
      teachers: ['Alpha', 'Beta'].map((name) => ({ ...emptyTeacher, id: name, basicName: name, ttbName: name })),
    };
    window.ctx = {
      plan, user: { email: 'admin@example.test', role: 'admin' },
      online: true, locks: [], lock: () => true, unlock() {}, refreshPending() {}, status() {},
      alert: (msg) => { throw Error(msg); },
      mutate: (op) => window.calls.push(op),
      request: async (op, body) => {
        window.calls.push([op, body]);
        return { rows: [
          { id: 'Alpha', status: 'Inactive', basicName: 'New name' },
          { id: 'Beta', status: 'Active', basicName: 'Another name' },
        ] };
      },
    };
    window.sheetView = teachers(document.querySelector('main'), window.ctx);
  });
  const field = (id, key) => page.locator('td[data-row="' + id + '"][data-field="' + key + '"] :is(textarea,select)').first();
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await field('Alpha', 'basicName').fill('Draft name');
  await field('Alpha', 'notes').fill('Keep this');
  await click('Refresh from Contacts');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await expect(dialog).not.toContainText('New name');
  await click('Clear selection');
  await dialog.getByRole('checkbox', { name: /Beta · Basic Name/ }).check();
  await click('Apply to draft');
  await expect(field('Beta', 'basicName')).toHaveValue('Another name');
  await expect(field('Beta', 'status')).toHaveValue('Deploy');
  await click('Undo');
  await expect(field('Beta', 'basicName')).toHaveValue('Beta');
  await expect(field('Alpha', 'basicName')).toHaveValue('Draft name');
  await expect(field('Alpha', 'notes')).toHaveValue('Keep this');
  expect(await page.evaluate(() => window.calls)).toEqual([
    ['refresh-contacts', { planId: 'plan', expectedActor: 'admin@example.test' }],
  ]);
  await click('Refresh from Contacts');
  await page.evaluate(() => window.ctx.plan.revision++);
  await click('Apply to draft');
  await expect(dialog.getByRole('alert')).toContainText('plan or access changed');
  await click('Cancel');
  await expect(field('Alpha', 'status')).toHaveValue('Deploy');
  await page.evaluate(() => {
    window.ctx.user.role = 'power';
    window.sheetView.update();
  });
  await expect(page.getByRole('button', { name: 'Refresh from Contacts' })).toHaveCount(0);
});
