import { test, expect } from '@playwright/test';
test('V2 landing page and nine destinations', async ({ page, baseURL }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/v2/');
  await expect(page.locator('header a', { hasText: 'GSiS' })).toHaveAttribute('href', '/');
  await expect(page.locator('html')).not.toContainText(/staff\s+workspace/i);
  await expect(page.locator('main a')).toHaveCount(9);
  await expect(page.locator('main a[target="_blank"][rel~="noopener"]')).toHaveCount(9);
  const [opened] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('main a[href="/v2/roster/"]').click(),
  ]);
  await expect(opened.locator('header h1 a')).toHaveAttribute('href', '/');
  await expect(opened.locator('#rosterHome')).toHaveText('Roster');
  expect(await opened.evaluate(() => window.opener === null)).toBe(true);
  await expect(page).toHaveURL(new URL('/v2/', baseURL).href);
  await opened.close();
  await expect(page.locator('main a .icon svg')).toHaveCount(8);
  await expect(page.locator('main .calendar img')).toHaveJSProperty('naturalWidth', 961);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const link of await page
    .locator('main a')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))) {
    await page.goto(link);
    if (link === '/v2/starlord/') {
      await expect(page.locator('#activeGrid')).not.toBeEmpty();
      await expect(page.locator('.product-name')).toHaveText('STARLORD');
      await expect(page.getByRole('button', { name: 'Users' })).toHaveCount(0);
      await page.goto(link + '?manage=1');
    }
    await expect(page.locator('html')).not.toContainText(/staff\s+workspace/i);
    if (!['/v2/lord/', '/v2/overlord/'].includes(link))
      await expect(page.locator('header a').filter({ hasText: /^GSiS$/ }).first()).toHaveAttribute('href', '/');
    if (!link.startsWith('/v2/')) {
      await expect(page.locator('header')).toBeVisible();
      continue;
    }
    if (link === '/v2/layout/') {
      // With a published plan the campus map opens first. A fresh school
      // opens the 3D viewer directly, with text inside the child document.
      const viewer = page.getByRole('button', {name:'3D',exact:true});
      const map = page.getByRole('button', {name:'Campus map',exact:true});
      await expect(viewer).toBeVisible();
      if (await map.getAttribute('aria-pressed') === 'true') {
        await expect(page.locator('#content .layout-viewport svg').first()).toBeVisible();
        await viewer.click();
      }
      await expect(viewer).toHaveAttribute('aria-pressed','true');
      await expect(page.locator('#content iframe[title="School campus in 3D"]')).toBeVisible();
    } else await expect(page.locator('#content'), 'Loaded ' + link).not.toBeEmpty({ timeout: 3500 });
    await page.getByRole('button', { name: 'Users', exact: true }).click();
    await expect(page.getByText('admin@gsps.edu.sg', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('second@gsps.edu.sg', { exact: true }).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});
test('equipment inventory, request, collection and return with restricted signage', async ({
  page,
  baseURL,
}) => {
  const get = async (app) => (await page.request.get('/v2/' + app + '/api/state')).json();
  const post = async (app, data, revision, expected = 200) => {
    const res = await page.request.post('/v2/' + app + '/api/save', {
      headers: { Origin: new URL(baseURL).origin },
      data: { data, revision, expectedActor: 'admin@gsps.edu.sg' },
    });
    expect(res.status(), await res.text()).toBe(expected);
    return res.json();
  };
  let r = await get('overlord');
  for (const name of ['Tablet A', 'Tablet B'])
    r = await post(
      'overlord',
      {
        action: 'item',
        name,
        cart: 'Lab',
        capacity: 20,
        enabled: true,
        location: 'Store',
        buffer: 10,
      },
      r.revision,
    );
  const getToday = async () => (await (await page.request.get('/v2/starlord/api/board')).json()).date;
  const b = {
    action: 'book',
    item: r.data.items.find((i) => i.name === 'Tablet A').id,
    requested: 12,
    from: '08:00',
    to: '10:00',
    date: await getToday(),
    notes: 'Private',
  };
  r = await post('lord', b, r.revision);
  await post('lord', b, r.revision - 1, 409);
  await post('lord', { ...b, from: '10:05', to: '11:00' }, r.revision, 400);
  const [a, c] = r.data.items.filter((i) => i.cart === 'Lab').map((i) => i.id),
    id = r.data.bookings.find((b) => b.name === 'Lab').id;
  await post('lord', { action: 'collect', id, [a]: 11, [c]: 2 }, r.revision, 400);
  r = await post('lord', { action: 'collect', id, [a]: 10, [c]: 2 }, r.revision);
  const placement = { correctTrolleyDeclaration: true, sameOrientationDeclaration: true };
  await post('lord', { action: 'return', id, [a]: 10, [c]: 2 }, r.revision, 400);
  await post('lord', { action: 'return', id, [a]: 10, [c]: 1, ...placement }, r.revision, 400);
  r = await post('lord', { action: 'return', id, [a]: 10, [c]: 1, ...placement, issue: true, issueNotes: 'One tablet pending' }, r.revision);
  expect(r.data.bookings.find((b) => b.name === 'Lab').status).toBe('Collected');
  const display = await get('starlord');
  expect(display.data.bookings.find((b) => b.resource === 'Lab').resource).toBe('Lab');
  expect(display.data.bookings.find((b) => b.resource === 'Lab').owner).toBeUndefined();
  expect(JSON.stringify(display.data)).not.toContain('Private');
  r = await post('overlord', { action: 'return', id, [a]: 0, [c]: 1, ...placement }, r.revision);
  expect(r.data.bookings.find((b) => b.name === 'Lab').status).toBe('Returned');
});

test('Deploy and Calendar home links have independent phone touch targets and keep desktop alignment', async ({ browser, baseURL }) => {
  const page = await browser.newPage({baseURL, hasTouch:true});
  try {
    for (const path of ['/deploy/', '/v2/calendar/']) {
      await page.goto(path);
      await page.locator('#menu').waitFor();
      await expect(page.locator('#account')).toBeEnabled();
      const home = page.locator('header').getByRole('link', {name:'GSiS',exact:true});
      for (const width of [1280,360,320]) {
        await page.setViewportSize({width,height:720});
        const size = await home.evaluate(link => {
          const rect = link.getBoundingClientRect();
          const crumbs = link.closest('.crumbs').getBoundingClientRect();
          const left = document.querySelector('#menu').getBoundingClientRect().right;
          const right = document.querySelector('#account').getBoundingClientRect().left;
          return {
            width:rect.width, height:rect.height,
            offset:Math.abs((rect.top + rect.bottom - crumbs.top - crumbs.bottom) / 2),
            clear:rect.left >= left && rect.right <= right && crumbs.right <= innerWidth,
          };
        });
        expect(size.clear).toBe(true);
        expect(size.offset).toBeLessThan(2);
        if (width <= 360) expect(Math.min(size.width,size.height)).toBeGreaterThanOrEqual(44);
      }
      await home.tap({position:{x:3,y:3}});
      await expect(page).toHaveURL(new URL('/',baseURL).href);
    }
  } finally {
    await page.close();
  }
});

test('Module home links stay clear of adjacent controls on small phones', async ({browser, baseURL}) => {
  const page = await browser.newPage({baseURL, hasTouch:true});
  try {
    // Public STARLORD is full screen signage. Its management view has navigation.
    for (const path of ['/contacts/', '/v2/roster/', '/v2/venues/', '/v2/layout/',
      '/v2/starlord/?manage=1', '/v2/lord/', '/v2/overlord/']) {
      await page.goto(path);
      await page.locator(path === '/contacts/' ? '#account:visible' : '#content:not(:empty)').waitFor();
      const home = page.locator('header a[href="/"]:visible');
      for (const width of [1280,360,320]) {
        await page.setViewportSize({width,height:720});
        const target = await home.evaluate(link => {
          const rect = link.getBoundingClientRect();
          const clear = [rect.left+3, rect.right-3].every(x =>
            [rect.top+3, rect.bottom-3].every(y => link.contains(document.elementFromPoint(x,y))));
          return { clear, size: Math.min(rect.width,rect.height), right:link.closest('header').getBoundingClientRect().right };
        });
        expect(target.clear, path + ' at ' + width).toBe(true);
        expect(target.right, path).toBeLessThanOrEqual(width);
        if (width <= 360) expect(target.size, path).toBeGreaterThanOrEqual(44);
      }
      await home.tap({position:{x:3,y:3}});
      await expect(page).toHaveURL(new URL('/',baseURL).href);
    }
  } finally {
    await page.close();
  }
});

test('Venues at double text keeps the full GSiS label separate from sign out', async ({page}) => {
  await page.goto('/v2/venues/');
  await page.locator('.venue-board').waitFor();
  await page.addStyleTag({ content:'header .crumbs > a, header #account { font: bold 26px "DejaVu Sans", sans-serif }' });
  for (const width of [320,360]) {
    await page.setViewportSize({width,height:720});
    const edges = await page.locator('header a[href="/"]').evaluate(link => {
      const label = document.createRange();
      label.selectNodeContents(link);
      return {
        text:label.getBoundingClientRect().right,
        target:link.getBoundingClientRect().right,
        account:document.querySelector('#account').getBoundingClientRect().left,
        header:link.closest('header').scrollWidth,
      };
    });
    expect(edges.text).toBeLessThanOrEqual(edges.target + 1);
    expect(edges.target).toBeLessThan(edges.account);
    expect(edges.header).toBeLessThanOrEqual(width);
  }
});
