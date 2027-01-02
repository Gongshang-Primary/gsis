import { test, expect } from '@playwright/test';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const dialog = (p) => p.locator('dialog[open]').last();
async function create(page) {
  const name = 'Recovery ' + crypto.randomUUID().slice(0, 10);
  await page.goto('/deploy/');
  await button(page, 'New plan').click();
  await page.getByLabel('Plan name').fill(name);
  await button(page, 'Create').click();
  await expect(page.locator('#plan')).toHaveText(name);
  return name;
}
async function setNote(page, name, value) {
  const note = page.getByLabel('Notes for ' + name, { exact: true });
  await note.fill(value);
  await button(note.locator('..'), 'Save note').click();
  await expect(page.locator('#dirty')).toBeHidden();
}
async function open(page, heading, title) {
  await button(page, 'Menu').click();
  const summary = page.locator('nav summary').getByText(heading, { exact: true });
  if (!(await summary.evaluate((e) => e.parentElement.open))) await summary.click();
  await button(page, title).click();
  await expect(page.locator('h1')).toHaveText(title);
}
test('Plans makes saved undo and redo revision bound, with field history and recovery as another plan', async ({
  page,
}) => {
  const name = await create(page);
  await setNote(page, name, 'Remember');
  const note = page.getByLabel('Notes for ' + name, { exact: true });
  for (const [title, value] of [
    ['Undo save', ''],
    ['Redo save', 'Remember'],
  ]) {
    await button(page, title).click();
    await button(dialog(page), title).click();
    await expect(note).toHaveValue(value);
  }
  await open(page, 'Audit', 'Plan history');
  await page
    .locator('tbody tr')
    .filter({ hasText: 'Remember' })
    .first()
    .getByRole('button', { name: /changes/ })
    .click();
  await expect(dialog(page)).toContainText('Remember');
  await button(dialog(page), 'Close').click();
  await button(page, 'Menu').click();
  await button(page, 'Plans').click();
  await button(page.locator('tbody tr').filter({ hasText: name }), 'Delete').click();
  await button(dialog(page), 'Delete').click();
  await expect(note).toHaveCount(0);
  await button(page, 'Trash').click();
  await button(dialog(page).locator('tr').filter({ hasText: name }), 'Recover as new plan').click();
  await button(dialog(page), 'Recover').click();
  await expect(page.getByLabel('Notes for ' + name + ' recovered')).toHaveValue('Remember');
});
test('warnings permit publication and publications can be restored without overwriting the saved draft', async ({
  page,
}) => {
  const name = await create(page);
  const row = page.locator('tbody tr').filter({ hasText: name });
  await button(row, 'Publish').click();
  await button(dialog(page), 'Review checks').click();
  await expect(page.locator('h1')).toHaveText('Checks');
  await button(page.locator('tbody tr').first(), 'Safety Duties').click();
  await expect(page.locator('h1')).toHaveText('Safety Duties');
  await button(page, 'Menu').click();
  await button(page, 'Plans').click();
  await button(row, 'Publish').click();
  await button(dialog(page), 'Publish').click();
  await expect(row).toContainText('Published r');
  await setNote(page, name, 'Unpublished note');
  await button(page, 'Publications').click();
  await button(dialog(page).locator('tr').filter({ hasText: name }), 'Republish').click();
  await button(dialog(page), 'Republish').click();
  await expect(page.getByLabel('Notes for ' + name)).toHaveValue('Unpublished note');
  const state = await (await page.request.get('/deploy/api/state')).json();
  expect(state.published.name).toBe(name);
  expect(state.published.note).toBe('');
});

test('Drive backup verifies a private JSON copy and keeps a local recovery point', async ({ page }) => {
  await page.addInitScript(() => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: (options) => ({
            requestAccessToken: () => options.callback({ scope: options.scope, access_token: 'test-token' }),
          }),
        },
      },
    };
  });
  await page.route('**/deploy/api/**', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.user) data.googleClientId = 'test-client';
    await route.fulfill({ response, json: data });
  });
  await page.addInitScript(() => {
    const realFetch = window.fetch;
    window.fetch = async (url, init) => {
      if (!String(url).startsWith('https://www.googleapis.com/')) return realFetch(url, init);
      const path = new URL(url).pathname;
      if (path.endsWith('/about')) return Response.json({ user: { emailAddress: 'admin@gsps.edu.sg' } });
      if (path.endsWith('/generateIds')) return Response.json({ ids: ['drive-test-1'] });
      if (!init.body) return Response.json({ files: [] });
      const text = (await init.body.text())
        .split('Content-Type: application/json\r\n\r\n')
        .at(-1)
        .split('\r\n--')[0];
      window.backupCopy = JSON.parse(text);
      const bytes = new TextEncoder().encode(text);
      return Response.json({
        id: 'drive-test-1',
        trashed: false,
        shared: false,
        size: bytes.length,
        sha256Checksum: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
          v.toString(16).padStart(2, '0'),
        ).join(''),
      });
    };
  });
  const name = await create(page);
  await button(page, 'Back up to Drive').click();
  await button(dialog(page), 'Back up').click();
  await expect(dialog(page)).toContainText('Backup verified');
  const copy = await page.evaluate(() => window.backupCopy);
  expect(copy.plan.name).toBe(name);
  expect(copy.format).toBe('gsis-plan-v2');
  await button(dialog(page), 'Close').click();
  await button(page, 'Recovery points').click();
  await expect(dialog(page)).toContainText(name);
});
test('retrying a lost Publish or Republish reply reuses the same confirmation', async ({ page }) => {
  const name = await create(page);
  const row = page.locator('tbody tr').filter({ hasText: name });
  await button(row, 'Publish').click();
  for (const label of ['Publish', 'Republish']) {
    if (label === 'Republish') {
      await button(page, 'Publications').click();
      await button(dialog(page).locator('tr').filter({ hasText: name }), label).click();
    }
    const attempts = [];
    await page.route('**/deploy/api/' + label.toLowerCase(), async route => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      const result = await response.json();
      attempts.push(result.publicationReceipt);
      if (attempts.length === 1) return route.abort();
      await route.fulfill({ response });
    });
    const prompt = dialog(page);
    await button(prompt, label).click();
    await expect(prompt.getByRole('alert')).not.toBeEmpty();
    await button(prompt, label).click();
    await expect(page.locator('#history')).toContainText('Edition ' + attempts[0].edition + ' was already published. No duplicate created');
    expect(attempts).toHaveLength(2);
    expect(attempts[0].edition).toBeGreaterThan(0);
    expect(attempts[1]).toEqual(attempts[0]);
  }
});
