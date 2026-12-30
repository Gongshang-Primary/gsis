import { test, expect } from '@playwright/test';

test.use({
  viewport: { width: 1366, height: 768 },
  launchOptions: {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader'],
  },
});

test('Layout keeps routes and graphics visible beside the view switcher', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('gsis-visual-quality', 'lite');
  });
  await page.route('**/layout/api/state', (route) =>
    route.fulfill({ json: { user: { email: 'admin@gsps.edu.sg', role: 'admin' }, data: {} } }),
  );
  await page.goto('/v2/layout/');
  const bar = page.locator('#suite-actions');
  const viewer = page.frameLocator('.campus-viewer');
  const from = bar.getByRole('combobox', { name: 'From:', exact: true });
  const to = bar.getByRole('combobox', { name: 'To:', exact: true });
  const quality = bar.getByRole('combobox', { name: 'Graphics', exact: true });
  await expect(from).toBeVisible({ timeout: 30000 });
  await expect(to).toBeVisible();
  await expect(quality).toBeVisible();
  await expect(bar.getByText('Walking routes')).toBeVisible();
  const centers = await bar.locator('button, select').evaluateAll((controls) =>
    controls.map((control) => {
      const rect = control.getBoundingClientRect();
      return rect.y + rect.height / 2;
    }),
  );
  expect(centers.every((c) => Math.abs(c - centers[0]) < 2)).toBe(true);
  expect(await quality.evaluate((s) => innerWidth - s.getBoundingClientRect().right)).toBeLessThan(24);
  await quality.selectOption('balanced');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gsis-visual-quality'))).toBe('balanced');
  await to.selectOption('J4-ISH4');
  await bar.getByRole('button', { name: 'Show route' }).click();
  await expect(viewer.locator('#campusWalkOverlay')).toBeVisible();
  await from.selectOption('K2-01');
  await expect(viewer.locator('#campusWalkOverlay')).toBeHidden();

  await page.setViewportSize({ width: 375, height: 690 });
  for (const field of [from, to, quality]) await expect(field).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await bar.getByRole('button', { name: 'Campus map' }).click();
  await expect(page.locator('.layout-viewport svg').first()).toBeVisible();
  await expect(bar.locator('select')).toHaveCount(0);
  await bar.getByRole('button', { name: '3D', exact: true }).click();
  await expect(quality).toHaveValue('balanced', { timeout: 30000 });
  await expect(from).toHaveCount(1);
  await expect(to).toHaveCount(1);
  expect(errors).toEqual([]);
});
