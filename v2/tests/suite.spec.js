import { test, expect } from '@playwright/test';
test('V2 landing page and nine destinations', async ({ page, baseURL }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/v2/');
  await expect(page.locator('main a')).toHaveCount(9);
  for (const link of await page
    .locator('main a')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))) {
    await page.goto(link);
    if (!link.startsWith('/v2/')) {
      await expect(page.locator('header')).toBeVisible();
      continue;
    }
    await expect(page.locator('#content')).not.toBeEmpty({ timeout: 3500 });
    await page.getByRole('button', { name: 'Users', exact: true }).click();
    await expect(page.getByText('admin@gsps.edu.sg', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('second@gsps.edu.sg', { exact: true }).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});
test('equipment inventory, request, collection and return with restricted signage', async ({
  page,
  baseURL,
}) => {
  const get = async (app) => (await page.request.get('/v2/' + app + '/api/state')).json();
  const post = async (app, data, revision, expected = 200) => {
    const res = await page.request.post('/v2/' + app + '/api/save', {
      headers: { Origin: new URL(baseURL).origin },
      data: { data, revision, expectedActor: 'admin@gsps.edu.sg' },
    });
    expect(res.status(), await res.text()).toBe(expected);
    return res.json();
  };
  let r = await get('overlord');
  for (const name of ['Tablet A', 'Tablet B'])
    r = await post(
      'overlord',
      { action: 'item', name, cart: 'Lab', capacity: 20, enabled: true, location: 'Store', buffer: 10 },
      r.revision,
    );
  const b = {
    action: 'book',
    item: r.data.items[0].id,
    requested: 12,
    from: '08:00',
    to: '10:00',
    date: '2027-05-01',
    notes: 'Private',
  };
  r = await post('lord', b, r.revision);
  await post('lord', b, r.revision - 1, 409);
  await post('lord', { ...b, from: '10:05', to: '11:00' }, r.revision, 400);
  const [a, c] = r.data.items.map((i) => i.id),
    id = r.data.bookings[0].id;
  r = await post('lord', { action: 'collect', id, [a]: 11, [c]: 2 }, r.revision);
  r = await post('lord', { action: 'return', id, [a]: 11, [c]: 1 }, r.revision);
  expect(r.data.bookings[0].status).toBe('Collected');
  const display = await get('starlord');
  expect(display.data.bookings[0].name).toBe('Lab');
  expect(display.data.bookings[0].owner).toBeUndefined();
  expect(JSON.stringify(display.data)).not.toContain('Private');
  r = await post('overlord', { action: 'return', id, [a]: 0, [c]: 1 }, r.revision);
  expect(r.data.bookings[0].status).toBe('Returned');
});
