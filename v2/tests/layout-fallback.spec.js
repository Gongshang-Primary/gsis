import { test, expect } from '@playwright/test';

test('Layout can open the campus map when WebGL is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.includes('webgl') ? null : original.call(this, type, ...args);
    };
  });
  await page.route('**/layout/api/state', (route) =>
    route.fulfill({ json: { user: { email: '', role: 'user' }, data: {} } }),
  );
  await page.goto('/v2/layout/');
  await page.getByRole('button', { name: 'Open 2D layout' }).click();
  await expect(page.locator('.layout-viewport svg').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Excel' })).toBeEnabled();
  await expect(page.locator('.campus-viewer')).toHaveCount(0);
});
