import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

async function port() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const value = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return value;
}

// Exercise the real photo path without changing the shared no-relay test
// worker. This loopback instance uses its own D1 and DO state. No relay or
// provider is contacted. Only the outbox is exercised.
test('LORD period batch, edit, signed and relief custody survive reload', async ({ page, baseURL }) => {
  test.skip(!baseURL || new URL(baseURL).hostname !== '127.0.0.1', 'Local worker only');
  test.setTimeout(120000);
  const [http, inspector] = await Promise.all([port(), port()]);
  const origin = 'http://127.0.0.1:' + http;
  const state = await mkdtemp(join(tmpdir(), 'lord-parity-'));
  const worker = spawn(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--ip', '127.0.0.1',
    '--port', String(http), '--inspector-port', String(inspector), '--persist-to', state,
    '--var', 'LOCAL_EMAIL:admin@gsps.edu.sg', '--var', 'ADMIN_EMAILS:admin@gsps.edu.sg,second@gsps.edu.sg',
    '--var', 'LORD_SCRIPT_AUDIENCE:local-only', '--var', 'LORD_SCRIPT_EMAIL:test@gsps.edu.sg',
    '--var', 'LORD_WHATSAPP_ENABLED:false', '--var', 'LORD_TELEGRAM_ENABLED:false',
    '--var', 'LORD_EVENING_CLOSE:false',
  ], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { PATH: process.env.PATH, HOME: state, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  let log = '';
  for (const stream of [worker.stdout, worker.stderr])
    stream.on('data', chunk => { log = (log + chunk).slice(-1800); });
  try {
    await expect.poll(async () => {
      if (worker.exitCode !== null) throw Error('Local worker stopped. ' + log);
      try {
        const response = await fetch(origin + '/v2/lord/api/state', { signal: AbortSignal.timeout(2000) });
        return response.ok && (await response.json()).proofEnabled === true;
      } catch { return false; }
    }, { timeout: 45000 }).toBe(true);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const click = (name, root = page) => root.getByRole('button', { name, exact: true }).click();
    const label = name => page.getByLabel(name, { exact: true });
    const dialog = page.getByRole('dialog');
    const placement = () => page.getByLabel(/returned the devices to the correct trolley/i).check();
    const photo = async root => {
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.getContext('2d').fillRect(0, 0, 32, 32);
        return canvas.toDataURL().split(',')[1];
      });
      await root.locator('input[type=file]').setInputFiles({
        name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
      });
      await expect(root.getByText('Ready to submit', { exact: true })).toBeVisible();
    };

    await page.goto(origin + '/v2/overlord/');
    await click('Inventory');
    for (const cart of ['Alpha', 'Beta']) {
      await click('Add asset');
      await label('Asset name').fill(cart + ' tray');
      await label('Cart name (optional)').fill(cart);
      await label('Quantity').fill('10');
      await label('Turnaround periods').fill('1');
      await label('Collection point').fill('Store');
      await click('Save changes', dialog);
      await expect(dialog).toHaveCount(0);
    }
    await page.goto(origin + '/v2/lord/');
    await click('Book Devices Reserve a cart for a class or student group');
    await label('Quantity requested').fill('4');
    await label('Class / TG or activity (public)').fill('Practice group');
    await label('Subject (public)').fill('Science');
    for (const cart of ['Alpha', 'Beta']) {
      await click(cart + ' · 08:00');
      await click(cart + ' · 09:00');
      await expect(label('End')).toHaveValue('09:30');
      await click('Add to batch');
    }
    await click('Confirm batch (2)');
    const mine = page.locator('.loan-record');
    await expect(mine).toHaveCount(2);
    await click('Edit booking', mine.filter({ hasText: 'Beta' }));
    await label('Subject (public)').fill('Mathematics');
    await click('Save booking changes');
    await expect(page.locator('.sheet-grid')).toContainText('Mathematics');
    await page.goto(origin + '/v2/lord/');
    await click('Collect Devices Declare collection against an existing booking');
    await click('Collect', mine.filter({ hasText: 'Alpha' }));
    await photo(dialog);
    await click('Collect', dialog);
    await expect(dialog).toHaveCount(0);
    await click('Home');
    await click('Return Devices Complete a device return declaration');
    await click('Return', mine.filter({ hasText: 'Alpha' }));
    await placement();
    await photo(dialog);
    await click('Return', dialog);
    await expect(dialog).toHaveCount(0);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(origin + '/v2/lord/adhoc');
    await label('Your name').fill('Synthetic Relief');
    await label('Singapore mobile number').fill('81234567');
    await click('Continue');
    const card = page.locator('#details article').filter({ hasText: 'Beta' });
    await expect(card).toContainText('Mathematics');
    await click('Select booking', card);
    const form = page.locator('#details form');
    await expect(form).toContainText('Your relief duty agreement');
    await expect(form.getByRole('checkbox', { name: /WhatsApp/ })).toHaveCount(0);
    await photo(form);
    await click('Confirm collection', form);
    await expect(page.getByRole('heading', { name: 'Collection recorded' })).toBeVisible();
    await click('Pending Return');
    await click('Return Devices', card);
    await placement();
    await photo(form);
    await click('Confirm return', form);
    await expect(page.getByRole('heading', { name: 'Return recorded' })).toBeVisible();
    await page.goto(origin + '/v2/lord/');
    await click('Manage Bookings View or cancel your own bookings');
    await expect(mine.filter({ hasText: 'Returned' })).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    if (worker.pid && worker.exitCode === null) {
      const stopped = once(worker, 'exit');
      process.kill(-worker.pid, 'SIGTERM');
      await stopped;
    }
    await rm(state, { recursive: true, force: true });
  }
});
