import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { signIn } from '../server/auth.mjs';
import { assetPaths, reliefAsset } from '../server/lord-entry.mjs';

const origin = 'https://school.test';
const entry = origin + '/v2/lord/';
const staff = 'Gongshang teachers';
const guidance = 'Login using your @gsps.edu.sg accounts here';
const relief = 'Ad hoc relief teachers';
const google = 'Choose school account';
const env = {
  GOOGLE_CLIENT_ID: 'synthetic-client',
  ASSETS: {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const name = path === '/lord-adhoc' ? '/lord-adhoc.html' : path;
      const type = name.endsWith('.js')
        ? 'text/javascript'
        : name.endsWith('.css')
          ? 'text/css'
          : 'text/html';
      return new Response(await readFile(new URL('../public' + name, import.meta.url)), {
        headers: { 'Content-Type': type },
      });
    },
  },
};

// Only the Google widget and its response are simulated. Use the original
// sign-in HTML, CSP and relief assets. google-session.mjs covers the real Worker.
const mockGoogle = `
  let options;
  window.google = { accounts: { id: {
    initialize(config) { options = config; },
    renderButton(target) {
      if (options.client_id !== 'synthetic-client' || options.hd !== 'gsps.edu.sg' ||
          !options.nonce || options.auto_select !== false) throw Error('Unexpected school sign-in settings');
      if (!target.getClientRects().length) throw Error('Google button rendered while hidden');
      window.renderCount = (window.renderCount || 0) + 1;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '${google}';
      button.addEventListener('click', event => {
        if (!event.isTrusted) throw Error('Expected a user gesture');
        options.callback({credential:'synthetic-credential'});
      });
      target.append(button);
    }
  } } };
`;

async function fixture(browser, width, mode = 'ready') {
  const page = await browser.newPage({ viewport: { width, height: 711 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(12000);
  const gate = Promise.withResolvers();
  const posts = [],
    errors = [];
  let signedIn = false;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.href === 'https://accounts.google.com/gsi/client') {
      if (mode === 'offline') return route.abort();
      if (mode === 'slow') await gate.promise;
      return route.fulfill({ contentType: 'text/javascript', body: mockGoogle });
    }
    if (url.origin !== origin) return route.abort();
    if (req.method() === 'POST') {
      posts.push([url.pathname, req.postDataJSON()]);
      if (url.pathname !== '/v2/lord/api/login') return route.abort();
      signedIn = true;
      return route.fulfill({ json: { ok: true } });
    }
    const request = new Request(url);
    if (signedIn && url.pathname === '/v2/lord/')
      return route.fulfill({ contentType: 'text/html', body: '<main>Test school account</main>' });
    const resource = assetPaths.get(url.pathname);
    if (!resource && url.pathname !== '/v2/lord/') return route.abort();
    const pageResponse = resource
      ? await reliefAsset(env, request, resource)
      : await signIn(env, 'lord', request);
    return route.fulfill({
      headers: Object.fromEntries(pageResponse.headers),
      body: await pageResponse.text(),
    });
  });
  const url = entry + '?bookingId=12345678-1111-4444-8888-123456789012&flow=return'
    + (mode === 'slow' ? '#details' : '');
  await page.goto(url, { waitUntil: mode === 'slow' ? 'commit' : 'load' });
  return {
    page,
    url,
    posts,
    errors,
    release: gate.resolve,
    teachers: page.getByRole('button', { name: /^Gongshang teachers/ }),
    adhoc: page.getByRole('link', { name: /^Ad hoc relief teachers/ }),
    native: page.getByRole('button', { name: google, exact: true }),
  };
}

async function finish(f, key) {
  const { page, native, posts, url, errors } = f;
  await native.waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.evaluate(() => window.renderCount), 1);
  assert.deepEqual(posts, []);
  if (key) {
    if (!(await native.evaluate((el) => el === document.activeElement))) await page.keyboard.press('Tab');
    assert.equal(await native.evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press(key);
  } else await native.click();
  await page.getByText('Test school account').waitFor();
  assert.equal(page.url(), url);
  assert.match(await page.evaluate(() => localStorage.getItem('gsis-school-v2-session')), /^changed:/);
  assert.deepEqual(posts, [['/v2/lord/api/login', { credential: 'synthetic-credential' }]]);
  assert.deepEqual(errors, []);
}

async function shape(locator) {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect(),
      style = getComputedStyle(el);
    return {
      width: rect.width,
      height: rect.height,
      x: rect.x,
      y: rect.y,
      bottom: rect.bottom,
      radius: parseFloat(style.borderRadius),
      background: style.backgroundColor,
      icons: el.querySelectorAll('svg[aria-hidden=true]').length,
    };
  });
}

test('LORD entry keeps staff sign-in and relief collection separate', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  await t.test('Matching cards at phone, reference screenshot and desktop widths', async () => {
    const { page, teachers, adhoc, errors, posts } = await fixture(browser, 784);
    await page.getByRole('heading', { name: 'Sign in to LORD' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'GSiS', exact: true }).getAttribute('href'), '/');
    assert.equal(await page.locator('a[href="/v2/"]').count(), 0);
    assert.equal(await teachers.count(), 1);
    assert.equal(await adhoc.count(), 1);
    assert.equal(await teachers.locator('strong').textContent(), staff);
    assert.equal(await teachers.locator('small').textContent(), guidance);
    assert.equal(await adhoc.locator('strong').textContent(), relief);
    assert.equal(
      await adhoc.locator('small').textContent(),
      'Collect or return devices booked by staff. Use your name and mobile number. No Google sign in needed.',
    );
    assert.equal(await adhoc.getAttribute('href'), '/v2/lord/adhoc');
    assert.equal(await teachers.getAttribute('aria-controls'), 'googleButton');
    assert.equal(await teachers.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#googleButton').isVisible(), false);
    for (const width of [320, 390, 784, 1280]) {
      await page.setViewportSize({ width, height: 711 });
      const a = await shape(teachers),
        b = await shape(adhoc);
      assert.ok(a.width >= width * 0.4 || a.width >= 300);
      assert.ok(a.height >= 44 && a.x >= 0 && a.x + a.width <= width);
      assert.deepEqual(
        [a.x, a.width, a.height, a.radius, a.background],
        [b.x, b.width, b.height, b.radius, b.background],
      );
      assert.equal(a.background, 'rgb(7, 93, 96)');
      assert.ok(a.radius >= 10 && a.bottom < b.y && b.bottom <= 711);
      assert.deepEqual([a.icons, b.icons], [2, 2]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const title = await teachers.locator('strong').boundingBox();
      const caption = await teachers.locator('small').boundingBox();
      assert.ok(caption.y >= title.y + title.height, 'Staff instructions start below the title');
    }
    assert.deepEqual(posts, []);
    assert.deepEqual(errors, []);
    await page.close();
  });
  await t.test('Clicking the card edge reveals one Google control and keeps the booking link', async () => {
    const f = await fixture(browser, 390);
    const { page, teachers, native } = f;
    for (const [x, expanded] of [
      [10, true],
      [40, false],
      [120, true],
    ]) {
      await teachers.click({ position: { x, y: 20 } });
      assert.equal(await teachers.getAttribute('aria-expanded'), String(expanded));
      assert.equal(await native.isVisible(), expanded);
    }
    await finish(f);
    await page.close();
  });
  await t.test('Keyboard activation before Google loads, followed by school sign-in', async () => {
    const f = await fixture(browser, 320, 'slow');
    const { page, teachers, release } = f;
    try {
      await teachers.waitFor();
      await page.keyboard.press('Tab');
      assert.ok(await page.locator('header a').evaluate(link => link.matches(':focus-visible')));
      await page.keyboard.press('Tab');
      assert.ok(
        await teachers.evaluate(
          (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
        ),
      );
      await page.keyboard.press('Space');
      assert.equal(await teachers.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(f.posts, []);
    } finally {
      release();
    }
    await finish(f, 'Enter');
    await page.close();
  });
  await t.test('Ad hoc keyboard entry still works when Google is unavailable', async () => {
    const { page, adhoc, errors, posts } = await fixture(browser, 390, 'offline');
    assert.match(await page.getByRole('alert').textContent(), /Google sign in could not load/);
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('header a').evaluate(link => link.matches(':focus-visible')));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.ok(
      await adhoc.evaluate(
        (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
      ),
    );
    await page.keyboard.press('Enter');
    await page.waitForURL(entry + 'adhoc');
    await page.getByLabel('Your name').waitFor();
    await page.getByLabel('Singapore mobile number').waitFor();
    assert.deepEqual(posts, []);
    assert.deepEqual(errors, []);
    await page.close();
  });
});

test('The LORD cards do not appear in other sign-in pages', async () => {
  for (const scope of [
    'home',
    'roster',
    'contacts',
    'deploy',
    'layout',
    'overlord',
    'starlord',
    'calendar',
    'venues',
  ]) {
    const html = await (await signIn(env, scope)).text();
    assert.ok(!html.includes(staff) && !html.includes(relief) && !html.includes('lordTeacherEntry'), scope);
    assert.match(html, /<header>.*<a href="\/">GSiS<\/a>/);
    assert.doesNotMatch(html, /staff\s+workspace/i);
    assert.match(html, /<div id="googleButton"><\/div>/);
    assert.match(html, /One sign in covers all V2 modules you can access/);
  }
});

test('LORD access guidance keeps the home link and relief choice', async () => {
  const school = {
    lookupSession: () => ({ role: 'user', email: 'test@gsps.edu.sg', exp: Date.now() / 1000 + 300 }),
    entryRole: () => null,
  };
  const request = new Request(entry, { headers: { Cookie: '__Host-gsis_school_v2=synthetic' } });
  const response = await signIn({ ...env, SCHOOL: { getByName: () => school } }, 'lord', request);
  const html = await response.text();
  assert.match(html, /does not have access/);
  assert.doesNotMatch(html, /staff\s+workspace/i);
  assert.match(html, /href="\/v2\/lord\/adhoc"/);
});
