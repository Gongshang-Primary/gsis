import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('marked links select one owned booking, with no automatic declaration or cancellation', async ({ page }) => {
  const id = '12345678-1111-4444-8888-123456789012';
  await page.route('https://lord.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://lord.test/');
  for (const [flow, status, own] of [
    ['view', 'Booked', true], ['collect', 'Booked', true], ['collection-response', 'Booked', true],
    ['return', 'Collected', true], ['return-response', 'Collected', true], ['return', 'Booked', true],
    ['collect', 'Booked', false],
  ]) {
    await page.evaluate(async ({ id, flow, status, own }) => {
      history.replaceState(null, '', '/?bookingId=' + id + '&flow=' + flow + '&keep=1');
      const { mount } = await import('./suite-equipment.js');
      window.equipment?.destroy();
      const email = 'owner@example.test';
      const row = {
        id, owner: own ? email : 'other@example.test', status, date: '2027-01-09',
        name: 'Cart one', from: '10:00', to: '11:00', requested: 1,
        items: [{ id: 'item', name: 'Laptop', capacity: 1, out: 1, returned: 0 }],
        notice: { email: 'Queued', whatsapp: 'Accepted' },
      };
      window.saved = 0;
      window.equipment = mount(document.querySelector('main'), {
        module: 'lord', user: { role: 'admin', email },
        data: { bookings: [row, { ...row, id: id.slice(0, -1) + '3', owner: email, name: 'Other cart' }] },
        save() { window.saved++; },
      });
    }, { id, flow, status, own });
    await expect(page).toHaveURL('https://lord.test/?keep=1');
    const list = page.locator('.loan-list');
    await expect(list.locator('article')).toHaveCount(own ? 1 : 0);
    if (own) {
      await expect(list).toContainText('Cart one');
      await expect(list).toContainText('WhatsApp · Accepted');
      await expect(list.getByRole('button', { name: status === 'Booked' ? 'Collect' : 'Return', exact: true })).toBeVisible();
      if (flow === 'return' && status === 'Booked') await expect(list).toContainText('Return is unavailable');
    } else await expect(list).toHaveText('No matching records.');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => window.saved)).toBe(0);
  }
});
