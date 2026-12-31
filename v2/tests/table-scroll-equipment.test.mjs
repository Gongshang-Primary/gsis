import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { stapler43 } from '../scripts/build-stapler.mjs';

// The cart grids are CSS layouts and the downloaded planner has its own source.
// Exercise their actual controls without a school session or a booking write.
async function check(page, selector, pinned) {
  const host = page.locator(selector);
  const bar = host.locator(':scope > .sheet-scroll-top');
  await bar.press('End');
  await host.evaluate(node => {
    window.scrollBy(0, node.getBoundingClientRect().top + 135);
    node.scrollTop = node.scrollHeight / 3;
  });
  const state = await host.evaluate(async (node, cell) => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const track = node.querySelector(':scope > .sheet-scroll-top');
    const header = node.querySelector('.sheet-scroll-header');
    const menu = document.querySelector('.app-header');
    const edge = Math.max(menu?.getBoundingClientRect().bottom || 0, node.getBoundingClientRect().top + node.clientTop);
    return {
      offset: node.scrollLeft,
      bar: track.scrollLeft,
      atEnd: node.scrollWidth - node.clientWidth - node.scrollLeft,
      top: track.getBoundingClientRect().top - edge,
      gap: header.getBoundingClientRect().top - track.getBoundingClientRect().bottom,
      frozen: header.querySelector(cell).getBoundingClientRect().left - node.getBoundingClientRect().left - node.clientLeft,
    };
  }, pinned);
  assert.ok(state.offset > 0);
  assert.equal(state.offset, state.bar);
  for (const key of ['atEnd','top','gap','frozen']) assert.ok(Math.abs(state[key]) < 2, JSON.stringify(state));
  await bar.press('Home');
  assert.equal(await host.evaluate(node => node.scrollLeft), 0);
}

test('Cart booking, the movement dashboard and the offline timetable keep their top scroll controls', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 690 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://school.test' || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html>
      <link rel="stylesheet" href="base.css"><link rel="stylesheet" href="table.css">
      <link rel="stylesheet" href="suite.css"><main id="content"></main>
      <script type="module">
        import {mount} from './suite-equipment.js';
        const items = Array.from({length: 30}, (_, i) => ({
          id: 'c'+i, name: 'Cart '+i, capacity: 1, enabled: true, location: 'Store', buffer: 0
        }));
        mount(document.querySelector('main'), {
          module: location.search.slice(1), data: {items, bookings: []}, user: {role: 'admin', email: 'teacher@example.test'}
        });
      </script>` });
    if (!/^\/[\w.-]+\.(js|css|webp)$/.test(url.pathname)) return route.abort();
    return route.fulfill({
      contentType: url.pathname.endsWith('js') ? 'text/javascript' : url.pathname.endsWith('css') ? 'text/css' : 'image/webp',
      body: await readFile(new URL('../public' + url.pathname, import.meta.url)),
    });
  });
  await page.goto('https://school.test/?lord');
  await page.getByRole('button', { name: /Book Devices/ }).first().click();
  await check(page, '.resource-timetable-wrap', '.resource-name');
  await page.locator('.timetable-cell').first().click();
  assert.equal(await page.locator('.resource-timetable-wrap > .sheet-scroll-top').count(), 1);
  await page.goto('https://school.test/?overlord');
  await page.getByRole('button', { name: 'Expand' }).click();
  await page.getByLabel('Filter timeline').fill('Cart 1');
  await check(page, '.timeline-panel .panel-body', '.corner');
  const offline = await browser.newPage({ offline: true, viewport: { width: 1280, height: 780 } });
  offline.setDefaultTimeout(10000);
  offline.on('pageerror', e => errors.push(e.message));
  await offline.setContent(await stapler43());
  await offline.fill('#eventName', 'Test plan');
  await offline.fill('#blankDate', '2027-01-04');
  await offline.fill('#blankPeriods', '17');
  await offline.click('#startBlank');
  for (let i = 1; i <= 4; i++) {
    await offline.fill('#newTeacherName', 'Teacher ' + i);
    await offline.click('#addTeacherBtn');
  }
  await check(offline, '#teacherGrid', '.stickyName');
  assert.deepEqual(errors, []);
});
