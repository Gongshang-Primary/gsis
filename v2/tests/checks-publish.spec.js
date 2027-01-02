import { test, expect } from '@playwright/test';

test('Checks uses the saved revision and the same confirmation and blockers as Plans', async ({ page }) => {
  await page.route('**/deploy/', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('/deploy/');
  await page.evaluate(async () => {
    const { checks } = await import('/deploy/checks.js');
    const plan = {
      id: 'draft', name: 'Test plan', revision: 2, teachers: [], safety: [], classes: [],
      subjects: [], loads: [], groups: [], appointments: [], plts: [], offloads: [],
    };
    window.calls = [];
    window.ctx = {
      plan, user: { role: 'power', email: 'test@gsps.edu.sg' }, online: false,
      state: { published: null },
      mutate: (...args) => window.calls.push(args),
      status() {},
    };
    window.checksView = checks(document.querySelector('main'), window.ctx);
  });
  const publish = page.locator('main').getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await page.evaluate(() => {
    window.ctx.online = true;
    window.checksView.update();
  });
  await publish.click();
  const dialog = page.getByRole('dialog', { name: 'Publish · Test plan' });
  await expect(dialog).toContainText('Unsaved edits are excluded');
  await expect(dialog).toContainText('Warnings allow publication');
  await dialog.getByText('Cancel').click();
  expect(await page.evaluate(() => window.calls)).toEqual([]);
  await publish.click();
  const confirm = dialog.getByRole('button', { name: 'Publish', exact: true });
  await confirm.click();
  expect(await page.evaluate(() => window.calls)).toEqual([
    ['publish', { id: 'draft', revision: 2, operationId: expect.any(String) }],
  ]);
  await page.evaluate(() => {
    window.ctx.state.published = { id: 'draft', revision: 2 };
    window.checksView.update();
  });
  await expect(publish).toBeDisabled();
  await page.evaluate(() => {
    const safety = ['Gate', 'Hall'].map((id) => ({
      id, name: id, days: [0], teachers: { 0: 'teacher' }, start: '07:00', end: '07:30',
    }));
    window.ctx.plan = { ...window.ctx.plan, revision: 3, safety };
    window.checksView.update();
  });
  await publish.click();
  await expect(dialog).toContainText('Resolve overlapping safety duties before publication');
  await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(() => window.calls.length)).toBe(1);
  await dialog.getByText('Close', { exact: true }).click();
  await page.evaluate(() => {
    window.ctx.user.role = 'user';
    window.ctx.plan = { ...window.ctx.plan, revision: 4, safety: [] };
    window.checksView.update();
  });
  await expect(publish).toHaveCount(0);
});

test('Review checks publishes the selected saved revision through the local Worker', async ({ page }) => {
  const state = () => page.request.get('/deploy/api/state');
  const before = await state();
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(before.url()).hostname);
  const { user } = await before.json();
  const name = 'Check ' + crypto.randomUUID().slice(0, 8);
  const created = await page.request.post('/deploy/api/create', { data: { name, expectedActor: user.email } });
  expect(created.ok()).toBeTruthy();
  const plan = (await created.json()).plans.find((item) => item.name === name);
  await page.goto('/deploy/');
  const row = page.locator('tbody tr').filter({ hasText: name });
  const publish = (root) => root.getByRole('button', { name: 'Publish', exact: true });
  await publish(row).click();
  const dialog = page.getByRole('dialog', { name: 'Publish · ' + name });
  await dialog.getByRole('button', { name: 'Review checks' }).click();
  await expect(page.getByRole('heading', { name: 'Checks', exact: true })).toBeVisible();
  await publish(page).click();
  await publish(dialog).click();
  await expect(dialog).toBeHidden();
  await expect(publish(page)).toBeDisabled();
  const { published } = await (await state()).json();
  expect(published).toMatchObject({ id: plan.id, name, revision: plan.revision + 1 });
});
