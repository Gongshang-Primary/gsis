import { test, expect } from '@playwright/test';
test('LORD receipt opens exactly one own booking, and Back returns to Home', async ({ page, baseURL }) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const email = 'user@gsps.edu.sg';
  const id = '12345678-1234-4091-8123-123456789abc';
  const other = '12345678-1234-4091-8123-123456789def';
  const row = {
    id,
    owner: email,
    status: 'Booked',
    name: 'Cart A',
    requested: 1,
    from: '08:00',
    to: '09:00',
    date: '2027-01-08',
  };
  await page.route('**/lord/api/state', (r) =>
    r.fulfill({
      json: {
        user: { email, role: 'admin' },
        revision: 1,
        data: {
          items: [],
          bookings: [
            row,
            { ...row, id: other, name: 'Cart B', owner: 'other@gsps.edu.sg' },
            { ...row, id: '12345678-1234-4091-8123-123456789aaa', name: 'Cart C' },
          ],
        },
      },
    }),
  );
  const records = page.locator('.loan-record');
  const open = (id) => page.goto('/v2/lord/?bookingId=' + id + '&flow=view');
  await open(id);
  await expect(page.getByRole('heading', { name: 'Manage Bookings' })).toBeVisible();
  await expect(records).toHaveCount(1);
  await expect(records).toContainText('Cart A');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Manage Bookings' })).toBeVisible();
  await open(other);
  await expect(page.getByText('No matching records.')).toBeVisible();
  await expect(records).toHaveCount(0);
  await page.getByRole('searchbox').fill('');
  await expect(records).toHaveCount(2);
  await expect(page.locator('body')).not.toContainText('Cart B');
});
