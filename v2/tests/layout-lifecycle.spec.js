import { test, expect } from '@playwright/test';

const mode = (page, name) => page.getByRole('button', { name, exact: true });

async function example(page, failFirst = false) {
  // A same origin viewer gives deterministic lifecycle evidence, independent of GPU speed.
  await page.route('**/layout/api/state', (route) =>
    route.fulfill({ json: { user: { email: 'staff@gsps.edu.sg', role: 'user' }, data: {} } }),
  );
  await page.addInitScript(() => {
    if (window === top) window.viewerEvents = [];
  });
  await page.route('**/layout/landmark', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>
        const events = parent.viewerEvents;
        if (${failFirst} && !events.length) {
          const error = document.createElement('p');
          error.id = 'error';
          document.documentElement.append(error);
        }
        events.push('mount');
        window.GSIS = { renderer: {
          dispose() { events.push('dispose'); },
          forceContextLoss() { events.push('release'); }
        }};
      </script>`,
    }),
  );
  await page.goto('/v2/layout/');
  return () => page.evaluate(() => window.viewerEvents);
}

test('Layout keeps the active view and releases each outgoing 3D context once', async ({ page }) => {
  const events = await example(page);
  const frame = page.locator('.campus-viewer');
  await expect.poll(events).toEqual(['mount']);
  await frame.evaluate((el) => {
    el.dataset.original = 'yes';
  });
  await mode(page, '3D').click();
  await expect(frame).toHaveAttribute('data-original', 'yes');
  await mode(page, 'Campus map').click();
  await expect(frame).toHaveCount(0);
  await expect.poll(events).toEqual(['mount', 'dispose', 'release']);
  const map = page.locator('.layout-viewport svg').first();
  await expect(map).toBeVisible();
  await map.evaluate((el) => {
    el.dataset.original = 'yes';
  });
  await mode(page, 'Campus map').click();
  await expect(map).toHaveAttribute('data-original', 'yes');
  await mode(page, '3D').click();
  await expect.poll(events).toEqual(['mount', 'dispose', 'release', 'mount']);
  await mode(page, 'Campus map').click();
  await expect.poll(events).toEqual(['mount', 'dispose', 'release', 'mount', 'dispose', 'release']);
});

test('A failed viewer can release its resources and retry from the 3D button', async ({ page }) => {
  const events = await example(page, true);
  await expect(mode(page, 'Open 2D layout')).toBeVisible();
  await expect.poll(events).toEqual(['mount', 'dispose', 'release']);
  await mode(page, '3D').click();
  await expect(page.locator('.campus-viewer')).toBeVisible();
  await expect.poll(events).toEqual(['mount', 'dispose', 'release', 'mount']);
});
