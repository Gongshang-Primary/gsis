import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, view } from '../server/suite-roster.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

const user = (name, role = 'user') => ({ email: name + '@gsps.edu.sg', role });
const teacher = user('tan'),
  other = user('lim'),
  smc = user('officer'),
  power = user('power', 'power'),
  admin = user('admin', 'admin');
const date = '2083-01-08';
const initial = { onDuty: { [date]: [smc.email] } };
const save = (actor, values = {}, state = initial) =>
  apply({ absenceEntry: { date, alias: 'Tan', ...values } }, state, actor);
test('A school alias and a calendar date suffice without a roster day', () => {
  const saved = save(teacher);
  const [entry] = saved.absenceCalendar;
  assert.equal(entry.email, teacher.email);
  assert.equal(entry.by, teacher.email);
  assert.equal(entry.date, date);
  assert.equal(saved.days, undefined);
  assert.equal(view(saved, teacher).absenceCalendar.length, 1);
  assert.equal(view(saved, other).absenceCalendar?.length || 0, 0);
  for (const actor of [admin, smc, power]) {
    assert.equal(view(saved, actor).absenceCalendar.length, 1);
    assert.equal(save(actor, { alias: ' TAN@GSPS.EDU.SG ' }).absenceCalendar[0].by, actor.email);
  }
  assert.throws(() => save(other));
  assert.throws(() => save(smc, { date: '2083-01-09' }));
  assert.throws(() => save(teacher, {}, saved));
  for (const values of [
    { date: '2083-02-29' },
    { alias: 'tan@gsps.edu.sg.bad' },
    { alias: '' },
    { alias: 'a b' },
    { staffId: 'x' },
    { start: '13:00' },
    { start: '12:00', end: '11:59' },
    { by: admin.email },
  ])
    assert.throws(() => save(admin, values));
});
test('Part day changes and cancellations respect both dates and never modify relief or publication', () => {
  const doc = { ...initial, days: { [date]: emptyDay(date) }, published: {}, runs: [] };
  const before = structuredClone(doc);
  const saved = save(power, { start: '08:00', end: '10:00' }, doc);
  const { id } = saved.absenceCalendar[0];
  const second = save(teacher, { start: '10:00', end: '11:00' }, saved);
  assert.throws(() => save(teacher, { start: '09:59', end: '11:00' }, saved));
  assert.throws(() => save(smc, { id, date: '2083-01-09' }, saved));
  assert.throws(() => save(other, { id, alias: 'lim' }, saved));
  const moved = save(teacher, { id, date: '2083-01-09' }, second);
  assert.equal(view(moved, smc).absenceCalendar.length, 1);
  assert.throws(() => apply({ absenceEntry: { id, cancel: true } }, moved, smc));
  const cancelled = apply({ absenceEntry: { id, cancel: true } }, moved, power);
  assert.equal(view(cancelled, teacher).absenceCalendar.length, 1);
  assert.deepEqual(doc, before);
  assert.deepEqual(cancelled.days, doc.days);
  assert.throws(() => apply({ ...saved, absenceCalendar: [] }, saved, admin));
  assert.throws(() => apply({ ...view(saved, power), absenceCalendar: [] }, saved, power));
  assert.deepEqual(apply(view(saved, smc), saved, smc).absenceCalendar, saved.absenceCalendar);
  assert.deepEqual(apply(doc, saved, admin).absenceCalendar, saved.absenceCalendar);
});

test('Phone viewport records and reloads a calendar entry without a timetable or staff list', async (t) => {
  const { chromium } = await import('@playwright/test');
  const { readFile } = await import('node:fs/promises');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  let user = teacher,
    state = {};
  let absenceContacts;
  await page.exposeFunction('getRoster', () => ({ user, data: view(state, user), absenceContacts }));
  await page.exposeFunction('writeRoster', (data) => {
    state = apply(data, state, user);
    return view(state, user);
  });
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/suite.css">
    <link rel="stylesheet" href="/roster-classic.css"><link rel="stylesheet" href="/roster-operations.css"><link rel="stylesheet" href="/suite-roster.css"><link rel="stylesheet" href="/roster-absence.css">
    <main id="content"></main><span id="status"></span><script type="module">
    import {mount} from './suite-roster.js';
    const ctx={...await window.getRoster(),save: async data=>{ctx.data=await window.writeRoster(data)},status:text=>document.querySelector('#status').textContent=text};
    mount(document.querySelector('main'),ctx);
    </script>`,
      });
    await route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const dialog = page.locator('dialog[open]');
  const alias = dialog.getByLabel(/School alias/);
  const submit = async (name = 'Save absence') => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  await page.goto('https://roster.test/?date=' + date);
  // The module awaits the state bridge before mounting the tiles.
  await page.locator('.roster-tile .function-title').first().waitFor();
  assert.deepEqual(
    await page
      .locator('.roster-tile .function-title')
      .allTextContents()
      .then((labels) => labels.slice(0, 2)),
    ['Report Absence', 'Manage my absences'],
  );
  await click('Report Absence');
  await page.goBack();
  await page.locator('.roster-grid').first().waitFor();
  await page.goForward();
  const own = page.getByLabel(/School alias/);
  assert.equal(await own.inputValue(), 'tan');
  assert.equal(await own.isEditable(), false);
  await click("I'm not available during the above selected periods");
  await click('Submit absence');
  await page.getByText(/Absence saved/).waitFor();
  assert.equal(state.days, undefined);
  await page.reload();
  assert.match(await page.locator('tbody').innerText(), /All day/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('.absence-month').count(), 0);
  await click('Edit');
  await dialog.getByLabel(/Start time/).fill('09:15');
  await dialog.getByLabel('End time').fill('10:45');
  await submit();
  assert.match(await page.locator('tbody').innerText(), /09:15 to 10:45/);
  user = power;
  absenceContacts = [
    { name: 'Demo North', email: 'lim@gsps.edu.sg' },
    { name: 'Demo South', email: 'second@gsps.edu.sg' },
  ];
  await page.reload();
  await click('Manage school-wide absences');
  await click('Record absence');
  await alias.fill('emo nor');
  await dialog.getByRole('button', { name: /Demo North/ }).click();
  assert.equal(await alias.inputValue(), 'lim@gsps.edu.sg');
  await alias.fill('LIM@gsps.edu.sg');
  await submit();
  assert.equal(state.absenceCalendar.length, 2);
  assert.equal(state.days, undefined);
  await click('Report Absence');
  await click('Clear absent teacher');
  assert.equal(await own.inputValue(), '');
  await click('Show teachers');
  const matches = page.locator('.absence-matches button');
  assert.equal(await matches.count(), 2);
  await matches.first().click();
  assert.equal(await own.inputValue(), '');
  assert.equal(await own.getAttribute('placeholder'), 'Search and add teachers');
  assert.equal(await own.evaluate(input => input.required), false);
  const chips = page.locator('.report-teacher-chips button');
  assert.equal(await chips.count(), 1);
  await own.fill('  EMo ');
  assert.equal(await matches.count(), 1);
  await own.press('Enter');
  assert.equal(await chips.count(), 2);
  await own.fill('lim');
  assert.equal(await matches.count(), 0);
  await click('Clear absent teacher');
  assert.equal(await chips.count(), 2);
  await click('Remove Demo North · lim@gsps.edu.sg');
  await click('Remove Demo South · second@gsps.edu.sg');
  assert.equal(await own.evaluate(input => input.required), true);
  await own.fill('  EMo ');
  assert.equal(await matches.count(), 2);
  await click("I'm not available during the above selected periods");
  assert.equal(state.absenceCalendar.length, 2);
  await own.fill('wrong');
  assert.equal(await matches.count(), 0);
  assert.equal(await own.evaluate((input) => input.checkValidity()), false);
  await own.fill('unlisted@gsps.edu.sg');
  assert.equal(await own.evaluate((input) => input.checkValidity()), true);
  await own.fill('eCON');
  assert.equal(await matches.count(), 1);
  await own.press('Enter');
  assert.equal(await own.inputValue(), '');
  assert.match(await chips.innerText(), /Demo South/);
  assert.equal(state.absenceCalendar.length, 2);
  await click("I'm not available during the above selected periods");
  await click('Submit absence');
  await page.getByText(/Absence saved/).waitFor();
  assert.equal(state.absenceCalendar.at(-1).email, 'second@gsps.edu.sg');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('tr').filter({ hasText: 'second@gsps.edu.sg' }).getByRole('button', {name: 'Cancel absence'}).click();
  await submit('Cancel absence');
  assert.equal(state.absenceCalendar.length, 2);
  user = other;
  await page.reload();
  await click('Manage my absences');
  assert.doesNotMatch(await page.locator('tbody').innerText(), /tan@/);
  await page.locator('.ops-row-menu summary').click();
  await click('Cancel absence');
  await submit('Cancel absence');
  assert.equal(state.absenceCalendar.length, 1);
  await click('Report Absence');
  await page.getByLabel('End date', { exact: true }).fill('2083-01-09');
  await page.getByLabel('Absent for', { exact: true }).selectOption('Time range');
  await page.getByLabel('Start time', { exact: true }).fill('09:00');
  await page.getByLabel('End time', { exact: true }).fill('10:30');
  page.once('dialog', (prompt) => prompt.accept());
  await click("I'm not available during the above selected periods");
  await click('Submit absence');
  await page.getByText(/Absence saved/).waitFor();
  assert.deepEqual(
    state.absenceCalendar
      .filter((row) => row.email === other.email)
      .map(({ date, start, end }) => [date, start, end]),
    [
      [date, '09:00', '10:30'],
      ['2083-01-09', '09:00', '10:30'],
    ],
  );
  assert.equal(state.days, undefined);
  await click('Manage my absences');
  await page.getByRole('searchbox', { name: 'Search', exact: true }).fill('9 Jan');
  assert.equal(await page.locator('tbody tr').count(), 1);
  await click('Select all matching entries');
  await click('Delete selected');
  await submit('Cancel absence');
  assert.equal(state.absenceCalendar.length, 2);
  state.onDuty = initial.onDuty;
  user = smc;
  absenceContacts = undefined;
  await page.goto('https://roster.test/?date=' + date + '#Report');
  await page.reload();
  await page.getByLabel(/School alias/).fill('another');
  await page.getByLabel('End date', { exact: true }).fill('2083-01-09');
  await click("I'm not available during the above selected periods");
  await page.getByText(/only report your own absence/).waitFor();
  assert.equal(state.absenceCalendar.length, 2);

  user = teacher;
  const bulk = Array.from({length:367}, (_,i)=>({
    id:crypto.randomUUID(), email:teacher.email, by:teacher.email,
    date:new Date(Date.UTC(2084,0,i+1)).toISOString().slice(0,10)
  }));
  state = {absenceCalendar:[...bulk,{...bulk[0],id:crypto.randomUUID(),email:other.email}]};
  await page.goto('https://roster.test/?date='+date);
  await click('Manage my absences');
  await click('Select all matching entries');
  const del = page.getByRole('button',{name:'Delete selected',exact:true});
  assert.equal(await del.isDisabled(),true);
  assert.match(await page.locator('.ops-selection-bar [role=status]').innerText(),/367 selected.*366/);
  const excluded=page.locator('tbody input[type=checkbox]').first();
  const skipped=(await excluded.getAttribute('aria-label')).split(' ')[1];
  await excluded.uncheck();
  await del.click();
  const list=dialog.getByRole('list',{name:'Absences to cancel'});
  assert.equal(await list.getByRole('listitem').count(),366);
  const details = await list.innerText();
  assert.ok(!details.includes(other.email) && !details.includes(skipped));
  for (const row of bulk.filter(row=>row.date!==skipped)) assert.ok(details.includes(row.date+' · '+teacher.email));
  assert.equal(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth),true);
  await submit('Delete selected');
  assert.equal(state.absenceCalendar.length,2);
  assert.equal(state.absenceCalendar[0].date,skipped);
  assert.equal(state.absenceCalendar[1].email,other.email);
  assert.deepEqual(errors, []);
});
