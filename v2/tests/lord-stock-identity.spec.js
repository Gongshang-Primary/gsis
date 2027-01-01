import { test, expect } from '@playwright/test';
import { fixture } from './lord-fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const other = 'fixture-other@gsps.edu.sg';

// Identical display names and capacities leave the stock reference as the only
// reliable way to identify the reservation. Use real in memory projections.
async function setup(page, baseURL, f) {
  const [solo, tray, sibling] = f.carts;
  Object.assign(solo, {name:'Atlas', cart:''});
  for (const item of [tray,sibling]) Object.assign(item, {cart:'Atlas', capacity:15});
  for (const item of f.carts)
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(item),item.id);
  await page.clock.setFixedTime(new Date(f.date + 'T07:00:00+08:00'));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    const match = /^\/v2\/(lord|overlord)\/api\/(state|save)$/.exec(url.pathname);
    if (!match) return route.continue();
    const [,app,action] = match;
    const actor = app === 'lord' ? f.email : f.admin;
    if (action === 'state') return route.fulfill({json:await f.state(actor,app)});
    const {revision,data} = req.postDataJSON();
    try {
      return await route.fulfill({json:await f.save(revision,data,actor,app)});
    } catch (e) {
      return route.fulfill({status:e.status || 400,json:{error:e.message}});
    }
  });
}

for (const held of ['Cart','Standalone']) {
  test('LORD keeps unrelated equipment free when the other borrower holds Atlas · ' + held,async ({page,baseURL})=>{
    test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local worker only');
    const f=await fixture({spare:3});
    try {
      await setup(page,baseURL,f);
      await page.setViewportSize({width:360,height:720});
      await f.save(0,f.command(held === 'Cart' ? 2 : 0),other);
      const [solo,cart] = f.carts;
      const [busy,free] = held === 'Cart' ? [cart,solo] : [solo,cart];
      const cell=(item,p)=>page.locator(`[data-slot="${item.id}:${p}"]`);
      await page.goto('/v2/lord/');
      await page.getByRole('button',{name:/^Book Devices /}).click();
      for (const p of [1,2,3,4]) {
        await expect(cell(busy,p)).toBeDisabled();
        await expect(cell(free,p)).toBeEnabled();
      }
      await expect(cell(busy,5)).toBeEnabled();
      await expect(page.getByLabel('Equipment',{exact:true}).locator('option')).toHaveText([
        'Atlas · Standalone · 30','Atlas · Cart · 30',
      ]);
      await expect(page.locator('body')).not.toContainText(other);
      await page.getByLabel('Class / TG or activity (public)').fill('Test group');
      await page.getByLabel('Subject (public)').fill('Science');
      await cell(free,2).click();
      await cell(free,2).click();
      await expect(page.locator('.booking-card')).toContainText(held==='Cart'
        ? 'Only this standalone asset is reserved.' : 'The whole cart is reserved.');
      await button(page,'Confirm booking').click();
      await expect(page.locator('.loan-record')).toContainText(held==='Cart' ? 'Atlas · Standalone' : 'Atlas · Cart');
      const {data}=await f.state();
      expect(data.bookings).toHaveLength(2);
      expect(data.bookings[0].stockId).toBe(busy.id);
      expect(data.bookings[1].items.map(i=>i.id)).toContain(free.id);
    } finally { f.db.close(); }
  });
}

test('OVERLORD keeps equally named inventory and simultaneous movement bars independent',async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local worker only');
  const f=await fixture({spare:3});
  try {
    await setup(page,baseURL,f);
    await f.save(0,f.command(0),other);
    await page.goto('/v2/overlord/');
    await button(page,'Inventory').click();
    await button(page.getByRole('row').filter({hasText:'Tray 1'}),'Edit').click();
    const dialog=page.getByRole('dialog');
    await expect(button(dialog,'Save changes')).toBeEnabled();
    await expect(button(dialog,'Delete asset')).toBeEnabled();
    await button(dialog,'Cancel').click();
    await f.save(1,f.command(2));
    await page.reload();
    const blocks=page.locator('.resource-block');
    await expect(blocks).toHaveCount(2);
    for (const [label,item] of [['Standalone',f.carts[0]],['Cart',f.carts[1]]]) {
      const block=blocks.filter({hasText:'Atlas · '+label});
      await expect(block.locator('.movement.booking')).toHaveCount(1);
      await block.locator('.movement.booking').click();
      await expect(dialog.getByLabel('Equipment',{exact:true})).toHaveValue(item.id);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    await page.getByLabel('Filter timeline').fill(other);
    await expect(blocks).toHaveCount(1);
    await expect(blocks).toContainText('Atlas · Standalone');
    expect((await f.state()).revision).toBe(2);
  } finally { f.db.close(); }
});
