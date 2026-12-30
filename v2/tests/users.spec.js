import { test, expect } from '@playwright/test';
import { alias } from '../public/ui.js';

test('capitalise each word in school aliases', () => {
  expect(alias('ngiam.song.wee@gsps.edu.sg')).toBe('Ngiam Song Wee');
  expect(alias('CLEO.TAN@gsps.edu.sg')).toBe('Cleo Tan');
});

test('admin manages users without a selected plan', async ({ page }) => {
  await page.goto('/deploy');
  await expect(page.locator('#account')).toContainText('Admin');
  await expect(page.getByText('Review Contacts')).toHaveCount(0);
  await page.locator('#menu').click();
  await page.locator('nav').getByText('Audit', { exact: true }).click();
  await page.locator('nav').getByText('Users', { exact: true }).click();
  await expect(page.locator('#page')).toContainText('Assigned Users have read only access to the latest published plan');
  const table = page.locator('table').first();
  await expect(table.getByRole('button', { name: 'Delete', exact: true }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'Add users' }).click();
  await expect(page.locator('dialog[open]')).toContainText('They cannot see drafts');
  await page.getByLabel('Email addresses').fill('SAMPLE.Person@gsps.edu.sg;another@gsps.edu.sg');
  await page.locator('dialog[open] select').selectOption('admin');
  await page.locator('dialog[open]').getByRole('button', { name: 'Add users' }).click();
  await expect(table.getByText('Sample Person', { exact: true })).toBeVisible();
  const row = table.locator('tr').filter({ hasText: 'Sample Person' });
  await row.getByText('Delete').click();
  await page.getByText('Confirm removal').click();
  await expect(row).toHaveCount(0);
  await expect(table.getByText('another@gsps.edu.sg')).toBeVisible();
});

test('assigned Deploy User reads the publication without editor tools or live locks', async ({ page }) => {
  const user = { email: 'reader@gsps.edu.sg', role: 'user' };
  const published = { id: 'published', name: 'Term 2', revision: 4 };
  const reports = [
    { title: 'Teachers', headers: ['TTb Name', 'Maths'], rows: [['Alex', '1A']] },
    { title: 'Safety Duties', headers: ['Duty', 'Mon'], rows: [['Gate', 'Kim']] },
  ];
  const plans = [{ ...published, reports }];
  const writes = [];
  const sockets = [];
  page.on('request', (r) => { if (r.method() === 'POST') writes.push(r.url()); });
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await page.route('**/deploy/api/state', (route) =>
    route.fulfill({ json: { user, published: plans.length ? published : null, plans } }),
  );
  await page.route('**/v2/api/session*', (route) => route.fulfill({ json: { enabled: true, ...user } }));
  await page.goto('/deploy/');
  await expect(page.locator('h1')).toHaveText('Published plan · Read only');
  await expect(page.locator('#plan')).toHaveText('Term 2');
  await expect(page.locator('#menu')).toBeHidden();
  await expect(page.locator('nav button, #page input, #page textarea')).toHaveCount(0);
  await expect(page.locator('tbody')).toContainText('Alex');
  await page.getByLabel('Published report').selectOption('Safety Duties');
  await expect(page.locator('tbody')).toContainText('Kim');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect(page.locator('#connection')).toHaveText('Read only');
  plans.length = 0;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No published plan is available.')).toBeVisible();
  await expect(page.locator('table')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(sockets).toEqual([]);
});
