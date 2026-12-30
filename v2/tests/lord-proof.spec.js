import { test, expect } from '@playwright/test';

const email = 'borrower@gsps.edu.sg';
const id = '12345678-1234-4091-8123-123456789abc';

async function setup(page, proofEnabled, count = 2) {
  const booking = {
    id,
    owner: email,
    status: 'Booked',
    name: 'Cart',
    requested: count,
    date: '2027-01-08',
    from: '08:00',
    to: '09:00',
    items: Array.from({ length: count }, (_, i) => ({
      name: 'Trolley ' + i,
      id: 'slot' + i,
      capacity: 1,
      out: 0,
      returned: 0,
    })),
    notice: { email: 'Queued', whatsapp: 'No template' },
  };
  const state = {
    user: { email, role: 'user' },
    revision: 0,
    proofEnabled,
    data: { items: [], bookings: [booking] },
  };
  const saves = [];
  await page.route('**/lord/api/state', (route) => route.fulfill({ json: state }));
  await page.route('**/lord/api/save', async (route) => {
    const { data } = route.request().postDataJSON();
    saves.push(data);
    const collect = data.action === 'collect';
    for (const item of booking.items) {
      if (collect) item.out = Number(data[item.id]);
      else item.returned += Number(data[item.id]);
    }
    booking.status = booking.items.some((i) => i.out > i.returned) ? 'Collected' : 'Returned';
    if (proofEnabled) booking.proofStatus = collect ? 'Pending' : 'Stored';
    booking.notice.email = 'Sent';
    await route.fulfill({
      json: { data: state.data, revision: ++state.revision, proofEnabled: state.proofEnabled },
    });
  });
  await page.goto('/v2/lord/?bookingId=' + id + '&flow=view');
  await expect(page.locator('.loan-record')).toContainText('Email · Queued');
  await page.getByRole('button', { name: 'Collect', exact: true }).click();
  return { saves, booking, state };
}

async function photo(page, colour) {
  const data = await page.evaluate((colour) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1100;
    const ctx = canvas.getContext('2d');
    if (colour) {
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1600, 1100);
    } else {
      const noise = ctx.createImageData(1600, 1100);
      for (let i = 0; i < noise.data.length; i += 65536)
        crypto.getRandomValues(noise.data.subarray(i, i + 65536));
      ctx.putImageData(noise, 0, 0);
    }
    return canvas.toDataURL().split(',')[1];
  }, colour);
  return { name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
});

test('LORD requires compressed proof per positive quantity and shows separate movement and storage outcomes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { saves, booking } = await setup(page, true);
  const modal = page.getByRole('dialog');
  const submit = (name) => modal.getByRole('button', { name, exact: true }).click();
  const file = (i) => modal.getByLabel('Photo for Trolley ' + i);
  const preview = (i) => modal.getByAltText('Trolley ' + i + ' photo preview');
  await submit('Collect');
  await expect(modal.getByRole('alert')).toContainText('Add a photo of Trolley 0');
  expect(saves).toHaveLength(0);
  await file(0).setInputFiles({
    name: 'bad.png',
    mimeType: 'image/png',
    buffer: Buffer.from('invalid'),
  });
  await expect(modal).toContainText('Cannot read this photo');
  const small = await photo(page, 'red');
  await file(0).setInputFiles(small);
  await expect(preview(0)).toBeVisible();
  const original = await preview(0).getAttribute('src');
  const image = await photo(page);
  const chooser = page.waitForEvent('filechooser');
  await submit('Retake');
  await (await chooser).setFiles(image);
  await expect(preview(0)).toBeVisible();
  await expect(preview(0)).not.toHaveAttribute('src', original);
  await submit('Collect');
  await expect(modal.getByRole('alert')).toContainText('Trolley 1');
  await file(1).setInputFiles(small);
  await expect(preview(1)).toBeVisible();
  expect(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await submit('Collect');
  const record = page.locator('.loan-record');
  await expect(record).toContainText('Photos · Pending');
  await expect(record).toContainText('Email · Sent');
  expect(saves[0].proofs.map((p) => p.slot)).toEqual(['slot0', 'slot1']);
  for (const proof of saves[0].proofs) {
    expect(Object.keys(proof).sort()).toEqual(['jpeg', 'slot']);
    expect(proof.jpeg.startsWith('/9j/')).toBe(true);
    expect(Buffer.from(proof.jpeg, 'base64').length).toBeLessThanOrEqual(300 * 1024);
  }
  await record.getByRole('button', { name: 'Return', exact: true }).click();
  await modal.getByRole('spinbutton').last().fill('0');
  await expect(modal.getByText('Take photo')).toHaveCount(2);
  await expect(modal.getByRole('button', { name: 'Take photo' })).toHaveCount(2);
  await modal.getByLabel(/correct trolley in the same orientation/).check();
  await modal.getByLabel('Describe the issue or missing items').fill('Trolley 1 is still in class.');
  await file(0).setInputFiles(small);
  await expect(preview(0)).toBeVisible();
  await submit('Return');
  await expect(modal.getByRole('alert')).toContainText('Trolley 1');
  expect(saves).toHaveLength(1);
  await file(1).setInputFiles(small);
  await expect(preview(1)).toBeVisible();
  await submit('Return');
  await expect(record).toContainText('Photos · Stored');
  await expect(record).toContainText('Trolley 1 × 1');
  expect(saves[1].proofs.map((p) => p.slot)).toEqual(['slot0', 'slot1']);
  expect(saves[1]).toMatchObject({ correctTrolleyDeclaration: true, sameOrientationDeclaration: true, issue: true });
  booking.proofStatus = 'Review';
  booking.notice.email = 'Review';
  await page.goto('/v2/lord/?bookingId=' + id + '&flow=view');
  await expect(record).toContainText('Photos · Review needed');
  await expect(record).toContainText('Email · Review');
  await expect(record.locator('a')).toHaveCount(0);
});

test('disabled proof keeps the existing custody command', async ({ page }) => {
  const { saves, state } = await setup(page, false);
  state.proofEnabled = true;
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('input[type=file]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves[0]).not.toHaveProperty('proofs');
  await page.locator('.loan-record').getByRole('button', { name: 'Return', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Take photo' })).toHaveCount(2);
});

test('proof limit stops a twenty third positive slot before save', async ({ page }) => {
  const { saves } = await setup(page, true, 23);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Collect', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Maximum 22 photos');
  expect(saves).toHaveLength(0);
});
