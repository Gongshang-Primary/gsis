import { test, expect } from '@playwright/test';
import { fixture } from './lord-fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const tray = (page, i) => page.getByRole('row').filter({ hasText: 'Tray ' + i });

async function inventory(page, baseURL, f, actor) {
  const writes = [];
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/v2/overlord/api/state')
      return route.fulfill({ json: await f.state(actor, 'overlord') });
    if (url.pathname !== '/v2/overlord/api/save') return route.continue();
    const { revision, data } = request.postDataJSON();
    writes.push(data);
    try {
      return route.fulfill({ json: await f.save(revision, data, actor, 'overlord') });
    } catch (error) {
      return route.fulfill({ status: error.status || 400, json: { error: error.message } });
    }
  });
  await page.goto('/v2/overlord/');
  await button(page, 'Inventory').click();
  return writes;
}

test('An Admin can keep or permanently delete one tray without removing its cart sibling', async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:2});
  try {
    const [target, sibling] = f.carts;
    sibling.cart = target.cart;
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?', JSON.stringify(sibling), sibling.id);
    await page.setViewportSize({width:390,height:780});
    const writes = await inventory(page, baseURL, f, f.admin);
    const openDelete = async () => {
      await button(tray(page, 0), 'Edit').press('Enter');
      await button(page, 'Delete asset').press('Enter');
      await expect(button(page, 'Keep asset')).toBeVisible();
      await expect(button(page, 'Delete permanently')).toBeVisible();
    };
    await openDelete();
    await button(page, 'Keep asset').press('Enter');
    await expect(button(page, 'Delete permanently')).toHaveCount(0);
    expect(writes).toEqual([]);
    await page.reload();
    await button(page, 'Inventory').click();
    await expect(tray(page, 0)).toContainText(target.cart);
    await expect(tray(page, 1)).toContainText(target.cart);
    await openDelete();
    await button(page, 'Delete permanently').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tray(page, 0)).toHaveCount(0);
    expect(writes).toEqual([{action:'deleteItem', id:target.id}]);
    await page.reload();
    await button(page, 'Inventory').click();
    await expect(tray(page, 1)).toContainText(target.cart);
    await expect(tray(page, 0)).toHaveCount(0);
    const {data} = await f.state(f.admin,'overlord');
    expect(data.items.map(item => item.id)).toEqual([sibling.id]);
  } finally {
    f.db.close();
  }
});

test('Power Users can edit inventory without a permanent delete action',async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:1});
  try {
    const writes = await inventory(page, baseURL, f, 'fixture-power@gsps.edu.sg');
    await button(tray(page, 0), 'Edit').click();
    await expect(button(page, 'Save changes')).toBeVisible();
    await expect(button(page, 'Delete asset')).toHaveCount(0);
    await expect(button(page, 'Delete permanently')).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    f.db.close();
  }
});
