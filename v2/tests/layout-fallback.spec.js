import { test, expect } from '@playwright/test';

for (const width of [320, 1280]) {
  test('Keyboard users can reach the map and walking directions without WebGL at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type.includes('webgl') ? null : original.call(this, type, ...args);
      };
    });
    await page.route('**/layout/api/state', (route) =>
      route.fulfill({
        json: { user: { email: '', role: 'user' }, data: {} },
      }),
    );
    await page.goto('/v2/layout/');
    await page.getByRole('button', { name: 'Open 2D layout' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Campus map' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '3D', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    const routes = page.getByRole('button', { name: 'Walking routes' });
    await expect(routes).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Walking routes' });
    const from = dialog.getByRole('combobox', { name: 'From' });
    const to = dialog.getByRole('combobox', { name: 'To' });
    await expect(from).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(to).toBeFocused();
    await to.selectOption('D2-07');
    await expect(dialog.getByRole('status')).toContainText('Start on L1 → End on L2');
    await expect(dialog.locator('li').first()).toBeVisible();
    await from.selectOption('J1-ISH1');
    await to.selectOption('J-stair-top');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await expect(dialog.getByRole('status')).toContainText('No mapped route avoids stairs.');
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(routes).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('.layout-viewport svg').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export Excel' })).toBeEnabled();
    await expect(page.locator('.campus-viewer')).toHaveCount(0);
  });
}
