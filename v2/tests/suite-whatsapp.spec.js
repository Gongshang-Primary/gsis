import { test, expect } from '@playwright/test';

test('Roster shows templates and dispatch history without an active credential', async ({
  page,
  baseURL,
}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const errors = [],
    calls = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/whatsapp', (route) => {
    const op = route.request().postDataJSON().operation;
    calls.push(op);
    return op === 'state' ? route.continue() : route.abort();
  });
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto('/v2/roster/');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('WhatsApp testing').click();
  await expect(page.locator('.wa-preview')).toBeVisible();
  await expect(page.locator('.wa-editor')).toHaveCSS('display', 'grid');
  await expect(page.locator('.wa-preview')).not.toHaveText('');
  await expect(button('Review test')).toBeDisabled();
  await expect(page.getByText(/WHATSAPP_ACCESS_TOKEN/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Check number in Contacts' })).toHaveAttribute(
    'href',
    '/contacts/',
  );
  await button('WhatsApp dispatch').click();
  await expect(page.getByRole('heading', { name: /Dispatch history/ })).toBeVisible();
  await expect(button('Enable dispatch')).toBeDisabled();
  expect(calls).toEqual(['state', 'state']);
  expect(errors).toEqual([]);
});
