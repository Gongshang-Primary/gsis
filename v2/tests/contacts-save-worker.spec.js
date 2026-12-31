import { test, expect } from '@playwright/test';

test('A lost Contacts response and receipt can be retried once without a second profile edit', async ({
  page, baseURL,
}) => {
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), 'Local Worker only');
  test.setTimeout(90000);
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const name = 'Receipt ' + crypto.randomUUID().slice(0, 8);
  const initial = await page.request.get('/contacts/api/bootstrap', { maxRedirects: 0 });
  const { user } = await initial.json();
  expect(user.role).toBe('admin');
  const response = await page.request.post('/contacts/api/add-contact', {
    data: { name, expectedActor: user.email, requestId: crypto.randomUUID(), status: 'Inactive' },
    headers: { Origin: baseURL }, maxRedirects: 0,
  });
  expect(response.ok()).toBeTruthy();
  const writes = [], checks = [];
  let saved;
  await page.route('**/contacts/api/save-data', async route => {
    writes.push(route.request().postDataJSON());
    if (writes.length > 1) return route.continue();
    const result = await route.fetch({maxRedirects:0});
    saved = (await result.json()).saved;
    await route.abort('failed');
  });
  await page.route('**/contacts/api/save-receipt', async route => {
    checks.push(route.request().postDataJSON());
    await route.abort('failed');
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/contacts/');
  await button('Menu').click();
  await button('Edit Info').click();
  await page.getByLabel('Show inactive staff').check();
  const field = page.getByLabel(name + ' · EXT', {exact:true});
  await field.fill('104');
  await button('Save changes').click();
  await expect(button('Retry save')).toBeEnabled({timeout:15000});
  expect(saved).toBe(true);
  expect(writes).toHaveLength(1);
  expect(checks.map(c=>c.requestId)).toEqual([writes[0].requestId]);
  await button('Retry save').click();
  await expect(page.locator('#history')).toHaveText('Changes saved.', {timeout:15000});
  await expect(field).toHaveValue('104');
  expect(writes).toHaveLength(2);
  expect(writes[0]).toEqual(writes[1]);
  const read = await page.request.get('/contacts/api/bootstrap', { maxRedirects:0 });
  expect((await read.json()).inactivePeople.find(contact=>contact.name===name)?.ext).toBe('104');
});
