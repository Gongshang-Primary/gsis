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
  const table = page.locator('table').first();
  await expect(table.getByRole('button', { name: 'Delete', exact: true }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'Add users' }).click();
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
