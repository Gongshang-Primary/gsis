import { test, expect } from '@playwright/test';
import { fixture } from './lord-fixture.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const tray = (page, i) => page.getByRole('row').filter({ hasText: 'Tray ' + i });

async function inventory(page, baseURL, f, actor) {
  const writes = [];
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/v2/starlord/api/board') return route.fulfill({ json: await f.board() });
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
    const buffer=page.getByLabel('Turnaround periods');
    await expect(buffer).toHaveValue('1');
    await expect(buffer).toHaveAttribute('min','1');
    await buffer.fill('0');
    await button(page, 'Save changes').click();
    await expect(buffer).toBeVisible();
    expect(writes).toEqual([]);
  } finally {
    f.db.close();
  }
});

async function thumbnail(page, format) {
  const mimeType = 'image/' + format;
  const data = await page.evaluate(type => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#235da5';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#ffec39';
    ctx.fillRect(240, 120, 160, 240);
    return canvas.toDataURL(type).split(',')[1];
  }, mimeType);
  return { name:'test.' + format, mimeType, buffer:Buffer.from(data,'base64') };
}

const deviceType = dialog => dialog.getByLabel('Device type',{exact:true});
const upload = dialog => dialog.getByLabel(/Upload thumbnail/);

test('Inventory previews all four standard devices on Add and Edit', async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:1});
  try {
    const writes = await inventory(page, baseURL, f, f.admin);
    for (const open of [button(page,'Add asset'), button(tray(page,0),'Edit')]) {
      await open.click();
      const dialog = page.getByRole('dialog');
      for (const [name, file] of [
        ['iPad','device-ipad.webp'], ['Samsung Tablet','device-android.webp'],
        ['HP Acad Laptop','device-laptop.jpg'], ['MacBook Neo','device-mbn.webp'],
      ]) {
        await deviceType(dialog).selectOption({label:name});
        const image = dialog.getByAltText(name, {exact:true});
        await expect(image).toBeVisible();
        expect(new URL(await image.getAttribute('src'),page.url()).pathname.endsWith('/' + file)).toBe(true);
        await expect.poll(() => image.evaluate(i => i.naturalWidth)).toBeGreaterThan(0);
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    expect(writes).toEqual([]);
  } finally {
    f.db.close();
  }
});

test('A custom device saves a JPEG preview, can be reused and appears on STARLORD', async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:1});
  const name = 'Class Slate';
  try {
    await page.setViewportSize({width:390,height:820});
    const writes = await inventory(page, baseURL, f, f.admin);
    await button(page,'Add asset').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Asset name').fill('Test pack');
    await dialog.getByLabel('Cart name (optional)').fill('Test equipment');
    await deviceType(dialog).selectOption('__new__');
    const custom = dialog.getByLabel('New device type');
    await expect(custom).toHaveAttribute('maxlength','40');
    await custom.fill(name);
    await upload(dialog).setInputFiles(await thumbnail(page,'png'));
    await expect(dialog.getByAltText(name,{exact:true})).toHaveAttribute('src',/^data:image\/jpeg;base64,/);
    for (const width of [320,390,1280]) {
      await page.setViewportSize({width,height:780});
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
      const picture = await dialog.getByAltText(name,{exact:true}).boundingBox();
      expect(picture.x).toBeGreaterThanOrEqual(0);
      expect(picture.x + picture.width).toBeLessThanOrEqual(width);
    }
    await button(dialog,'Save changes').click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toHaveLength(1);
    const jpeg = writes[0].thumbnail;
    expect(jpeg).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(jpeg.length).toBeLessThanOrEqual(32768);
    const {data} = await f.state(f.admin,'overlord');
    expect(data.items.find(i => i.name === 'Test pack')?.deviceType).toBe(name);
    expect(data.customDevices).toContainEqual({name,thumbnail:jpeg});
    await page.reload();
    await button(page,'Inventory').click();
    await button(tray(page,0),'Edit').click();
    await deviceType(dialog).selectOption({label:name});
    await expect(dialog.getByAltText(name,{exact:true})).toHaveAttribute('src',jpeg);
    await button(dialog,'Save changes').click();
    await expect(dialog).toHaveCount(0);
    await expect(tray(page,0)).toContainText(name);
    const borrower = await f.state();
    expect(borrower.data.customDevices).toBeUndefined();
    await f.save(borrower.revision,{...f.command(0),notes:'Private instruction'});
    const board = await f.board();
    expect(board.bookings).toHaveLength(1);
    expect(board.bookings[0]).toMatchObject({deviceType:name,thumbnail:jpeg});
    expect(JSON.stringify(board)).not.toContain('Private instruction');
    await page.clock.setFixedTime(new Date(f.date + 'T08:15:00+08:00'));
    await page.goto('/v2/starlord/');
    const image = page.locator('.tile.now').getByAltText(name,{exact:true});
    await expect(image).toHaveAttribute('src',jpeg);
    await expect.poll(() => image.evaluate(i => i.naturalWidth)).toBe(240);
  } finally {
    f.db.close();
  }
});

test('A bad custom thumbnail cannot replace an inventory item', async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:1});
  try {
    const writes = await inventory(page, baseURL, f, f.admin);
    const dialog = page.getByRole('dialog');
    for (const file of [
      {name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Not a photo')},
      {name:'broken.png',mimeType:'image/png',buffer:Buffer.from('Not a PNG')},
      {name:'oversize.jpeg',mimeType:'image/jpeg',buffer:Buffer.alloc(5*1024*1024+1)},
    ]) {
      await button(tray(page,0),'Edit').click();
      await deviceType(dialog).selectOption('__new__');
      await dialog.getByLabel('New device type').fill('Test Slate');
      await upload(dialog).setInputFiles(file);
      await expect(dialog.getByRole('alert').filter({hasText:/\S/}).first()).toBeVisible();
      await button(dialog,'Save changes').click();
      await expect(dialog).toBeVisible();
      expect(writes).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
  } finally {
    f.db.close();
  }
});

test('Inventory converts PNG, JPEG and WebP locally and refuses a duplicate type',async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:1});
  try {
    const writes = await inventory(page, baseURL, f, f.admin);
    for (const format of ['png','jpeg','webp']) {
      await button(tray(page,0),'Edit').click();
      const dialog = page.getByRole('dialog');
      await deviceType(dialog).selectOption('__new__');
      const name = dialog.getByLabel('New device type');
      await name.fill('Demo Slate');
      await upload(dialog).setInputFiles(await thumbnail(page,format));
      const img = dialog.getByAltText('Demo Slate',{exact:true});
      await expect(img).toHaveAttribute('src',/^data:image\/jpeg;base64,/);
      expect((await img.getAttribute('src')).length).toBeLessThanOrEqual(32768);
      await expect.poll(() => img.evaluate(i => [i.naturalWidth,i.naturalHeight])).toEqual([240,160]);
      await name.fill('ipad');
      await button(dialog,'Save changes').click();
      await expect(dialog).toContainText('Select this device type from the list');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    expect(writes).toEqual([]);
  } finally {
    f.db.close();
  }
});

for (const status of ['Booked','Collected']) {
  test('Inventory locks both the reserved tray and a disabled sibling while ' + status, async ({page,baseURL}) => {
    test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
    const f = await fixture({live:1,spare:2});
    try {
      const b = f.existing[0];
      if (status === 'Collected') b.items[0].out = 3;
      f.put({...b,status});
      const sibling = {...f.carts[1], cart:b.name, enabled:false};
      f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(sibling),sibling.id);
      await page.setViewportSize({width:320,height:568});
      const writes = await inventory(page,baseURL,f,f.admin);
      const dialog = page.getByRole('dialog');
      for (const index of [0,1]) {
        await button(tray(page,index),'Edit').click();
        await dialog.getByLabel('Cart name').fill('Other');
        await expect(dialog.getByRole('status')).toContainText(status === 'Booked' ? 'reservation' : 'collected');
        await expect(button(dialog,'Save changes')).toBeDisabled();
        await expect(button(dialog,'Delete asset')).toBeDisabled();
        await button(dialog,'Cancel').click();
      }
      await button(tray(page,2),'Edit').click();
      await dialog.getByLabel('Cart name').fill(b.name);
      await expect(button(dialog,'Save changes')).toBeDisabled();
      await dialog.getByLabel('Cart name').fill('Other');
      await expect(button(dialog,'Save changes')).toBeEnabled();
      expect(writes).toEqual([]);
    } finally { f.db.close(); }
  });
}

for (const admin of [true, false]) {
  test((admin ? 'Administrator' : 'Power User') + ' sees what to do before editing unverified stock', async ({page,baseURL}) => {
    test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
    const f = await fixture({live:1,spare:1});
    try {
      const b = f.existing[0];
      f.put({...b,status:'Returned',[admin ? 'unverifiedReturn' : 'unverifiedClosure']:true});
      const sibling = {...f.carts[1], cart:b.name, enabled:false};
      f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(sibling),sibling.id);
      await page.setViewportSize({width:320,height:568});
      const writes = await inventory(page,baseURL,f,admin ? f.admin : 'fixture-power@gsps.edu.sg');
      await button(tray(page,0),'Edit').click();
      const dialog = page.getByRole('dialog');
      const guidance = dialog.getByRole('status');
      await expect(guidance).toContainText(admin ? 'Action required' : 'Contact an OVERLORD administrator');
      await expect(guidance).toBeInViewport({ratio:1});
      await expect(button(dialog,'Save changes')).toBeDisabled();
      await dialog.getByLabel('Cart name').fill('Other');
      await expect(button(dialog,'Save changes')).toBeDisabled();
      if (admin) await expect(button(dialog,'Delete asset')).toBeDisabled();
      await button(dialog,'Cancel').click();
      await button(tray(page,1),'Edit').click();
      await dialog.getByLabel('Cart name').fill('Other');
      await expect(guidance).toContainText('physical check');
      await expect(button(dialog,'Save changes')).toBeDisabled();
      if (admin) await expect(button(dialog,'Delete asset')).toBeDisabled();
      await button(dialog,'Cancel').click();
      await button(page,'Add asset').click();
      await dialog.getByLabel('Cart name').fill(b.name);
      await expect(guidance).toContainText('physical check');
      await expect(button(dialog,'Save changes')).toBeDisabled();
      await dialog.getByLabel('Cart name').fill('Other');
      await expect(guidance).toBeHidden();
      await expect(button(dialog,'Save changes')).toBeEnabled();
      expect(writes).toEqual([]);
    } finally { f.db.close(); }
  });
}

test('Inventory scrolls to a rejected save on a phone even when submitted from the first field', async ({page,baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare:2});
  try {
    await page.setViewportSize({width:320,height:568});
    const writes = await inventory(page,baseURL,f,f.admin);
    await button(tray(page,0),'Edit').click();
    const dialog = page.getByRole('dialog');
    const name = dialog.getByLabel('Asset name');
    await name.fill('Tray 1');
    await name.press('Enter');
    const alert = dialog.getByRole('alert').filter({hasText:'unique asset name'});
    await expect(alert).toBeInViewport({ratio:1});
    expect(writes).toHaveLength(1);
    await expect(name).toHaveValue('Tray 1');
  } finally { f.db.close(); }
});
