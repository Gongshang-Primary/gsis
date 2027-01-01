import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const origin = 'https://roster.test';
const pageURL = origin + '/v2/roster/?date=2099-01-12#Report';
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
const general = (page) => page.getByLabel('General note for this absence', { exact: true });
const detail = (page) => page.locator('[data-reason-detail]');
const review = (page) => click(page, "I'm not available during the above selected periods");

async function setup(t, options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  const state = {
    user: { email: 'teacher@gsps.edu.sg', role: 'admin' },
    brief: true,
    revision: 14,
    periodStarts: { 1: '08:00', 2: '08:30' },
    data: { days: {}, absenceCalendar: [] },
    ...options,
  };
  const fixture = { state, requests: [], prompts: [], accept: true };
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (dialog) => {
    fixture.prompts.push(dialog.message());
    if (fixture.accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.addInitScript(() => {
    delete window.WebSocket;
  });
  await page.route('**/*', async (route) => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    const send = (json) => route.fulfill({ json });
    if (pathname === '/v2/') return route.fulfill({ contentType: 'text/html', body: 'Signed out' });
    if (pathname.includes('/api/')) {
      const action = pathname.split('/').at(-1);
      const body = route.request().postDataJSON();
      fixture.requests.push({ action, body });
      if (action === 'start') return send(state);
      if (action === 'state') {
        fixture.started?.resolve();
        if (fixture.wait) await fixture.wait.promise;
        return send({ ...state, brief: false });
      }
      if (action === 'session') return send({ enabled: true, ...state.user });
      if (action === 'arrangements') return send(fixture.preview || { lessons: [], colleagues: [] });
      if (action === 'report') {
        if (fixture.refusal)
          return route.fulfill({ status: fixture.refusal, json: { error: 'Save interrupted' } });
        state.revision++;
        return send({ applied: state.revision, revision: state.revision, rows: [] });
      }
      if (action === 'logout') return send({});
      return route.abort();
    }
    const name = pathname === '/v2/roster/' ? 'roster.html' : pathname.split('/').at(-1);
    const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' }[
      name.split('.').at(-1)
    ];
    if (!type) return route.abort();
    const body = await readFile(new URL('../public/' + name, import.meta.url));
    return route.fulfill({ contentType: type, body });
  });
  await page.goto(pageURL);
  if (state.periodStarts) await page.locator('[data-period="1"]').click();
  else await page.locator('[data-absence-form]').waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return { page, fixture };
}

test('Typing in the instruction panel cancels slow navigation after an earlier discard was accepted', async (t) => {
  const { page, fixture } = await setup(t);
  await review(page);
  await general(page).fill('First note');
  fixture.started = Promise.withResolvers();
  fixture.wait = Promise.withResolvers();
  await click(page, 'Manage my absences');
  await Promise.race([
    fixture.started.promise,
    new Promise((_, reject) => setTimeout(() => reject(Error('Navigation did not start.')), 10000).unref()),
  ]);
  await general(page).fill('Still editing');
  const response = page.waitForResponse((r) => r.url().endsWith('/api/state'));
  fixture.wait.resolve();
  await (await response).finished();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await general(page).count(), 1);
  assert.equal(await general(page).inputValue(), 'Still editing');
  assert.equal(fixture.prompts.length, 1);
  assert.equal(page.url(), pageURL);
  assert.equal(
    fixture.requests.some((r) => r.action === 'report'),
    false,
  );
});

const protectedDraft = (page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
const receipt = (page) => page.evaluate(() => sessionStorage.getItem('gsis.roster.unconfirmed'));
const reportCalls = (fixture) => fixture.requests.filter((r) => r.action === 'report');

test('Unsaved review alone protects Back, Users and sign out, then an explicit discard leaves no draft', async (t) => {
  const { page, fixture } = await setup(t, { periodStarts: null });
  assert.equal(await protectedDraft(page), false);
  await review(page);
  assert.equal(await protectedDraft(page), false);
  await general(page).fill('Private review');
  assert.equal(await protectedDraft(page), true);
  fixture.accept = false;
  await click(page, 'Users');
  await click(page, 'Sign out');
  assert.equal(
    fixture.requests.some((r) => r.action === 'logout' || r.action === 'state'),
    false,
  );
  await page.evaluate(() => {
    history.pushState(null, '', '#Mine');
    history.pushState(null, '', '#Report');
    history.back();
  });
  await page.waitForFunction(() => location.hash === '#Report');
  assert.equal(await general(page).inputValue(), 'Private review');
  assert.equal(fixture.prompts.length, 3);
  fixture.accept = true;
  await click(page, 'Manage my absences');
  await page.getByRole('heading', { name: 'Manage my absences' }).waitFor();
  assert.equal(await protectedDraft(page), false);
  await click(page, 'Report Absence');
  await review(page);
  assert.equal(await general(page).inputValue(), '');
  assert.equal(reportCalls(fixture).length, 0);
});

test('Changing the report date retains periods without prompting and clears private fields outside duty scope', async (t) => {
  const actor = 'teacher@gsps.edu.sg';
  const { page, fixture } = await setup(t, {
    user: { email: actor, role: 'user' },
    data: { days: {}, absenceCalendar: [], onDuty: { '2099-01-12': [actor] } },
  });
  const alias = page.getByLabel('School alias or @gsps.edu.sg email');
  await alias.fill('other@gsps.edu.sg');
  await detail(page).fill('Private reason');
  await review(page);
  await general(page).fill('Only on duty');
  const start = page.getByLabel('Start date', { exact: true });
  await start.fill('2099-01-13');
  await page.waitForFunction(() => location.search.includes('2099-01-13'));
  assert.equal(await alias.isEditable(), false);
  assert.equal(await alias.inputValue(), 'teacher');
  assert.equal(await detail(page).inputValue(), '');
  assert.equal(await page.locator('[data-period="1"]').getAttribute('aria-pressed'), 'true');
  await start.fill('2099-01-12');
  await page.waitForFunction(() => location.search.includes('2099-01-12'));
  assert.equal(await alias.inputValue(), 'teacher');
  await alias.fill('other@gsps.edu.sg');
  await review(page);
  assert.equal(await general(page).inputValue(), '');
  assert.deepEqual(fixture.prompts, []);
  assert.equal(await protectedDraft(page), true);
  assert.equal(reportCalls(fixture).length, 0);
});

test('Uncertain response retains only a reference across reload, never resubmits and asks before leaving', async (t) => {
  const { page, fixture } = await setup(t);
  fixture.refusal = 503;
  await detail(page).fill('Private reason');
  await review(page);
  await general(page).fill('Private review');
  await click(page, 'Submit absence');
  await page.getByRole('button', { name: 'Retry same report' }).waitFor();
  const key = reportCalls(fixture)[0].body.requestId;
  assert.equal(await receipt(page), key);
  fixture.accept = false;
  await click(page, 'Manage my absences');
  assert.match(fixture.prompts.at(-1), /unconfirmed report/);
  assert.equal(await page.getByRole('button', { name: 'Retry same report' }).count(), 1);
  fixture.accept = true;
  await page.reload();
  await page.getByRole('button', { name: 'Check last save' }).waitFor();
  assert.equal(await receipt(page), key);
  assert.equal(await detail(page).inputValue(), '');
  assert.equal(await protectedDraft(page), false);
  assert.equal(reportCalls(fixture).length, 1);
  const stored = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]));
  assert.doesNotMatch(stored, /Private|@gsps/);
});

test('A refused report stays editable and a confirmed save leaves no discard prompt or pending receipt', async (t) => {
  const { page, fixture } = await setup(t);
  fixture.refusal = 413;
  await review(page);
  await general(page).fill('Private review');
  await click(page, 'Submit absence');
  await page.getByText('Save interrupted', { exact: true }).first().waitFor();
  assert.equal(await general(page).inputValue(), 'Private review');
  assert.equal(await protectedDraft(page), true);
  assert.equal(await receipt(page), null);
  fixture.refusal = 0;
  await general(page).fill('Revised');
  await click(page, 'Submit absence');
  await page.waitForFunction(() => !document.querySelector('[data-report-editing]'));
  assert.equal(await receipt(page), null);
  assert.equal(await protectedDraft(page), false);
  await click(page, 'Manage my absences');
  await page.getByRole('heading', { name: 'Manage my absences' }).waitFor();
  assert.deepEqual(fixture.prompts, []);
  assert.equal(reportCalls(fixture).length, 2);
});

test('Sign out clears an abandoned review without a second unload prompt or a report', async (t) => {
  const { page, fixture } = await setup(t);
  await review(page);
  await general(page).fill('Private review');
  await click(page, 'Sign out');
  await page.waitForURL(origin + '/v2/');
  assert.equal(fixture.prompts.length, 1);
  assert.equal(fixture.requests.filter((r) => r.action === 'logout').length, 1);
  assert.equal(reportCalls(fixture).length, 0);
  assert.equal(await receipt(page), null);
  assert.doesNotMatch(await page.locator('body').innerText(), /Private review/);
});

test('Pressing Refresh offline protects unsaved text. Ending the session then revokes it', async (t) => {
  const { page, fixture } = await setup(t, { periodStarts: null });
  await review(page);
  await general(page).fill('Private offline draft');
  await page.context().setOffline(true);
  fixture.accept = false;
  await click(page, 'Refresh');
  await page.waitForFunction(
    () => document.querySelector('.report-review textarea')?.value === 'Private offline draft',
  );
  assert.equal(fixture.prompts.length, 1);
  assert.equal(await general(page).inputValue(), 'Private offline draft');
  await page.evaluate(() => window.dispatchEvent(new Event('gsis-session-ended')));
  assert.equal(await general(page).count(), 0);
  assert.equal(await protectedDraft(page), false);
  assert.equal(reportCalls(fixture).length, 0);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])), /Private/);
});

test('No instructions is a user choice even without any teaching text or period controls', async (t) => {
  const { page, fixture } = await setup(t, { periodStarts: null });
  await review(page);
  assert.equal(await protectedDraft(page), false);
  await click(page, 'No relief instructions');
  assert.equal(await protectedDraft(page), true);
  fixture.accept = false;
  await click(page, 'Sign out');
  assert.equal(fixture.prompts.length, 1);
  assert.equal(
    await page.getByRole('button', { name: 'No relief instructions' }).getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    fixture.requests.some((r) => r.action === 'logout' || r.action === 'report'),
    false,
  );
});

test('Kept colleague choices cancel a delayed transition and revocation closes the availability dialog', async (t) => {
  const { page, fixture } = await setup(t);
  fixture.preview = {
    lessons: [{ id: 'form', period: 1, subject: 'Form', className: '3A', venue: 'Hall' }],
    colleagues: [{ id: 'tim', name: 'Tim', lessons: [], available: [1], combine: [] }],
  };
  await review(page);
  await page.getByLabel(/Instructions for P1/).fill('A private instruction');
  await click(page, 'Own arrangements');
  await click(page, 'P1 · Form · 3A · Hall');
  await click(page, 'Cover by Tim · P1');
  fixture.started = Promise.withResolvers();
  fixture.wait = Promise.withResolvers();
  await page.evaluate(() => (location.hash = 'Mine'));
  await Promise.race([
    fixture.started.promise,
    new Promise((_, reject) => setTimeout(() => reject(Error('Navigation did not start.')), 10000).unref()),
  ]);
  await click(page, 'Keep arrangements');
  const response = page.waitForResponse((r) => r.url().endsWith('/api/state'));
  fixture.wait.resolve();
  await (await response).finished();
  await page.waitForFunction(() => location.hash === '#Report');
  assert.match(await page.locator('.review-summary').innerText(), /Tim/);
  assert.equal(await page.getByLabel(/Instructions for P1/).inputValue(), 'A private instruction');
  assert.equal(await protectedDraft(page), true);
  await click(page, 'Own arrangements');
  await page.evaluate(() => window.dispatchEvent(new Event('gsis-session-ended')));
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-absence-form]').count(), 0);
  assert.equal(reportCalls(fixture).length, 0);
});

test('An account change during a cancelled load revokes the form before the next account opens', async (t) => {
  const { page, fixture } = await setup(t);
  await review(page);
  await general(page).fill('Private instruction');
  fixture.started = Promise.withResolvers();
  fixture.wait = Promise.withResolvers();
  await click(page, 'Manage my absences');
  await Promise.race([
    fixture.started.promise,
    new Promise((_, reject) => setTimeout(() => reject(Error('Navigation did not start.')), 10000).unref()),
  ]);
  await general(page).fill('Private instruction revised');
  fixture.state.user = { email: 'next@gsps.edu.sg', role: 'user' };
  fixture.wait.resolve();
  await page.waitForFunction(() => document.querySelector('#account')?.textContent === 'next@gsps.edu.sg');
  await page.locator('[data-absence-form]').waitFor();
  assert.equal(await general(page).count(), 0);
  assert.equal(await protectedDraft(page), false);
  assert.equal(fixture.prompts.length, 1);
  assert.equal(reportCalls(fixture).length, 0);
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])),
    /Private|teacher@/,
  );
});
