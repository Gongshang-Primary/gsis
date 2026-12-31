import { test, expect } from '@playwright/test';

test('Original public display, school time, no app chrome or staff details', async ({ page }, info) => {
  await page.setViewportSize({ width: 1638, height: 594 });
  await page.clock.setFixedTime(new Date('2026-12-29T05:32:00Z'));
  await page.route('**/api/board', (route) =>
    route.fulfill({ json: { ok: true, date: '2026-12-29', bookings: [] } }),
  );
  await page.goto('/v2/starlord/');
  await expect(page.locator('.empty-past')).toHaveText('No past or returned bookings yet.');
  await expect(page.locator('.empty-card')).toHaveText('No active or upcoming bookings for today.');
  await expect(page.locator('#feedStatus')).toHaveText('Updated 13:32');
  await expect(page.locator('#currentDayLabel')).toHaveText('Tuesday');
  await expect(page.locator('#currentDateTime')).toHaveText('29 Dec 2026, 13:32');
  await expect(page.locator('img.wordmark')).toHaveJSProperty('complete', true);
  expect(await page.locator('img.wordmark').evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('button,nav,#account')).toHaveCount(0);
  await expect(page.locator('.top-banner')).toHaveCSS('display', 'flex');
  await page.screenshot({ path: info.outputPath('empty.png') });
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(()=>{document.documentElement.style.fontSize='32px'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const brand=await page.locator('.brand-wrap').boundingBox();
  const clock=await page.locator('.clock-wrap').boundingBox();
  expect(brand.x+brand.width<=clock.x || brand.y+brand.height<=clock.y).toBe(true);
});
test('School equipment is displayed on collection, late and return, without borrower data', async ({
  page,
  baseURL,
}, info) => {
  const get = async (app) => (await page.request.get('/v2/' + app + '/api/state')).json();
  const update = async (app, data) => {
    const { revision } = await get(app);
    const res = await page.request.post('/v2/' + app + '/api/save', {
      headers: { Origin: new URL(baseURL).origin },
      data: { revision, expectedActor: 'admin@gsps.edu.sg', data },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  };
  const sign = async () => (await page.request.get('/v2/starlord/api/board')).json();
  const { date } = await sign();
  let result = await update('overlord', {
    action: 'item',
    name: 'iPad 33',
    cart: 'Test Cart',
    capacity: 30,
    location: 'Store',
    buffer: 0,
    enabled: true,
  });
  const item = result.data.items.at(-1).id;
  result = await update('lord', {
    action: 'book',
    item,
    requested: 7,
    date,
    from: '08:00',
    to: '09:00',
    className: '3CL1',
    subject: 'CL',
    notes: 'NEVER ON SIGN',
  });
  const id = result.data.bookings.at(-1).id;
  expect(JSON.stringify(await sign())).not.toMatch(/NEVER ON SIGN|owner|@gsps|email|notes|admin/i);
  const show = async (time, selector) => {
    await page.clock.setFixedTime(new Date(date + 'T' + time + ':00+08:00'));
    await page.goto('/v2/starlord/');
    await expect(page.locator(selector).filter({ hasText: 'Test Cart' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('NEVER ON SIGN');
  };
  await show('07:00', '.tile.upcoming');
  await show('08:30', '.tile.now');
  await expect(page.locator('.tile.now').filter({ hasText: 'Test Cart' })).toContainText('3CL1');
  await expect(page.locator('.tile.now').filter({ hasText: 'Test Cart' })).toContainText(
    'Loan ' + id.slice(0, 8).toUpperCase(),
  );
  await update('lord', { action: 'collect', id, [item]: 7 });
  await show('09:10', '.tile.collected');
  await expect(page.locator('.tile-media img').first()).toHaveAttribute('src', 'device-ipad.webp');
  await show('09:31', '.tile.late');
  await page.screenshot({ path: info.outputPath('active.png') });
  await update('lord', { action: 'return', id, [item]: 7, correctTrolleyDeclaration: true, sameOrientationDeclaration: true });
  await show('09:35', '.past-card');
});

test('Device thumbnails distinguish all four types and unknown equipment', async ({ page }) => {
  const epochStart = Date.parse('2027-01-08T09:00:00+08:00');
  await page.clock.setFixedTime(new Date(epochStart + 60000));
  const cases = [
    ['Samsung Tablet','device-android.webp'], ['iPad','device-ipad.webp'],
    ['MacBook Neo','device-mbn.webp'], ['HP Acad Laptop','device-laptop.jpg'], ['Device','device-unspecified.svg'],
  ];
  const bookings = cases.map(([deviceType],i)=>({
    deviceType, resource:'Cart '+i, reference:'Loan '+i, epochStart, epochEnd:epochStart+3600000,
    startTime:'9:00 AM', endTime:'10:00 AM', movementState:'Booked', requestedQuantity:1,
  }));
  await page.route('**/api/board', route=>route.fulfill({json:{ok:true,date:'2027-01-08',bookings}}));
  await page.goto('/v2/starlord/');
  for (const [type, file] of cases) {
    const img = page.getByAltText(type,{exact:true});
    await expect(img).toHaveAttribute('src',file);
    await expect.poll(()=>img.evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);
  }
});

test('STARLORD renders embedded JPEGs for current and returned equipment and ignores external images',async ({page}) => {
  const epochStart = Date.parse('2027-01-08T09:00:00+08:00');
  await page.clock.setFixedTime(new Date(epochStart + 60000));
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#134f84';
    ctx.fillRect(0,0,240,160);
    return canvas.toDataURL('image/jpeg');
  });
  const attachments = [jpeg, jpeg, 'https://example.invalid/external.jpg',
    'data:image/png;base64,AA==', 'data:image/jpeg;base64,/9j/' + 'A'.repeat(32768)];
  const bookings = attachments.map((thumbnail,i) => ({
    thumbnail, deviceType:'Test Slate ' + i, resource:'Cart ' + i, reference:'Loan ' + i,
    epochStart, epochEnd:epochStart + 3600000, startTime:'9:00 AM', endTime:'10:00 AM',
    movementState:i === 1 ? 'Returned' : 'Booked', requestedQuantity:1,
  }));
  const external = [];
  await page.route('https://example.invalid/**',route => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.route('**/api/board',route => route.fulfill({json:{ok:true,date:'2027-01-08',bookings}}));
  await page.goto('/v2/starlord/');
  for (const i of bookings.keys()) {
    const root = page.locator(i === 1 ? '.past-card' : '.tile.now');
    const img = root.getByAltText('Test Slate ' + i,{exact:true});
    await expect(img).toHaveAttribute('src',i < 2 ? jpeg : 'device-unspecified.svg');
    await expect.poll(() => img.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
  }
  expect(external).toEqual([]);
});
