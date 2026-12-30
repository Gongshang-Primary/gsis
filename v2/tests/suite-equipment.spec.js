import { test, expect } from '@playwright/test';

test('LORD book, collect and partial return. OVERLORD inspects activity, reconciles and exports records.', async ({
  page,
  baseURL,
}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('https://**/*', (route) => route.abort());
  const cart = 'Tablet cart ' + Date.now();
  const btn = (name, locator = page) => locator.getByRole('button', { name, exact: true });
  const click = async (name, locator = page) => btn(name, locator).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const dialog = page.getByRole('dialog');
  const logo = page.locator('.school-wordmark');
  await page.goto('/v2/overlord/');
  await expect(page.locator('.topbar h1')).toHaveText('OVERLORD');
  await click('Inventory');
  await click('Add asset');
  await field('Asset name').fill(cart + ' A');
  await field('Cart name (optional)').fill(cart);
  await field('Quantity').fill('10');
  await field('Turnaround minutes').fill('10');
  await field('Collection point').fill('Store');
  await click('Save changes', dialog);
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/v2/lord/');
  await expect(page.locator('.app-header h1')).toHaveText('LORD');
  await expect(logo).toHaveJSProperty('complete', true);
  expect(await logo.evaluate((node) => node.naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await click('Book Devices');
  await click(cart + ' · 08:00');
  await click(cart + ' · 09:00');
  await expect(field('End')).toHaveValue('09:30');
  await field('Quantity requested').fill('5');
  await field('Class / TG or activity (public)').fill('3A');
  await field('Subject (public)').fill('English');
  await field('Notes').fill('Sample notes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await click('Confirm booking');
  const mine = page.locator('.loan-record').filter({ hasText: cart });
  await expect(mine).toContainText('Booked');
  await expect(mine).toContainText('Email not sent');
  await expect(mine).toContainText('WhatsApp skipped');
  await click('View original receipt', mine);
  await expect(dialog).toContainText('Requested quantity: 5');
  await expect(dialog).toContainText('Sample notes');
  await click('Close', dialog);
  const ref = (await mine.innerText()).match(/Loan [A-F0-9]{8}/)[0];
  await expect(mine).toContainText('3A · English');
  await click('Home');
  await click('Collect Devices');
  await click('Collect', mine);
  await click('Collect', dialog);
  await expect(dialog).toHaveCount(0);
  await click('Home');
  await click('Return Devices');
  await click('Return', mine);
  await dialog.getByRole('spinbutton').fill('2');
  await expect(dialog).toContainText('Quantity mismatch');
  await dialog.getByLabel('Describe the issue or missing items').fill('Three devices remain in class.');
  await dialog.getByLabel(/correct trolley in the same orientation/).check();
  await click('Return', dialog);
  await expect(mine).toContainText('× 3');
  await click('Home');
  await click('Book Devices');
  await expect(btn(cart + ' · 09:00')).toBeDisabled();
  await click(cart + ' · 09:30');
  const reason = field('Administrator reason for shortening the turnaround buffer');
  await expect(reason).toBeVisible();
  expect(await reason.evaluate(node => node.required && !node.checkValidity())).toBe(true);
  await reason.fill('Teacher confirms the trolley is ready.');
  expect(await reason.evaluate(node => node.checkValidity())).toBe(true);
  await expect(btn(cart + ' · 10:00')).toBeEnabled();
  await page.goto('/v2/overlord/');
  await expect(page.locator('.metric-grid')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1400, height: 810 });
  await page
    .locator('.movement.booking')
    .and(page.getByRole('button', { name: new RegExp(ref) }))
    .click();
  await expect(page.locator('.detail-panel')).toContainText(ref);
  await expect(page.locator('.detail-panel')).toContainText(cart);
  await expect(page.locator('.detail-panel')).toContainText('Sample notes');
  await click('Return', page.locator('.detail-panel'));
  await dialog.getByLabel(/correct trolley in the same orientation/).check();
  await click('Return', dialog);
  await expect(page.locator('.movement.returned')).not.toHaveCount(0);
  await click('Activity');
  await expect(page.locator('.sheet-grid')).toContainText(cart);
  await click('REIGN');
  await expect(btn('Export to Google Drive')).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(3);
  const download = page.waitForEvent('download');
  await click('Download Archive');
  const file = await download;
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const exported = JSON.parse(Buffer.concat(chunks).toString());
  expect(exported.sheets.Bookings.rows.find((row) => row.includes(cart))).toContain('Returned');
  expect(exported.sheets['Session Trolleys'].rows.find((row) => row.includes(cart + ' A')).slice(-2)).toEqual(
    [5, 5],
  );
  expect(exported.provenance.archivedByEmail).toBe('admin@gsps.edu.sg');
  expect(exported.access).toBeUndefined();
  await click('Users');
  await expect(page.getByText('second@gsps.edu.sg', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('The dashboard waits for its stylesheet on a narrow phone', async ({ page, baseURL }) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  await page.setViewportSize({ width: 360, height: 780 });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/suite-equipment.css', async (route) => {
    await hold;
    await route.continue();
  });
  await page.goto('/v2/overlord/', { waitUntil: 'domcontentloaded' });
  const metrics = page.locator('.metric-grid');
  try {
    await expect(metrics).toBeAttached();
    await expect(metrics).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    release();
  }
  await expect(metrics).toBeVisible();
  for (const family of ['Arial', 'DejaVu Sans', 'DejaVu Sans Mono', 'Times New Roman']) {
    const style = await page.addStyleTag({ content: 'body * {font-family:"' + family + '" !important}' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await style.evaluate((node) => node.remove());
  }
});
