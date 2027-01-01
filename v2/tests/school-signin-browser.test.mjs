import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signIn } from '../server/auth.mjs';

// Keep GIS offline. The signed credential and server session checks run separately
// in google-session.mjs against the bundled Worker and local D1.
test('Workspace sign in, cross module navigation, deep links and mobile sign out', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 350, height: 750 } });
  page.setDefaultTimeout(5000);
  const errors = [],
    origin = 'https://school.test';
  page.on('pageerror', (error) => errors.push(error.message));
  const env = { GOOGLE_CLIENT_ID: 'local-test' };
  let email = '';
  const calls = [];
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname;
    if (url.href === 'https://accounts.google.com/gsi/client')
      return route.fulfill({
        contentType: 'text/javascript',
        body: "let finishGoogle;window.google={accounts:{id:{initialize:options=>finishGoogle=options.callback,renderButton:target=>{let b=document.createElement('button');b.textContent='Choose test account';b.onclick=()=>finishGoogle({credential:'test'});target.appendChild(b)}}}};",
      });
    if (url.origin !== origin) return route.abort();
    if (p === '/' || p === '/v2/')
      return route.fulfill({
        contentType: 'text/html',
        body: await readFile(new URL('../public/home.html', import.meta.url)),
      });
    if (p === '/v2/gsps-calendar-logo.png')
      return route.fulfill({
        contentType: 'image/png',
        body: await readFile(new URL('../public/gsps-calendar-logo.png', import.meta.url)),
      });
    if (p === '/v2/home.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: await readFile(new URL('../public/home.js', import.meta.url)),
      });
    if (p === '/v2/api/session') return route.fulfill({ json: { enabled: true, email } });
    if (p.endsWith('/api/logout') || p.endsWith('/api/login')) {
      calls.push([p, req.method(), req.postDataJSON()]);
      email = p.endsWith('/logout') ? '' : 'firstname.secondname.lastname@gsps.edu.sg';
      return route.fulfill({ json: { ok: true } });
    }
    if (p.startsWith('/v2/manual/')) {
      const file = p.slice('/v2/manual/'.length) || 'index.html';
      if (file === 'image-set.js')
        return route.fulfill({contentType:'text/javascript',body:'export const installed=["workspace.webp"]'});
      if (file === 'images/workspace.webp')
        return route.fulfill({contentType:'image/png',body:await readFile(new URL('../public/roster-logo.png',import.meta.url))});
      if (!/^[a-z-]+\.(html|js|css)$/.test(file)) {
        errors.push('Unexpected manual request: ' + file);
        return route.abort();
      }
      const contentType = {html:'text/html',js:'text/javascript',css:'text/css'}[file.split('.').pop()];
      return route.fulfill({contentType, body:await readFile(new URL('../public/manual/' + file,import.meta.url))});
    }
    if ((p === '/v2/signin' || p === '/v2/starlord/signin' || p === '/v2/roster/') && !email) {
      const screen = await signIn(env, p === '/v2/signin' ? 'home' : p.split('/')[2]);
      return route.fulfill({ headers: Object.fromEntries(screen.headers), body: await screen.text() });
    }
    return route.fulfill({ contentType: 'text/html', body: '<main>Module</main>' });
  });
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'School sign in' }).click();
  await page.getByRole('button', { name: 'Choose test account' }).click();
  await page.waitForURL(origin + '/v2/');
  await page.getByText('firstname.secondname.lastname@gsps.edu.sg').waitFor();
  assert.equal(await page.locator('main a').count(), 9);
  const guideLink = page.getByRole('link', { name: 'User manual' });
  assert.equal(await guideLink.getAttribute('href'), '/v2/manual/');
  assert.equal(await guideLink.getAttribute('target'), '_blank');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Sign out of V2' }).click();
  await page.getByRole('link', { name: 'School sign in' }).waitFor();
  await guideLink.waitFor();
  await page.goto(origin + '/v2/manual/#deploy/ip');
  await page.getByRole('heading', {name:'Assign teachers to classes and teaching groups'}).waitFor();
  assert.equal(page.url(), origin + '/v2/manual/#deploy/ip');
  assert.equal(email, '');
  await page.goto(origin + '/v2/manual/#home/workspace');
  await page.getByRole('button',{name:/Enlarge screenshot/}).click();
  await page.getByRole('dialog').locator('img').evaluate(img=>img.decode());
  assert.equal(email, '');
  await page.goto(origin + '/v2/roster/?date=2030-05-01&publication=watch#today');
  await page.getByRole('button', { name: 'Choose test account' }).click();
  await page.getByText('Module').waitFor();
  assert.equal(page.url(), origin + '/v2/roster/?date=2030-05-01&publication=watch#today');
  email = '';
  await page.goto(origin + '/v2/starlord/signin');
  await page.getByRole('button', { name: 'Choose test account' }).click();
  await page.waitForURL(origin + '/v2/starlord/?manage=1');
  assert.deepEqual(calls, [
    ['/v2/api/login', 'POST', { credential: 'test' }],
    ['/v2/api/logout', 'POST', {}],
    ['/v2/roster/api/login', 'POST', { credential: 'test' }],
    ['/v2/starlord/api/login', 'POST', { credential: 'test' }],
  ]);
  assert.deepEqual(errors, []);
});

test('Protected tabs clear on workspace logout, account switch, role removal and a 401 response', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const ctx = await browser.newContext();
  const root = 'https://school.test';
  const caller = await ctx.newPage(),
    viewer = await ctx.newPage();
  viewer.setDefaultTimeout(4000);
  const file = async (name) => readFile(new URL('../public/' + name, import.meta.url));
  const user = { email: 'example@gsps.edu.sg', role: 'admin' };
  let authorised = true;
  let current = user;
  const errors = [];
  viewer.on('pageerror', (e) => errors.push(e.message));
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    if (url.origin !== root) return route.abort();
    if (path === '/v2/api/session') return route.fulfill({ json: { enabled: true, ...current } });
    if (path === '/v2/api/logout') {
      authorised = false;
      current = null;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/v2/') return route.fulfill({ contentType: 'text/html', body: await file('home.html') });
    if (path === '/v2/home.js')
      return route.fulfill({ contentType: 'text/javascript', body: await file('home.js') });
    if (path === '/v2/venues/')
      return route.fulfill({
        contentType: 'text/html',
        body: authorised ? await file('suite.html') : 'Signed out',
      });
    if (path === '/v2/venues/api/state') return route.fulfill({ json: { user, data: {} } });
    if (path === '/v2/venues/api/save') {
      authorised = false;
      return route.fulfill({ status: 401, json: { error: 'Expired' } });
    }
    if (path === '/v2/venues/suite-venues.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: "export function mount(root,ctx){root.textContent='Private timetable'; window.trySave=()=>ctx.save({}).catch(()=>{});}",
      });
    if (path.startsWith('/v2/venues/') && path.endsWith('.js'))
      return route.fulfill({ contentType: 'text/javascript', body: await file(path.split('/').at(-1)) });
    return route.fulfill({ status: 204 });
  });
  async function display() {
    current = user;
    authorised = true;
    await viewer.goto(root + '/v2/venues/');
    await viewer.getByText('Private timetable').waitFor();
  }
  async function cleared() {
    await viewer.getByText('Signed out').waitFor();
    assert.doesNotMatch(await viewer.textContent('body'), /Private timetable|gsps.edu.sg/);
  }
  await display();
  await caller.goto(root + '/v2/');
  await caller.getByRole('button', { name: 'Sign out of V2' }).click();
  await cleared();
  await display();
  current = { ...user, email: 'other@gsps.edu.sg' };
  authorised = false;
  await caller.evaluate(() =>
    localStorage.setItem('gsis-school-v2-session', 'changed:' + crypto.randomUUID()),
  );
  await cleared();
  await display();
  current = { email: '', role: '' };
  authorised = false;
  await viewer.evaluate(() => window.dispatchEvent(new Event('online')));
  await cleared();
  await display();
  await viewer.evaluate(() => window.trySave());
  await cleared();
  assert.deepEqual(errors, []);
});

test('Signed out GSiS header offers a full phone target on both sign in layouts', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({hasTouch:true});
  const origin = 'https://school.test';
  await page.route('**/*', async route => {
    const {origin:site,pathname} = new URL(route.request().url());
    if (site !== origin) return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',body:'Home'});
    if (pathname === '/v2/roster-classic.css') return route.fulfill({
      contentType:'text/css',body:await readFile(new URL('../public/roster-classic.css',import.meta.url)),
    });
    const app = pathname.split('/')[2];
    if (!['venues','roster'].includes(app)) return route.abort();
    const screen = await signIn({GOOGLE_CLIENT_ID:'local-test'}, app);
    return route.fulfill({headers:Object.fromEntries(screen.headers), body:await screen.text()});
  });
  for (const app of ['venues','roster']) {
    await page.goto(origin + '/v2/' + app + '/');
    const home = page.locator('header a[href="/"]');
    for (const width of [360,320]) {
      await page.setViewportSize({width,height:680});
      const rect = await home.boundingBox();
      assert.ok(rect.width >= 44 && rect.height >= 44, app);
      assert.equal(await page.locator('header').evaluate(n=>n.scrollWidth<=innerWidth),true);
    }
    await home.tap({position:{x:3,y:3}});
    await page.waitForURL(origin + '/');
  }
});
