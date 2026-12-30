import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

// Exercise the actual grid without a live plan, account or network connection.
async function setup(page, sheet) {
  await page.setViewportSize({ width: 800, height: 500 });
  const bundle = await build({
    entryPoints: ['public/classes.js'],
    bundle: true,
    globalName: 'Editor',
    write: false,
    format: 'iife',
    define: { 'import.meta.url': 'location.href' },
  });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://localhost/fixture');
  for (const file of ['base', 'table', 'classes'])
    await page.addStyleTag({ content: await readFile('public/' + file + '.css', 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate((sheet) => {
    const list = (size, callback) => Array.from({ length: size }, (_, i) => callback(i));
    const plan = {
      id: 'draft',
      groups: [],
      safety: [],
      classes: [],
      loads: [],
      types: [],
      offloads: [],
      appointments: list(50, (i) => ({ id: 'a' + i, short: 'Role ' + i, name: 'Role ' + i })),
      subjects: [{ id: 'art', short: 'Art', name: 'Art' }],
      specifics: { art: { specialist: true, offload: '20%' } },
      teachers: list(12, (i) => ({
        id: 't' + i,
        basicName: 'Officer ' + i,
        ttbName: 'Officer ' + i,
        status: 'Deploy',
      })),
    };
    const ctx = {
      plan,
      user: { role: 'admin', email: 'planner@example.test' },
      online: true,
      locks: [],
      unlock() {},
      lock: () => true,
      alert() {},
      status() {},
      refreshPending() {},
    };
    window.grid = Editor[sheet](document.querySelector('main'), ctx);
  }, sheet);
}

test('Appointment choices leave their trigger and adjacent controls clickable', async ({ page }) => {
  await setup(page, 'teachers');
  const trigger = page.getByLabel('Appointment for row 4', { exact: true });
  await trigger.click();
  const menu = page.locator('.teacher-choices:popover-open');
  await expect(menu).toBeVisible();
  const position = await trigger.boundingBox(),
    panel = await menu.boundingBox();
  expect(panel.y + panel.height <= position.y || panel.y >= position.y + position.height).toBeTruthy();
  await menu.getByText('Role 0', { exact: true }).click();
  await trigger.click();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveText('Role 0 ▾');
  await page.setViewportSize({ width: 640, height: 500 });
  for (const row of [1, 12]) {
    const appointment = page.getByLabel('Appointment for row ' + row, { exact: true });
    const employment = page.getByLabel('Employment for row ' + row, { exact: true });
    await appointment.click();
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(640);
    await employment.click({ timeout: 2000 });
    await expect(menu).toContainText('Employment');
    await menu.getByText('Done').click();
    await expect(appointment).toHaveText('Choose ▾');
  }
});

test('First status selection and keyboard changes survive a grid refresh', async ({ page }) => {
  await setup(page, 'teachers');
  await page.getByRole('button', { name: 'Add row', exact: true }).click();
  const status = page.getByLabel('Status for row 13', { exact: true });
  await status.selectOption('Inactive');
  await page.keyboard.press('Tab');
  await page.evaluate(() => window.grid.update());
  await expect(status).toHaveValue('Inactive');
  await status.press('Home');
  await expect(status).toHaveValue('Deploy');
  await status.press('End');
  await expect(status).toHaveValue('Inactive');
});

test('Switching a saved percentage to a period cap retains the entered value', async ({ page }) => {
  await setup(page, 'specifics');
  const method = page.getByLabel('Offload method for Art');
  await method.selectOption({ label: 'Max weekly TTB periods' });
  await page.keyboard.press('Tab');
  await page.evaluate(() => window.grid.update());
  await expect(method).toHaveValue(' periods');
  await expect(page.getByLabel('Offload value for Art')).toHaveValue('20');
  await method.press('Home');
  await expect(method).toHaveValue('%');
});
