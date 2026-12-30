import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test.use({
  viewport: { width: 1100, height: 600 },
  launchOptions: {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader'],
  },
});

test('the standalone campus viewer uses local assets and keeps unit search usable at phone width', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => requests.push(r.url()));
  await page.addInitScript(() => localStorage.setItem('gsis-visual-quality', 'lite'));
  const response = await page.goto('/deploy/landmark');
  expect(response.ok()).toBeTruthy();
  const csp = response.headers()['content-security-policy'];
  expect(csp).toContain("connect-src 'none'");
  expect(csp).toContain("frame-ancestors 'self'");
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('#resultCount')).toHaveText('187 units');
  await expect(page.locator('#roomList')).toBeVisible();
  const seed = JSON.parse(readFileSync(new URL('../server/venue-seed.json', import.meta.url), 'utf8'));
  const rooms = await page.evaluate(() => window.GSIS.rooms.map((r) => [r.id, r.block, String(r.level)]));
  expect(new Set(rooms.map(([id]) => id)).size).toBe(rooms.length);
  expect(rooms).toEqual(expect.arrayContaining(seed.map(([id, , , block, level]) => [id, block, level])));
  await page.locator('[data-floor="4"]').click();
  await expect(page.locator('#floorCaption')).toHaveText('Level 4');
  await expect(page.locator('#cutaway')).toBeChecked();
  await page.locator('#block').selectOption('E');
  await page.locator('#block').selectOption('all');
  await expect(page.locator('#floorCaption')).toHaveText('Level 4');
  const visible = await page.evaluate(() =>
    window.GSIS.scene.children
      .filter((group) => group.visible !== false && group.userData.level)
      .map(({ userData }) => ({
        block: userData.block,
        level: userData.level,
        linked: userData.visibleFromLevels,
      })),
  );
  expect(visible.some((g) => g.block === 'E' && g.level === 4)).toBeTruthy();
  expect(visible.every((g) => g.level === 4 || g.linked?.includes(4))).toBeTruthy();
  await page.getByRole('button', { name: 'Top view' }).click();
  await expect(page.locator('#plan')).toHaveClass('active');
  await page.locator('#campus').click();
  await expect(page.locator('#resultCount')).toHaveText('187 units');
  await page.setViewportSize({ width: 375, height: 530 });
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.locator('#menu').click();
  await page.getByLabel('Find a unit').fill('E4-12');
  await page.locator('#roomList button').filter({ hasText: 'E4-12' }).click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#detail h2')).toHaveText('E4-12');
  await expect(page.locator('#perspective')).toHaveClass('active');
  await page.locator('#closeDetail').click();
  await expect(page.locator('#detail')).toBeHidden();
  // Selecting every location covers open partitions, service areas and unmapped references.
  const notes = await page.evaluate(() =>
    Object.fromEntries(
      window.GSIS.rooms.map(({ id }) => {
        window.GSIS.selectRoom(id);
        return [
          document.querySelector('#detail h2').textContent,
          document.querySelector('.detail-note').textContent,
        ];
      }),
    ),
  );
  expect(Object.keys(notes)).toHaveLength(rooms.length);
  expect(notes['B3-02A']).toContain('B3-02B');
  expect(notes['K2-02A']).toContain('K2-02B');
  expect(notes['K6-01A']).toBe('Movable partition.');
  const origin = new URL(page.url()).origin;
  expect(
    requests.every(
      (url) => url === origin + '/deploy/landmark' || url.startsWith(origin + '/deploy/campus-'),
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});

test('a browser without WebGL receives guidance instead of inert campus controls', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.includes('webgl') ? null : original.call(this, type, ...args);
    };
  });
  await page.goto('/deploy/landmark');
  await expect(page.getByRole('alert')).toContainText('hardware acceleration');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#menu')).toBeHidden();
});
