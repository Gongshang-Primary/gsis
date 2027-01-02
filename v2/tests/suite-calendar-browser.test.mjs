import { calendarView, openCalendarMenu } from './calendar-navigation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const hiddenLabel = 'Keep hidden from general staff? Usually used for tentative planning.';
const boot = async (app, t, initial = {}, role = 'admin', now, hasTouch = false, venues = []) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch });
  if (now) {
    await page.setViewportSize({ width: 600, height: 800 });
    await page.clock.setFixedTime(new Date(now));
  }
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const saves = [];
  await page.exposeFunction('saveDraft', data => { saves.push(data); return data; });
  const calls = [];
  await page.exposeFunction('publish', async (next, saved) => {
    calls.push(next);
    const { apply } = await import('../server/suite-calendar.mjs');
    return apply(next, saved, { role });
  });
  await page.route('https://modules.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<meta charset="utf-8"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><main></main><span id="status"></span><script type="module">
   import {mount} from './suite-${app}.js';
   const ctx={deployedIds:${JSON.stringify(venues.map(r=>r.id))},data:${JSON.stringify(initial)},user:{email:'test@gsps.edu.sg',role:${JSON.stringify(role)}},venues:${JSON.stringify(venues)},
     save:async data=>{ctx.data=data.publishYear?await window.publish(data,ctx.data):await window.saveDraft(data)},
     status:text=>document.querySelector('#status').textContent=text};
   window.calendar = mount(document.querySelector('main'),ctx);
   </script>`,
      });
    const body = await readFile(new URL('../public' + path, import.meta.url));
    await route.fulfill({ contentType: path.endsWith('js') ? 'text/javascript' : 'text/css', body });
  });
  await page.goto('https://modules.test/');
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const field = (label) => page.getByLabel(label, { exact: true });
  const fill = (label, value) => field(label).fill(value);
  return { page, click, field, fill, errors, calls, saves };
};
test('Calendar can create, save, publish and switch views', async (t) => {
  const { page, click, field, fill, errors } = await boot('calendar', t);
  await page.getByLabel('Week containing', { exact: true }).waitFor();
  assert.equal(await page.locator('main').getAttribute('data-view'), 'weeks');
  await calendarView(page, 'Events');
  await click('Add event');
  assert.equal(await field(hiddenLabel).isChecked(), true);
  await field(hiddenLabel).uncheck();
  await fill('Event name', 'Staff meeting');
  await click('Apply changes');
  await click('Save');
  await click('Publish');
  await click('Show to teachers');
  await calendarView(page, 'Published');
  assert.match(await page.locator('tbody').innerText(), /Staff meeting/);
  await calendarView(page, 'Events');
  await click('Edit');
  assert.equal(await field(hiddenLabel).isChecked(), false);
  await fill('Event name', 'Revised meeting');
  await fill('Notes', 'Meet in the hall.');
  await click('Apply changes');
  await click('Save');
  await calendarView(page, 'Published');
  assert.match(await page.locator('tbody').innerText(), /Staff meeting/);
  await click('Publish changes');
  await click('Show to teachers');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.match(await page.locator('tbody').innerText(), /Revised meeting/);
  await calendarView(page, 'Weekly view');
  assert.match(await page.locator('tbody').innerText(), /Revised meeting/);
  await calendarView(page, 'Stats');
  await calendarView(page, 'Parent view');
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Revised meeting/);
  assert.deepEqual(errors, []);
});
test('Teacher visibility changes are independent of Google sync and preserve hidden drafts', async (t) => {
  const event = {
    id: crypto.randomUUID(), start: '2027-01-04', end: '2027-01-04', title: 'Meeting',
    lane: 'Day', venue: '', audience: 'Staff', parentText: '', notes: '', from: '', to: '',
  };
  const hidden = { ...event, hidden: true, title: 'Under review', id: crypto.randomUUID() };
  const data = { years: { 2027: { terms: [], lanes: ['Day'], events: [event, hidden] } } };
  const { page, click, calls, errors } = await boot('calendar', t, data, 'power');
  const dialog = page.getByRole('dialog');
  const closed = () => dialog.waitFor({ state: 'detached' });
  await click('Publish');
  assert.match(await dialog.innerText(), /1 event.*1 hidden/);
  await click('Cancel');
  assert.equal(calls.length, 0);
  await click('Publish');
  await click('Show to teachers');
  await closed();
  assert.equal(await page.locator('dialog').count(), 0);
  await calendarView(page, 'Published');
  assert.match(await page.locator('tbody').innerText(), /Meeting/);
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Under review/);
  await click('Hide from teachers');
  await click('Hide calendar');
  await closed();
  await page.getByText('Hidden from teachers', { exact: true }).waitFor();
  assert.match(await page.locator('tbody').innerText(), /Meeting/);
  await calendarView(page, 'Events');
  assert.match(await page.locator('tbody').textContent(), /Under review/);
  assert.deepEqual(calls, [
    { publishYear: '2027', visible: true },
    { publishYear: '2027', visible: false },
  ]);
  assert.deepEqual(errors, []);
});

test('Calendar hides legacy generator notes in the grid, list and editor', async (t) => {
  const initial = roleCalendar();
  const header = '[[GSPS_YEAR_STRUCTURE:TERM_WEEK:T1W1]]\n' +
    'Generated automatically from Year Setup. Rerun the term/vacation generator to update this event.';
  Object.assign(initial.years[2027].events[0], { title: 'T1W1', notes: header + '\nPrivate material' });
  const { page, click, field, fill, errors, saves } = await boot('calendar', t, initial);
  await calendarView(page, 'Events');
  await page.locator('.cal-event').waitFor();
  assert.doesNotMatch(await page.locator('table').textContent(), /Event notes|GSPS_YEAR_STRUCTURE|Rerun/);
  await click('Edit');
  assert.equal(await field('Notes').inputValue(), '');
  assert.equal(await field('Private notes from earlier versions').inputValue(), 'Private material');
  await fill('Private notes from earlier versions', 'Bring folders');
  await click('Apply changes');
  await click('Save');
  await page.getByText('No unsaved edits', { exact: true }).waitFor();
  assert.equal(saves[0].years[2027].events[0].description, undefined);
  for (const view of ['Grid', 'List']) {
    if (view === 'List') await click('List');
    const text = await page.locator('table').textContent();
    assert.doesNotMatch(text, /Bring folders|Event notes|Planning notes|GSPS_YEAR_STRUCTURE|Rerun/);
  }
  const { default: Excel } = await import('exceljs');
  for (const scope of ['Export All', 'Export Visible']) {
    const pending = page.waitForEvent('download');
    await click('Export Excel');
    const options = page.getByRole('dialog');
    assert.match(await options.innerText(), /Export All includes any private planning notes from earlier versions\. Export Visible omits those notes\./);
    assert.doesNotMatch(await options.innerText(), /Bring folders/);
    await click(scope);
    const book = new Excel.Workbook();
    await book.xlsx.readFile(await (await pending).path());
    const values = book.worksheets[0].getSheetValues().flat().join(' ');
    assert.match(values, /T1W1/);
    assert.doesNotMatch(values, /GSPS_YEAR_STRUCTURE|Rerun/);
    if (scope === 'Export All') assert.match(values, /Planning notes.*Bring folders/);
    else assert.doesNotMatch(values, /Planning notes|Bring folders/);
  }
  await click('Edit');
  assert.equal(await field('Private notes from earlier versions').inputValue(), 'Bring folders');
  assert.deepEqual(errors, []);
});
test('Calendar repeats on selected days and edits one occurrence or the whole series', async (t) => {
  const { page, click, field, fill, errors } = await boot('calendar', t);
  await calendarView(page, 'Events');
  const year = await field('Calendar year').inputValue();
  const firstMonday = 1 + ((8 - new Date(year + '-01-01').getUTCDay()) % 7);
  const date = (offset) => year + '-01-' + String(firstMonday + offset).padStart(2, '0');
  const card = (offset) => page.locator('[data-row="' + date(offset) + '"] .cal-event');
  const dialog = page.locator('dialog[open]');
  await click('Add event');
  await fill('Date', date(0));
  assert.equal(await field(hiddenLabel).isChecked(), true);
  await fill('Event name', 'Training');
  await field('Repeat').selectOption('custom');
  await field('Wednesday').check();
  await field('Ends').selectOption('until');
  await fill('End date', date(9));
  await click('Apply changes');
  assert.equal(await page.locator('.cal-event').count(), 4);
  assert.equal(await page.locator('.cal-event').filter({ hasText: 'Hidden from publication' }).count(), 4);
  assert.equal(await page.getByRole('button', { name: 'Publish', exact: true }).isDisabled(), true);
  await card(2).click();
  assert.equal(await dialog.getByLabel('Edit', { exact: true }).inputValue(), 'one');
  await fill('Date', date(3));
  await fill('Venue', 'Studio');
  await click('Apply changes');
  assert.equal(await card(2).count(), 0);
  await card(9).click();
  await dialog.getByLabel('Edit', { exact: true }).selectOption('all');
  assert.equal(await field('Series start').inputValue(), date(0));
  await fill('Event name', 'Workshop');
  await field('Ends').selectOption('count');
  await fill('Occurrences', '5');
  await click('Apply changes');
  assert.equal(await page.getByText('Workshop', { exact: true }).count(), 5);
  assert.match(await card(3).innerText(), /Studio/);
  assert.doesNotMatch(await card(7).innerText(), /Studio/);
  await click('Save');
  await card(0).click();
  await click('Delete');
  const confirmation = page.getByRole('dialog', { name: 'Delete Workshop?' });
  await confirmation.getByLabel('Delete', { exact: true }).selectOption('all');
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click();
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.locator('.cal-event').count(), 0);
  assert.deepEqual(errors, []);
});
test('Venues opens a published room and books, amends and cancels a weekly series', async (t) => {
  const room={id:crypto.randomUUID(),unit:'A1',name:'Gym',capacity:0,link:'',enabled:false,notes:'',buffer:0,owners:[]};
  const { page, click, field, fill, errors } = await boot('venues',t,{rooms:[room],bookings:[]},'admin',undefined,false,[room]);
  await click('Room settings');
  await click('Edit');
  assert.equal(await field('Unit number').isEditable(),false);
  assert.equal(await field('Venue name').isEditable(),false);
  await field('Open for bookings').selectOption('Yes');
  await click('Save changes');
  await click('Room dashboard');
  await click('Book');
  await fill('Purpose', 'Testing');
  await fill('Number of weekly occurrences', '3');
  await click('Save');
  await click('My bookings');
  assert.equal(await page.locator('tbody tr').count(), 3);
  await click('Amend');
  await fill('Purpose', 'School');
  await click('Save');
  assert.match(await page.locator('tbody').innerText(), /School/);
  await click('Cancel remaining');
  await page.locator('dialog button').last().click();
  assert.equal(await page.getByText('Cancelled', { exact: true }).count(), 3);
  assert.deepEqual(errors, []);
});
for (const role of ['admin', 'power'])
  test(`Calendar ${role} reviews each Helper destination and only applies confirmed changes once`, (t) => checkHelper(t, role));

async function checkHelper(t, role) {
  const { apply, view } = await import('../server/suite-calendar.mjs');
  const { feed } = await import('../public/suite-calendar-google.js');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const calls = [], external = [];
  const user = { role, email: 'test@gsps.edu.sg' };
  const item = {
    id: crypto.randomUUID(), start: '2027-03-01', end: '2027-03-01', from: '', to: '',
    title: 'Private school memo', parentText: 'Parent assembly', parentDetails: 'Bring a water bottle.',
    audience: 'Staff and parents', venue: 'Hall', notes: 'Never send', lane: 'Day',
  };
  const y = { terms: [], lanes: ['Day'], events: [item] };
  let doc = { years: { 2027: { ...y, published: y } } };
  await page.exposeFunction('save', (data) => {
    doc = apply(data, doc, user);
    return view(doc, user);
  });
  const access = Promise.withResolvers();
  await page.exposeFunction('helperSync', (body) => {
    calls.push(body);
    const { operation, target, year } = body;
    if (operation === 'configuration') return { connected:true, configured:true, integrity:'1 distinct published event', sync:'No active sync' };
    if (operation === 'access') return access.promise;
    if (operation === 'reconcile') return { counts:{Create:2,Protected:1} };
    const [event] = feed(y, target, year);
    const before = { ...event, summary: 'Old title' };
    if (operation === 'preview') return {
      name: target, reviewId: 'review' + calls.length,
      rows: [{ action: 'Create', event }, { action: 'Remove', before, event: before },
        { action:'Review managed match', before, event }],
    };
    if (target === 'school') throw Error('Review expired.');
    return { count: 1, completed: 1 };
  });
  await page.route('**/*', async (route) => {
    const { host, pathname: path } = new URL(route.request().url());
    if (host !== 'modules.test') {
      external.push(host);
      return route.abort();
    }
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="/base.css"><main></main><span id="status"></span><script type="module">
     import {mount} from './suite-calendar.js';
     const ctx={data:${JSON.stringify(view(doc, user))},user:${JSON.stringify(user)},save:async data=>ctx.data=await window.save(data),
       helperSync:window.helperSync,status:text=>document.querySelector('#status').textContent=text};
     mount(document.querySelector('main'),ctx);
   </script>`,
      });
    await route.fulfill({
      contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://modules.test/');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const confirmation = page.getByLabel('I verified the destination and the selected changes.');
  const submit = button('Sync selected changes');
  await calendarView(page, 'Google calendars');
  assert.equal(await page.getByRole('link').count(), 2);
  assert.equal(await button('Connect Google Calendar').count(), 0);
  const summary = page.getByText('Diagnostics · 2027');
  await summary.press('Enter');
  const configuration = button('Check configuration');
  await configuration.press('Enter');
  await page.getByText('No active sync').waitFor();
  assert.ok(await configuration.evaluate(node => node === document.activeElement));
  await page.getByLabel('Calendar to test').selectOption('parent');
  assert.equal(await page.getByText('No active sync').count(), 0);
  await button('Test Google access').press('Enter');
  await page.getByText('Checking Parent calendar…').waitFor();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(await button('Test Google access').evaluate(node => node === document.activeElement));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  assert.ok(await summary.evaluate(node => node === document.activeElement));
  access.resolve({role:'reader'});
  await page.getByText(/Sync requires writer/).waitFor();
  assert.ok(await summary.evaluate(node => node === document.activeElement));
  await page.setViewportSize({width:320, height:680});
  const large = await page.addStyleTag({content:'.cal-diagnostics button { font-size: 26px !important; }'});
  assert.ok(await page.locator('.cal-diagnostics .toolbar').evaluate(node => node.scrollWidth <= node.clientWidth));
  await large.evaluate(node => node.remove());
  await page.setViewportSize({width:1280, height:720});
  await click('Reconciliation dry run');
  await page.getByText('Protected · 1').waitFor();
  assert.deepEqual(calls.splice(0), [
    {operation:'configuration', target:'school', year:'2027'},
    {operation:'access', target:'parent', year:'2027'},
    {operation:'reconcile', target:'parent', year:'2027'},
  ]);
  assert.equal(await submit.count(), 0);
  assert.equal(await button('Sync staff').isEnabled(), true);
  assert.equal(await button('Sync parent').isEnabled(), true);
  await click('Hide from teachers');
  await click('Hide calendar');
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.equal(calls.length, 0);
  assert.equal(await button('Sync staff').isEnabled(), true);
  if (role === 'admin') {
    await click('Calendar settings');
    await page.getByLabel('Parent calendar', { exact: true }).fill('test@group.calendar.google.com');
    await click('Save settings');
  } else {
    assert.equal(await button('Calendar settings').count(), 0);
    assert.equal(await button('Connect Helper').count(), 0);
  }
  await calendarView(page, 'Events');
  await click('Sync parent');
  await confirmation.waitFor();
  assert.match(await page.locator('dialog').innerText(), /last publication/);
  assert.deepEqual(calls, [{ operation: 'preview', target: 'parent', year: '2027' }]);
  assert.equal(await submit.isDisabled(), true);
  await click('Cancel');
  await click('Review parent calendar');
  await confirmation.waitFor();
  assert.equal(calls.length, 2);
  assert.match(await page.locator('dialog').innerText(), /Bring a water bottle/);
  assert.doesNotMatch(await page.locator('dialog').innerText(), /Private school memo|Never send/);
  await confirmation.check();
  await submit.click();
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(calls[2], { operation: 'apply', target: 'parent', year: '2027', reviewId: 'review2', remove: false });
  assert.match(await page.locator('#status').innerText(), /1 of 1/);
  await click('Review school calendar');
  await confirmation.check();
  await page.getByLabel(/Include removal/).check();
  assert.match(await page.locator('dialog').innerText(), /Sync leaves this match untouched/);
  assert.equal(await page.locator('dialog tbody tr').count(), 3);
  assert.equal(await page.getByRole('combobox', {name:/^Sync selection/}).locator('option').count(), 3);
  await confirmation.check();
  await page.getByRole('combobox', { name: /^Sync selection/ }).selectOption('1');
  assert.equal(await page.locator('dialog tbody tr').count(), 1);
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await confirmation.isChecked(), false);
  await confirmation.check();
  await submit.click();
  await page.getByText(/Review expired/).waitFor();
  assert.deepEqual(calls[4], { operation: 'apply', target: 'school', year: '2027', reviewId: 'review4', remove: true, only: 1 });
  assert.equal(calls.length, 5);
  assert.equal(await submit.isVisible(), false);
  assert.deepEqual(external, []);
}

test('Calendar parent editor can view Google links but cannot review or sync', async (t) => {
  const role = 'parent-cal';
  const { view } = await import('../server/suite-calendar.mjs');
  const initial = roleCalendar();
  initial.years[2027].published = structuredClone(initial.years[2027]);
  const { page, click, errors } = await boot('calendar', t, view(initial, { role }), role);
  await calendarView(page, 'Google calendars');
  assert.equal(await page.getByRole('link').count(), 2);
  for (const name of ['Sync staff', 'Sync parent', 'Calendar settings', 'Review school calendar', 'Review parent calendar'])
    assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
  assert.deepEqual(errors, []);
});

test('Edit event shows saved attribution as text and identifies missing history', async t => {
  const initial = roleCalendar();
  const events = initial.years[2027].events;
  events.push({ ...events[0], id: crypto.randomUUID(), title: 'Second meeting',
    createdBy: 'creator@gsps.edu.sg', lastEditedBy: 'editor@gsps.edu.sg' });
  const { page, click, errors } = await boot('calendar', t, initial, 'power');
  await calendarView(page, 'Events');
  await click('List');
  const audit = page.getByRole('dialog').locator('.cal-attribution');
  for (const event of events) {
    await page.locator('tbody tr').filter({ hasText: event.title }).getByRole('button', { name: 'Edit', exact: true }).click();
    assert.deepEqual(await audit.locator('small').allTextContents(), [
      'Created by ' + (event.createdBy || 'Not recorded'), 'Last edited by ' + (event.lastEditedBy || 'Not recorded'),
    ]);
    await click('Cancel');
  }
  assert.deepEqual(errors, []);
});

test('Calendar staff use the event editor to submit one suggestion without saving a draft', async t => {
  const initial = roleCalendar();
  initial.calendars = {};
  initial.years[2027].lanes.push('Assembly');
  initial.years[2027].glossary = [{ tag: 'ART', active: true, meaning: 'Art' }];
  const { page, click, fill, field, saves, errors } = await boot('calendar', t, initial, 'user');
  const menu = await openCalendarMenu(page);
  for (const name of ['Stats', 'Parent publishing', 'Google calendars', 'Year setup', 'Submissions'])
    assert.equal(await menu.getByRole('button', { name, exact: true }).count(), 0, name);
  await menu.getByRole('button', { name: 'Events', exact: true }).click();
  await fill('Find date or event', '04/01');
  await click('Propose · 2027-01-04 · Assembly');
  assert.equal(await field('Date').inputValue(), '2027-01-04');
  assert.equal(await field('Category').inputValue(), 'Assembly');
  assert.equal(await field('From').inputValue(), '07:30');
  assert.equal(await field('To').inputValue(), '08:30');
  await field('Tag').selectOption('ART');
  await fill('Event name', '[ART] Exhibition');
  await field('Repeat').selectOption('weekly');
  await fill('Occurrences', '2');
  await fill('Notes', 'Bring supplies');
  await field('Audience').selectOption('Staff and parents');
  await fill('Parent title', 'Exhibition for families');
  await fill('Parent details', 'Enter via Gate 2');
  assert.equal(await field(hiddenLabel).isChecked(), false);
  await click('Submit');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.deepEqual(saves, [{ eventRequest: {
    action: 'submit', start: '2027-01-04', end: '2027-01-04', from: '07:30', to: '08:30',
    title: 'Exhibition', tag: 'ART', lane: 'Assembly', description: 'Bring supplies', venue: '',
    audience: 'Staff and parents', parentText: 'Exhibition for families', parentDetails: 'Enter via Gate 2',
    hidden: false, recurrence: { start: '2027-01-04', frequency: 'weekly', interval: 1, count: 2 },
  } }]);
  assert.deepEqual(errors, []);
});

test('Calendar editors review the suggestion and retain proposed category and tag on approval', async t => {
  const initial = roleCalendar();
  initial.years[2027].lanes.push('Assembly');
  initial.years[2027].glossary = [{ tag: 'ART', active: true, meaning: 'Art' }];
  const id = crypto.randomUUID();
  initial.requests = [{
    id, by: 'author@gsps.edu.sg', status: 'Pending', title: 'Exhibition', tag: 'ART', lane: 'Assembly', shift: 'PM_I',
    start: '2027-01-04', end: '2027-01-04', from: '07:30', to: '08:30', description: 'Bring supplies',
    recurrence: { start: '2027-01-04', frequency: 'weekly', interval: 1, count: 2 },
  }];
  const { page, click, field, saves, errors } = await boot('calendar', t, initial, 'power');
  await calendarView(page, 'Submissions');
  const summary = await page.locator('tbody').innerText();
  assert.match(summary, /Bring supplies/);
  assert.match(summary, /Every 1 week · 2 occurrences/);
  await click('Add to draft');
  assert.equal(await field('Category').inputValue(), 'Assembly');
  assert.equal(await field('Tag').inputValue(), 'ART');
  await page.getByRole('dialog').getByRole('button', { name: 'Add to draft' }).click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.deepEqual(saves, [{ eventRequest: { action: 'accept', id, lane: 'Assembly', tag: 'ART', shift: '' } }]);
  assert.deepEqual(errors, []);
});

test('Calendar toggles parent fields and exports parent details without editor notes', async (t) => {
  const { page, click, fill, field, errors } = await boot('calendar', t);
  await calendarView(page, 'Events');
  await click('Add event');
  assert.equal(await field('Parent details').isVisible(), false);
  await field('Audience').selectOption('Staff and parents');
  await field(hiddenLabel).uncheck();
  await fill('Event name', 'Internal scheduling');
  await fill('Parent title', 'Parent assembly');
  await fill('Parent details', 'Arrive by 8 am.\nUse Gate 3.');
  assert.equal(await field('Notes').getAttribute('placeholder'), "Text here will be sync to Google Calendar's event description");
  assert.equal(await field('Planning notes').count(), 0);
  await fill('Notes', 'Confidential arrangements');
  await click('Apply changes');
  await click('Save');
  await click('Publish');
  await click('Show to teachers');
  await calendarView(page, 'Parent view');
  const parent = await page.locator('tbody').innerText();
  assert.match(parent, /Use Gate 3/);
  assert.doesNotMatch(parent, /Confidential|Internal/);
  const pending = page.waitForEvent('download');
  await click('Export Excel');
  await click('Export All');
  const book = await pending;
  const { default: Excel } = await import('exceljs');
  const xlsx = new Excel.Workbook();
  await xlsx.xlsx.readFile(await book.path());
  const values = xlsx.worksheets[0].getSheetValues().flat().join(' ');
  assert.match(values, /Parent details/);
  assert.match(values, /Use Gate 3/);
  assert.doesNotMatch(values, /Confidential|Internal|Planning notes/);
  await calendarView(page, 'Events');
  await click('Edit');
  assert.match(await field('Parent details').inputValue(), /Use Gate 3/);
  await field('Audience').selectOption('Staff');
  assert.equal(await field('Parent details').isVisible(), false);
  await click('Apply changes');
  await calendarView(page, 'Parent view');
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Gate 3/);
  assert.deepEqual(errors, []);
});

test('Calendar day cells, weekly rows, date search and parent publishing retain the same event', async (t) => {
  const { page, click, fill, field, errors } = await boot('calendar', t, {}, 'admin', '2027-03-01T01:00:00Z');
  await calendarView(page, 'Events');
  const year = await field('Calendar year').inputValue();
  const rows = page.locator('tbody tr');
  assert.equal(await rows.count(), new Date(Date.UTC(+year, 1, 29)).getUTCMonth() === 1 ? 366 : 365);
  await fill('Find date or event', '01/03');
  assert.equal(await rows.count(), 1);
  await click('Add · ' + year + '-03-01 · Assembly');
  assert.equal(await field('Date').inputValue(), year + '-03-01');
  assert.equal(await field('Category').inputValue(), 'Assembly');
  await fill('Until', year + '-03-02');
  await field(hiddenLabel).uncheck();
  await fill('Event name', 'Reading week');
  await fill('Notes', 'Book microphones');
  await click('Apply changes');
  await fill('Find date or event', '03/' + year);
  assert.equal(await rows.count(), 31);
  assert.equal(await page.getByText('Reading week', { exact: true }).count(), 2);
  await page
    .getByText('Reading week', { exact: true })
    .first()
    .dragTo(page.getByRole('button', { name: 'Add · ' + year + '-03-03 · FTT', exact: true }));
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.locator('[data-row="' + year + '-03-03"][data-field="lane2"]').getByText('Reading week').waitFor();
  assert.equal(
    await page
      .locator('[data-row="' + year + '-03-04"][data-field="lane2"]')
      .getByText('Reading week')
      .count(),
    1,
  );
  await click('List');
  assert.equal(await rows.count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Import Excel' }).count(), 1);
  await calendarView(page, 'Weekly view');
  assert.deepEqual(
    (await page.locator('thead th').allTextContents()).map((label) => label.replace('▾', '')),
    [year, 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  );
  assert.equal(await page.getByText('Reading week', { exact: true }).count(), 2);
  await calendarView(page, 'Parent publishing');
  await click('No');
  await fill('Parent title', '   ');
  await click('Apply changes');
  await page.getByText('Enter the parent event title.', { exact: true }).waitFor();
  await fill('Parent title', 'Reading days');
  await fill('Parent details', 'Bring a book');
  await click('Apply changes');
  await calendarView(page, 'Parent view');
  const parent = await page.locator('tbody').innerText();
  assert.match(parent, /Bring a book/);
  assert.doesNotMatch(parent, /Reading week|microphones/);
  assert.deepEqual(errors, []);
});

test('Weekly centres Singapore today once and keeps manual scroll on refresh', async (t) => {
  const year = { terms: [], lanes: ['Day'], events: [] };
  const { page, errors } = await boot('calendar', t, { years: { 2027: year } }, 'teacher', '2027-06-15T16:30:00Z');
  const marker = page.locator('.cal-cell[aria-current="date"]');
  await marker.waitFor();
  assert.equal(await marker.locator('strong').innerText(), '16/06');
  const position = await marker.evaluate((node) => {
    const cell = node.closest('td');
    const box = cell.getBoundingClientRect();
    const scroll = cell.closest('.sheet-scroll');
    const viewport = scroll.getBoundingClientRect();
    const header = scroll.querySelector('thead').offsetHeight + scroll.querySelector('.sheet-scroll-top').offsetHeight;
    const pinned = cell.parentElement.querySelector('.sheet-pin')?.offsetWidth || 0;
    return {
      orange: getComputedStyle(node).outlineColor,
      x: box.left + box.width / 2 - viewport.left - (scroll.clientWidth + pinned) / 2,
      y: box.top + box.height / 2 - viewport.top - (scroll.clientHeight + header) / 2,
    };
  });
  assert.equal(position.orange, 'rgb(242, 140, 40)');
  assert.ok(Math.abs(position.x) < 3 && Math.abs(position.y) < 3, JSON.stringify(position));
  const offsets = await page.evaluate(() => {
    const sheet = () => document.querySelector('.sheet-scroll');
    sheet().scrollTo(12, 120);
    window.calendar.refresh();
    return [sheet().scrollLeft, sheet().scrollTop];
  });
  assert.deepEqual(offsets, [12, 120]);
  assert.deepEqual(errors, []);
});

test('Removing Today keeps the accessible date marker without a fixed orange outline', async (t) => {
  const year = { terms: [], lanes: ['Day'], events: [], formatting: [] };
  const { page } = await boot('calendar', t, { years: { 2027: year } }, 'teacher', '2027-06-15T16:30:00Z');
  const marker = page.locator('.cal-cell[aria-current="date"]');
  assert.equal(await marker.locator('strong').innerText(), '16/06');
  assert.deepEqual(await marker.evaluate(node =>
    [node, node.closest('td')].map(element => getComputedStyle(element).outlineStyle)), ['none', 'none']);
});

test('Weekly leaves a future year selected without marking a false today', async (t) => {
  const years = { 2027: { terms: [], lanes: ['Day'], events: [] } };
  const { page, field } = await boot('calendar', t, { years }, 'admin', '2026-12-30T00:00:00Z');
  assert.equal(await field('Week containing').inputValue(), '2027-01-01');
  assert.equal(await page.locator('.cal-cell[aria-current="date"]').count(), 0);
});

test('an editor can hide and restore an event without deleting it', async (t) => {
  const { page, click, fill, field, errors } = await boot('calendar', t);
  await calendarView(page, 'Events');
  await click('Add event');
  await fill('Event name', 'Tentative assembly');
  assert.equal(await field(hiddenLabel).isChecked(), true);
  await click('Apply changes');
  await click('Save');
  await click('Publish');
  await click('Show to teachers');
  await calendarView(page, 'Published');
  assert.doesNotMatch(await page.locator('tbody').innerText(), /Tentative assembly/);
  await calendarView(page, 'Events');
  await click('Edit');
  assert.equal(await field(hiddenLabel).isChecked(), true);
  await field(hiddenLabel).uncheck();
  await click('Apply changes');
  await click('Save');
  await click('Publish changes');
  await click('Show to teachers');
  await calendarView(page, 'Published');
  assert.match(await page.locator('tbody').innerText(), /Tentative assembly/);
  assert.deepEqual(errors, []);
});

function roleCalendar() {
  const meeting = {
    id: crypto.randomUUID(), title: 'School meeting', start: '2027-01-04', end: '2027-01-04',
    lane: 'Day', from: '', to: '', venue: 'Hall', audience: 'Staff', parentText: '', parentDetails: '',
  };
  return { years: { 2027: { terms: [], lanes: ['Day'], events: [meeting] } } };
}

test('Parent Calendar can include and remove a parent entry without changing the school event', async t => {
  const initial = roleCalendar();
  const { page, click, fill, field, saves, calls, errors } = await boot('calendar', t, initial, 'parent-cal');
  const absent = async names => {
    for (const name of names)
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
  };
  await calendarView(page, 'Events');
  const parentMenu = await openCalendarMenu(page);
  for (const name of ['Submissions', 'My submissions', 'Year setup', 'Conditional Formatting'])
    assert.equal(await parentMenu.getByRole('button', { name, exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await absent(['Add event', 'Edit', 'Delete', 'Import Excel', 'Propose event', 'Submissions', 'My submissions',
    'Publish', 'Publish changes', 'Hide from teachers', 'Sync staff', 'Sync parent', 'New year', 'Year setup']);
  await calendarView(page, 'Parent publishing');
  await click('No');
  for (const label of ['Event', 'Event name', 'Notes', 'Planning notes', 'Date', 'Venue']) assert.equal(await field(label).count(), 0);
  await fill('Parent title', 'Family meeting');
  await fill('Parent details', 'Please arrive early');
  await click('Apply changes');
  assert.equal(saves.length, 0);
  await click('Save');
  await page.getByText('No unsaved edits', { exact: true }).waitFor();
  const original = initial.years[2027].events[0];
  assert.deepEqual(saves[0].years[2027].events, [{
    ...original, audience: 'Staff and parents', parentText: 'Family meeting', parentDetails: 'Please arrive early',
  }]);
  await calendarView(page, 'Parent view');
  assert.match(await page.locator('tbody').innerText(), /Family meeting/);
  await calendarView(page, 'Parent publishing');
  await click('Yes');
  await field('Audience').selectOption('Staff');
  await click('Apply changes');
  await click('Save');
  await page.getByText('No unsaved edits', { exact: true }).waitFor();
  assert.deepEqual(saves[1].years[2027].events, [original]);
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
});

test('Calendar Power User can manage school and parent entries and publish without changing settings', async t => {
  const { page, click, fill, saves, calls, errors } = await boot('calendar', t, roleCalendar(), 'power');
  await calendarView(page, 'Events');
  await click('Add event');
  await fill('Event name', 'Temporary activity');
  await click('Apply changes');
  await click('List');
  const row = page.locator('tbody tr').filter({ hasText: 'Temporary activity' });
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await click('Edit');
  await fill('Event name', 'Revised meeting');
  await fill('Notes', 'Meet in the hall.');
  await click('Apply changes');
  await calendarView(page, 'Parent publishing');
  await click('No');
  await fill('Parent title', 'Public title');
  await click('Apply changes');
  await click('Save');
  await click('Publish');
  await click('Show to teachers');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(saves[0].years[2027].events.length, 1);
  assert.equal(saves[0].years[2027].events[0].title, 'Revised meeting');
  assert.equal(saves[0].years[2027].events[0].description, 'Meet in the hall.');
  assert.equal(saves[0].years[2027].events[0].parentText, 'Public title');
  assert.deepEqual(calls, [{ publishYear: '2027', visible: true }]);
  await openCalendarMenu(page);
  for (const name of ['Year setup', 'New year'])
    assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
  assert.deepEqual(errors, []);
});

test('Calendar Users distinguishes User and Parent Calendar and offers the parent role only in Calendar', async t => {
  const { page, click, errors } = await boot('calendar', t);
  await page.getByLabel('Week containing', { exact: true }).waitFor();
  for (const module of ['calendar', 'roster']) {
    await page.evaluate(async module => {
      const { users } = await import('/users.js');
      const main = document.querySelector('main');
      main.replaceChildren();
      const members = [{ email: 'reader@gsps.edu.sg', role: 'user' }];
      if (module === 'calendar') members.push({ email: 'parent@gsps.edu.sg', role: 'parent-cal' });
      users(main, {
        module, online: true, user: { email: 'test@gsps.edu.sg', role: 'admin' },
        state: { access: { members, history: [], revision: 1 } },
      });
    }, module);
    const roles = page.locator('tbody [data-field="role"]');
    assert.deepEqual(await roles.allTextContents(), module === 'calendar' ? ['User', 'Parent Calendar'] : ['User']);
    await click('Add users');
    const option = page.locator('dialog select option[value="parent-cal"]');
    assert.equal(await option.count(), module === 'calendar' ? 1 : 0);
    if (module === 'calendar') assert.equal(await option.innerText(), 'Parent Calendar');
    await click('Cancel');
  }
  assert.deepEqual(errors, []);
});

test('Weekly navigation distinguishes a missing year from an empty published year without disclosing a hidden draft', async t => {
  const { view } = await import('../server/suite-calendar.mjs');
  const published = { terms: [], lanes: ['Holiday'], events: [] };
  const visible = { published };
  const hidden = { published: { ...published, lanes: ['Private lane'] }, visible: false };
  const data = view({ years: { 2028: visible, 2029: hidden } }, { role: 'user' });
  const { page, click, field, fill, errors } = await boot('calendar', t, data, 'user', '2028-12-31T01:00:00Z');
  const date = field('Week containing');
  const notice = page.getByRole('status').filter({ hasText: 'No calendar is available' });
  await date.waitFor();
  assert.equal(await notice.count(), 0);
  await click('Week ›');
  assert.equal(await date.inputValue(), '2029-01-01');
  assert.equal(await notice.innerText(), 'No calendar is available to you for 2029.');
  assert.doesNotMatch(await page.locator('main').innerText(), /Private lane|hidden|unpublished/i);
  await fill('Week containing', '2030-01-01');
  assert.equal(await notice.innerText(), 'No calendar is available to you for 2030.');
  await fill('Week containing', '2028-02-29');
  assert.equal(await date.inputValue(), '2028-02-29');
  assert.equal(await notice.count(), 0);
  assert.deepEqual(errors, []);
});

test('Weekly date control retains the selected date after clear or an out of range year', async t => {
  const { field, fill, errors } = await boot('calendar', t, {}, 'user', '2028-02-29T01:00:00Z');
  const date = field('Week containing');
  for (const invalid of ['2100-01-01', '1999-12-31', '']) {
    await fill('Week containing', invalid);
    await date.blur();
    assert.equal(await date.inputValue(), '2028-02-29');
    assert.equal(await field('Calendar year').inputValue(), '2028');
  }
  await date.focus();
  await date.press('ArrowRight');
  await date.press('ArrowRight');
  await date.pressSequentially('2032');
  assert.equal(await date.inputValue(), '2032-02-29');
  for (const boundary of ['2000-01-01', '2099-12-31']) {
    await fill('Week containing', boundary);
    assert.equal(await date.inputValue(), boundary);
    assert.equal(await field('Calendar year').inputValue(), boundary.slice(0, 4));
  }
  assert.deepEqual(errors, []);
});

const weeklyFixture = () => {
  const event = {
    id: 'staff', title: 'Staff event', start: '2027-01-04', end: '2027-01-04',
    from: '09:00', to: '10:00', lane: 'Activities', audience: 'Staff', parentText: '', venue: 'Hall',
  };
  const shared = { ...event, id: 'shared', title: 'Concert', audience: 'Staff and parents', parentText: 'Separate title' };
  const hidden = { ...shared, id: 'hidden', title: 'Draft', hidden: true };
  return { years: { 2027: { terms: [], lanes: ['Activities'], events: [event, shared, hidden] } } };
};

test('Weekly at 1080p uses the full width and shows PG only for visible Parent view clones', async (t) => {
  const { page, errors } = await boot('calendar', t, weeklyFixture(), 'admin', '2027-01-04T01:00:00Z');
  await page.setViewportSize({ width: 1920, height: 1080 });
  const cards = page.locator('.cal-event');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 3);
  assert.equal(await page.locator('.cal-pg').count(), 1);
  assert.equal(await cards.filter({ hasText: 'Concert' }).locator('.cal-pg').getAttribute('title'), 'Included in Parent view');
  assert.equal(await page.locator('.cal-move').count(), 0);
  assert.equal(await cards.first().locator(':scope > span').evaluate(node => getComputedStyle(node).fontWeight), '400');
  assert.ok(!(await page.locator('.cal-cell').allTextContents()).join('').includes('Separate title'));
  const dimensions = await cards.first().evaluate(card => {
    const scroller = card.closest('.sheet-scroll');
    const cell = card.closest('.cal-cell');
    return {
      overflow: scroller.scrollWidth - scroller.clientWidth,
      card: card.offsetWidth, cell: cell.offsetWidth, height: cell.offsetHeight,
    };
  });
  t.diagnostic(JSON.stringify(dimensions));
  assert.ok(dimensions.overflow <= 1 && dimensions.cell - dimensions.card <= 8 && dimensions.height <= 186);
  assert.deepEqual(errors, []);
});

test('Weekly touch lets swipes scroll and requires hold then drag and confirmation to copy', async (t) => {
  const { page, errors, saves } = await boot('calendar', t, weeklyFixture(), 'admin', '2027-01-04T01:00:00Z', true);
  const session = await page.context().newCDPSession(page);
  const card = page.locator('.cal-event').first();
  const target = page.locator('.cal-cell[data-date="2027-01-05"]');
  const touch = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const position = async (node) => {
    const {x, y, width, height} = await node.boundingBox();
    return [{x: x + width / 2, y: y + height / 2}];
  };
  await card.scrollIntoViewIfNeeded();
  await touch('touchStart', await position(card));
  await touch('touchMove', await position(target));
  await touch('touchEnd');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await card.scrollIntoViewIfNeeded();
  await touch('touchStart', await position(card));
  await page.locator('.cal-held').waitFor();
  await touch('touchMove', await position(target));
  await touch('touchEnd');
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.getByLabel('Date').inputValue(), '2027-01-05');
  await dialog.getByLabel('Action').selectOption('Copy');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await target.locator('.cal-event').waitFor();
  assert.equal(await page.locator('.cal-event').count(), 4);
  assert.equal(await page.locator('.cal-event').filter({ hasText: 'Hidden from publication' }).count(), 1);
  assert.equal(await page.locator('.cal-held, .cal-target').count(), 0);
  assert.equal(saves.length, 0);
  assert.deepEqual(errors, []);
});

test('Calendar groups every view in one accessible drawer at desktop and phone widths', async t => {
  const { page, errors, saves } = await boot('calendar', t, { ...roleCalendar(), calendars: {} }, 'admin', undefined, true);
  const open = page.getByRole('button', { name: 'Open Calendar menu' });
  for (const width of [1920, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 580 : 1080 });
    assert.equal(await page.getByRole('button', { name: 'Events', exact: true }).count(), 0);
    const menu = await openCalendarMenu(page);
    assert.equal(await open.getAttribute('aria-expanded'), 'true');
    const expected = ['Events', 'Weekly view', 'Stats', 'Glossary', 'Parent publishing', 'Parent view',
      'Google calendars', 'Submissions', 'Published', 'Year setup', 'Conditional Formatting'];
    assert.deepEqual(await menu.locator('nav button').allTextContents(), expected);
    assert.equal(await menu.locator('[aria-current="page"]').count(), 1);
    assert.ok(await menu.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.id === 'menu');
    await open.tap();
    await menu.getByRole('button', { name: 'Conditional Formatting' }).tap();
    await page.getByRole('button', { name: 'Add Rule' }).waitFor();
    await calendarView(page, 'Weekly view');
  }
  assert.deepEqual(saves, []);
  assert.deepEqual(errors, []);
});

test('Events applies date fills to whole cells including the pinned date, blank lanes and Day notes', async t => {
  const saturday = '2027-01-02', sunday = '2027-01-03';
  const event = { start:saturday, end:saturday, from:'', to:'', venue:'', lane:'Activities', audience:'Staff' };
  const year = {
    terms:[], lanes:['Activities','Day'], dayNotes:{ [saturday]:'A useful note' },
    events:Array.from({length:4}, (_,n)=>({...event,id:'e'+n,title:'Tall row '+n})),
    formatting:[
      {type:'date',value:sunday+'|'+sunday,active:true,fill:'#123456'},
      {type:'weekend',value:'',active:true,fill:'#BCDDEE'},
    ],
  };
  const { page, errors, fill } = await boot('calendar',t,{years:{2027:year}},'admin','2027-01-04T02:00:00Z');
  await calendarView(page,'Events');
  const cells = date => page.locator('td[data-row="'+date+'"]');
  const colours = date => cells(date).evaluateAll(nodes => nodes.map(td => getComputedStyle(td).backgroundColor));
  assert.equal(await cells(saturday).count(),7);
  assert.equal(await cells(saturday).first().evaluate(td=>getComputedStyle(td).position),'sticky');
  assert.ok(await cells(saturday).last().evaluate(td=>td.offsetHeight > 100));
  assert.equal(await cells(saturday).last().locator('.cal-event').count(),0);
  assert.deepEqual(await colours(saturday),Array(7).fill('rgb(188, 221, 238)'));
  assert.deepEqual(await colours(sunday),Array(7).fill('rgb(18, 52, 86)'));
  assert.ok(!(await colours('2027-01-04')).includes('rgb(188, 221, 238)'));
  await fill('Find date or event','02/01/2027');
  assert.deepEqual(await colours(saturday),Array(7).fill('rgb(188, 221, 238)'));
  assert.deepEqual(errors,[]);
});

test('Events readers see no weekend fill when the rule is disabled or deleted', async t => {
  const disabled = {type:'weekend',value:'',active:false,fill:'#BCDDEE'};
  const year = { terms:[], lanes:['Day'], events:[] };
  const { page, errors } = await boot('calendar',t,
    {years:{2027:{...year,formatting:[disabled]},2028:{...year,formatting:[]}}},'user','2027-01-04T02:00:00Z');
  await calendarView(page,'Events');
  for (const date of ['2027-01-02','2028-01-01']) {
    if (date.startsWith('2028')) await page.locator('.cal-year select').selectOption('2028');
    const cells = page.locator('td[data-row="'+date+'"]');
    assert.equal(await cells.count(),6);
    assert.ok(await cells.evaluateAll(nodes=>nodes.every(td => !td.style.backgroundColor)));
  }
  assert.deepEqual(errors,[]);
});

test('Events marks only visible parent clones and a normal click edits the event', async t => {
  const { page, errors, saves } = await boot('calendar', t, weeklyFixture(), 'admin', '2027-01-04T01:00:00Z');
  await calendarView(page, 'Events');
  const cards = page.locator('.cal-event');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 3);
  assert.equal(await page.locator('.cal-pg').count(), 1);
  const shared = cards.filter({ hasText: 'Concert' });
  assert.equal(await shared.locator('.cal-pg').getAttribute('title'), 'Included in Parent view');
  assert.equal(await page.locator('.cal-move').count(), 0);
  assert.equal(await page.getByText('↔', { exact: true }).count(), 0);
  assert.equal(await shared.getAttribute('draggable'), 'true');
  await shared.click();
  assert.equal(await page.getByRole('dialog').getByLabel('Event name', { exact: true }).inputValue(), 'Concert');
  assert.deepEqual(saves, []);
  assert.deepEqual(errors, []);
});

test('Weekly keeps the entire selected day beside the pinned week on narrow phones', async t => {
  const data = weeklyFixture();
  const year = data.years[2027];
  const source = year.events[0];
  year.terms = [{name:'Term 1', start:'2027-01-04', end:'2027-03-12'}];
  year.dayNotes = {'2027-01-13':'Check weather before departure'};
  // Enough content in every column to reproduce the full width of a school timetable.
  year.events = Array.from({length:21}, (_,i)=>{
    const date = '2027-01-' + (11 + Math.floor(i/3));
    return {...source,id:'example'+i,start:date,end:date,title:'Exhibition preparation and technical checks'};
  });
  const {page,errors} = await boot('calendar', t, data, 'admin', '2027-01-13T02:00:00Z', true);
  for (const width of [320,360,390,1920]) {
    await page.setViewportSize({width,height:width === 1920 ? 1080 : 720});
    // The sheet measures columns once on first layout.
    await page.reload();
    const bounds = await page.locator('.cal-cell[aria-current="date"]').evaluate(node => {
      const td = node.closest('td');
      const day = td.getBoundingClientRect();
      const scroller = td.closest('.sheet-scroll');
      const frozen = td.parentElement.querySelector('.sheet-pin').getBoundingClientRect();
      return {
        left: day.left - frozen.right,
        right: scroller.getBoundingClientRect().left + scroller.clientWidth - day.right,
        cards: td.querySelectorAll('.cal-event').length,
      };
    });
    assert.equal(bounds.cards,3);
    assert.ok(bounds.left >= -1 && bounds.right >= -1, JSON.stringify({width,...bounds}));
  }
  assert.deepEqual(errors,[]);
});

test('Calendar cells supply the date and periods, honour weekday edits and leave manual times alone', async t => {
  const { page, field, click, fill, saves, errors } = await boot('calendar', t, {}, 'admin', '2027-03-01T01:00:00Z');
  await page.setViewportSize({ width: 1440, height: 900 });
  await calendarView(page, 'Events');
  const cell = (day, lane) => page.locator('.cal-cell[data-date="2027-03-' + day + '"][data-lane="' + lane + '"]');
  await cell('02', 'Assembly').click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  for (const [day, category, to] of [['01', 'Assembly', '08:30'], ['03', 'FTT', '08:00'], ['05', 'CCE / FTGP', '08:30']]) {
    await cell(day, category).click();
    assert.equal(await field('Date').inputValue(), '2027-03-' + day);
    assert.equal(await field('Category').inputValue(), category);
    assert.equal(await field('From').inputValue(), '07:30');
    assert.equal(await field('To').inputValue(), to);
    const [date, from, end, until] = await Promise.all(['Date','From','To','Until'].map(name => field(name).boundingBox()));
    assert.ok(date.y === until.y && date.y < from.y && from.y === end.y && date.x === from.x && until.x === end.x);
    await click('Cancel');
  }
  await calendarView(page, 'Year setup');
  await click('Category schedule');
  await field('Monday').uncheck();
  await field('Tuesday').check();
  await field('Tuesday start period').selectOption('09:00');
  await field('Tuesday end period').selectOption('10:30');
  await click('Apply schedule');
  await click('Save');
  await page.getByText('No unsaved edits', { exact: true }).waitFor();
  assert.deepEqual(saves[0].years[2027].laneSchedule.Assembly, { 2: { from: '09:00', to: '10:30' } });
  await calendarView(page, 'Events');
  assert.equal(await cell('01', 'Assembly').locator('.cal-add').count(), 0);
  await cell('02', 'Assembly').click();
  assert.equal(await field('From').inputValue(), '09:00');
  assert.equal(await field('To').inputValue(), '10:30');
  await fill('From', '09:15');
  await fill('Date', '2027-03-09');
  assert.equal(await field('From').inputValue(), '09:15');
  assert.deepEqual(errors, []);
});

test('Event form shows a single tag prefix, saves free text venues and defaults by first publication', async t => {
  const data = roleCalendar();
  const year = data.years[2027];
  year.events = [];
  year.glossary = ['ICT','CCA'].map(tag => ({id:crypto.randomUUID(), tag, meaning:tag, active:true}));
  const {page, click, field, fill, errors, saves} = await boot('calendar', t, data, 'admin', '2027-01-04T01:00:00Z');
  await page.setViewportSize({width:1366,height:900});
  await calendarView(page, 'Events');
  await click('Add event');
  const layout = await Promise.all(['Date','Until','From','To','Tag','Event name','Repeat'].map(name =>
    field(name).evaluate(node => node.closest('label').getBoundingClientRect().top)));
  assert.equal(layout[0], layout[1]);
  assert.equal(layout[2], layout[3]);
  assert.equal(layout[4], layout[5]);
  assert.ok(layout[0] < layout[2] && layout[2] < layout[4] && layout[4] < layout[6]);
  assert.equal(await field(hiddenLabel).isChecked(), true);
  await page.locator('.cal-hide-event').click({position:{x:10,y:12}});
  assert.equal(await field(hiddenLabel).isChecked(), false);
  await field('Tag').selectOption('ICT');
  await fill('Event name', 'Student briefing');
  await field('Tag').selectOption('CCA');
  assert.equal(await page.locator('.cal-prefix').textContent(), '[CCA]');
  assert.equal(await field('Event name').inputValue(), 'Student briefing');
  await fill('Venue', 'Custom courtyard');
  await click('Apply changes');
  await click('Save');
  await page.getByText('No unsaved edits',{exact:true}).waitFor();
  const event = saves[0].years[2027].events[0];
  assert.equal(event.title, 'Student briefing');
  assert.equal(event.tag, 'CCA');
  assert.equal(event.venue, 'Custom courtyard');
  await click('Publish');
  await click('Show to teachers');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await click('Add event');
  assert.equal(await field(hiddenLabel).isChecked(), false);
  assert.deepEqual(errors, []);
});

test('Venue picker filters room codes and names and preserves custom locations across edits', async t => {
  const data = roleCalendar();
  data.years[2027].events[0].venue = 'Annex, ground floor';
  const rooms = [{unit:'B1-03', name:'Music Room'}, {unit:'D3-08', name:'Science Lab'}];
  const {page, click, fill, field, errors, saves} = await boot('calendar', t, data, 'admin', undefined, true, rooms);
  await page.setViewportSize({width:320,height:680});
  await calendarView(page, 'Events');
  await click('List');
  await click('Edit');
  await click('Choose venues');
  const box = text => page.getByRole('checkbox', { name: text });
  await fill('Search venues', 'uSi');
  await box(/Music Room/).check();
  assert.equal(await box(/Science Lab/).count(), 0);
  await fill('Search venues', 'd3-0');
  await box(/Science Lab/).check();
  assert.equal(await field('Venue').inputValue(), 'Annex, ground floor; B1-03; D3-08');
  assert.equal(await page.locator('dialog[open]').evaluate(d => d.scrollWidth - d.clientWidth), 0);
  await page.keyboard.press('Escape');
  assert.equal(await field('Search venues').isVisible(), false);
  await click('Apply changes');
  await click('Save');
  await page.getByText('No unsaved edits',{exact:true}).waitFor();
  assert.equal(saves[0].years[2027].events[0].venue, 'Annex, ground floor; B1-03; D3-08');
  await click('Edit');
  await click('Choose venues');
  assert.ok(await box(/Music Room/).isChecked());
  await box(/Music Room/).uncheck();
  assert.equal(await field('Venue').inputValue(), 'Annex, ground floor; D3-08');
  await fill('Venue', 'A'.repeat(160));
  assert.equal(await box(/Science Lab/).isChecked(), false);
  await box(/Science Lab/).click();
  assert.equal(await field('Venue').inputValue(), 'A'.repeat(160));
  assert.equal(await box(/Science Lab/).isChecked(), false);
  assert.deepEqual(errors, []);
});

for (const role of ['admin', 'user']) {
  test('Venue keyboard selection keeps the ' + role + ' event form open and preserves punctuation', async t => {
    const data = roleCalendar();
    const legacy = "O’Neill's Hall, L2 (A/B) & Annex + Court #1";
    data.years[2027].events[0].venue = legacy;
    const rooms = [{unit: 'B1-03', name: 'O’Neill Studio'}, {unit: 'D3-08', name: "King's Lab"}];
    const {page, click, fill, field, errors, saves} = await boot('calendar', t, data, role, undefined, true, rooms);
    await page.setViewportSize({width: 320, height: 520});
    if (role === 'admin') {
      await calendarView(page, 'Events');
      await click('List');
      await click('Edit');
    } else {
      await calendarView(page, 'My submissions');
      await click('Propose event');
      await fill('Event name', 'Rehearsal');
      await fill('Venue', legacy);
    }
    await click('Choose venues');
    const panel = page.locator('.cal-venue-options');
    const search = field('Search venues');
    const press = key => page.keyboard.press(key);
    for (const [query, unit] of [["O'Nei", 'B1-03'], ['g’s La', 'D3-08']]) {
      await search.fill(query);
      await press('Enter');
      const choice = panel.getByRole('checkbox');
      assert.equal(await choice.count(), 1);
      assert.match(await choice.locator('..').innerText(), new RegExp(unit));
      await press('Tab'); // Add custom
      await press('Tab');
      assert.ok(await choice.evaluate(node => node === document.activeElement));
      await press('Enter');
      assert.ok(await choice.isChecked());
      assert.equal(saves.length, 0);
      await press('Space');
      assert.equal(await field('Venue').inputValue(), legacy);
    }
    for (const [query, message] of [[legacy, /already selected/], ['Hall; Lab', /directly in Venue/]]) {
      await search.fill(query);
      assert.ok(await panel.getByRole('button', {name: 'Add custom'}).isDisabled());
      assert.match(await panel.getByRole('status').innerText(), message);
    }
    await search.fill("D’Silva's room, west");
    await click('Add custom');
    await press('Escape');
    assert.ok(await field('Choose venues').evaluate(node => node === document.activeElement));
    if (role === 'admin') {
      await click('Apply changes');
      await click('Save');
      await page.getByText('No unsaved edits', {exact:true}).waitFor();
    } else {
      await click('Submit');
      await page.locator('dialog[open]').waitFor({state:'detached'});
    }
    const saved = role === 'admin' ? saves[0].years[2027].events[0] : saves[0].eventRequest;
    assert.equal(saved.venue, legacy + "; D’Silva's room, west");
    assert.deepEqual(errors, []);
  });
}

test('Phone venue search keeps choices visible when the keyboard reduces the viewport', async t => {
  const rooms = Array.from({length:30}, (_,i) => ({unit:'B1-' + i, name:'Room ' + i}));
  const {page, click, errors} = await boot('calendar', t, roleCalendar(), 'admin', undefined, true, rooms);
  await calendarView(page, 'Events');
  for (const [width, height] of [[390,844],[320,680]]) {
    await page.setViewportSize({width, height});
    await click('Add event');
    await page.getByRole('button', {name:'Choose venues'}).tap();
    // Simulate the keyboard before interacting with the results. A Playwright
    // click or fill would scroll the control into view and conceal the defect.
    await page.setViewportSize({width, height:height - 298});
    const state = await page.locator('.cal-venue-options').evaluate(panel => {
      const dialog = panel.closest('dialog').getBoundingClientRect();
      const search = panel.querySelector('input').getBoundingClientRect();
      const list = panel.querySelector('.cal-venue-list').getBoundingClientRect();
      const field = panel.previousElementSibling;
      return {
        focused: document.activeElement === panel.querySelector('input'),
        inline: field.querySelector('input').getBoundingClientRect().right <=
          field.querySelector('button').getBoundingClientRect().left,
        visible: search.top >= dialog.top && list.bottom <= dialog.bottom && list.height >= 44,
      };
    });
    assert.deepEqual(state, {focused:true, inline:true, visible:true}, width + 'px');
    await click('Cancel');
  }
  assert.deepEqual(errors, []);
});

test('Staff can propose a venue from a partial search together with a custom location', async t => {
  const rooms = [{unit:'D3-08', name:'Science Lab', short:'Lab A'}];
  const {page, click, fill, field, errors, saves} = await boot('calendar', t, roleCalendar(), 'user', undefined, false, rooms);
  await calendarView(page, 'My submissions');
  await click('Propose event');
  await fill('Event name', 'Rehearsal');
  await click('Choose venues');
  await fill('Search venues', 'lab a');
  await page.getByRole('checkbox', {name:/Science Lab/}).check();
  await fill('Search venues', 'Courtyard, level 2');
  await click('Add custom');
  assert.equal(await field('Venue').inputValue(), 'D3-08; Courtyard, level 2');
  await fill('Search venues', 'courtyard, Level 2');
  assert.equal(await page.getByRole('button', {name:'Add custom'}).isDisabled(), true);
  await click('Done');
  await click('Submit');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(saves[0].eventRequest.venue, 'D3-08; Courtyard, level 2');
  assert.deepEqual(errors, []);
});

test('Find date or event matches tagged titles and spans while Weekly retains full weeks', async t => {
  const data = weeklyFixture();
  Object.assign(data.years[2027].events[0], {title:'Student briefing',tag:'CCA',end:'2027-01-12'});
  const {page, click, fill, errors} = await boot('calendar',t,data,'admin','2027-01-04T01:00:00Z');
  const rows = page.locator('tbody tr');
  const search = text => fill('Find date or event', text);
  await search('sTudEnt');
  assert.equal(await rows.count(),2);
  assert.equal(await page.locator('.cal-found-event').count(),9);
  assert.equal(await page.locator('tbody .cal-cell').count(),14);
  await search('Separate title');
  assert.equal(await rows.count(),0);
  await search('11/01/2027');
  assert.equal(await rows.count(),1);
  await calendarView(page,'Events');
  await search('[cca]');
  assert.equal(await rows.count(),9);
  await search('student');
  assert.equal(await rows.count(),9);
  await search('01/2027');
  assert.equal(await rows.count(),31);
  await click('Clear');
  assert.equal(await rows.count(),365);
  assert.deepEqual(errors, []);
});

test('A phone search reveals a late event in a busy day without moving focus', async t => {
  const data = weeklyFixture();
  const day = data.years[2027];
  day.events = Array.from({length:12}, (_, i) => ({
    ...day.events[0], id: crypto.randomUUID(), start:'2027-01-10', end:'2027-01-10',
    title: i === 11 ? 'Student review' : 'Early meeting ' + i,
    from: (i + 7).toString().padStart(2,'0') + ':00', to: (i + 7).toString().padStart(2,'0') + ':30'
  }));
  const {page, fill, errors} = await boot('calendar', t, data, 'admin', '2027-01-04T01:00:00Z', true);
  await page.setViewportSize({width:320,height:680});
  for (const view of ['Weekly view','Events']) {
    await calendarView(page, view);
    await fill('Find date or event','');
    await fill('Find date or event','Student review');
    const status = await page.locator('.cal-found-event').evaluate(node => {
      const sheet = node.closest('.sheet-scroll');
      const area = sheet.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      const pinned = node.closest('tr').querySelector('.sheet-pin');
      return {
        visible: box.bottom <= area.bottom + 1 && box.top >= sheet.querySelector('thead').getBoundingClientRect().bottom - 1 &&
          box.left >= (pinned?.getBoundingClientRect().right ?? area.left) - 1 && box.right <= area.right + 1,
        stillTyping: document.activeElement.type === 'search',
      };
    });
    assert.deepEqual(status, {visible:true,stillTyping:true},view);
  }
  assert.deepEqual(errors, []);
});

for (const keyed of [true, false]) {
  test('Calendar Excel protects renamed private events and venue visibility ' + (keyed ? 'with IDs' : 'in legacy files'), async t => {
    const { default: Excel } = await import('exceljs');
    const { apply, view } = await import('../server/suite-calendar.mjs');
    const { feed } = await import('../public/suite-calendar-google.js');
    const initial = roleCalendar();
    const hidden = initial.years[2027].events[0];
    Object.assign(hidden, { title:'Tentative', hidden:true, audience:'Staff and parents',
      parentText:'Tentative family title', notes:'Private planning', description:'Staff description' });
    const protectedRoom = {...hidden, id:crypto.randomUUID(), title:'Training', hidden:false,
      staffVenueOnly:true, parentText:'Training day', venue:'Private laboratory'};
    initial.years[2027].events.push(protectedRoom);
    const actor = {role:keyed ? 'admin' : 'power', email:'test@gsps.edu.sg'};
    const {page, click, saves, errors} = await boot('calendar',t,initial,actor.role);
    await calendarView(page,'Events');
    await click('List');
    const pending = page.waitForEvent('download');
    await click('Export Excel');
    await click('Export All');
    const book = new Excel.Workbook();
    await book.xlsx.readFile(await (await pending).path());
    const sheet = book.worksheets[0];
    const last = sheet.columnCount;
    assert.equal(sheet.getCell(1,last).value,'_PlanRowId');
    assert.equal(sheet.getColumn(last).hidden,true);
    if (!keyed) sheet.spliceColumns(last,1);
    sheet.eachRow((row,i) => {
      if (i === 1) return;
      if (row.getCell(5).value === 'Tentative') row.getCell(5).value = 'Tentative revised';
      else if (keyed) {
        row.getCell(1).value = '2027-01-05';
        row.getCell(2).value = '2027-01-05';
      } else row.getCell(7).value = 'Private annex';
    });
    if (keyed) sheet.addRow(['2027-01-04','2027-01-04','','','Unknown copy','Day','Private room',
      'Staff and parents','Unknown family title','','Private planning',crypto.randomUUID()]);
    await click('Import Excel');
    await page.getByLabel('Workbook (.xlsx)').setInputFiles({name:'events.xlsx',
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer:Buffer.from(await book.xlsx.writeBuffer())});
    await page.getByRole('button',{name:'Apply events'}).waitFor();
    assert.match(await page.getByRole('dialog').innerText(), /Unmatched rows.*hidden.*staff only/);
    await click('Apply events');
    await click('Save');
    await page.getByText('No unsaved edits',{exact:true}).waitFor();
    const saved = apply(saves[0],initial,actor);
    const rows = saved.years[2027].events;
    assert.equal(rows.length,3);
    const original = rows.find(e=>e.id === hidden.id);
    assert.equal(original.title,keyed ? 'Tentative revised' : 'Tentative');
    assert.equal(original.hidden,true);
    assert.equal(original.description,'Staff description');
    const updated = rows.find(e=>e.id === protectedRoom.id);
    assert.equal(updated.staffVenueOnly,true);
    assert.equal(updated.start,keyed ? '2027-01-05' : '2027-01-04');
    assert.equal(updated.venue,keyed ? 'Private laboratory' : 'Private annex');
    const added = rows.find(e=>e.id !== hidden.id && e.id !== protectedRoom.id);
    assert.equal(added.hidden,true);
    assert.equal(added.staffVenueOnly,true);
    const live = apply({publishYear:'2027',visible:true},saved,actor);
    const staff = view(live,{role:'user'});
    assert.deepEqual(staff.years[2027].events.map(e=>e.title),['Training']);
    assert.doesNotMatch(JSON.stringify(staff),/Private planning/);
    const parent = feed(live.years[2027].published,'parent','2027');
    assert.deepEqual(parent.map(e=>[e.summary,e.location]),[['Training day','']]);
    assert.deepEqual(errors,[]);
  });
}

test('Calendar Excel lets staff repair unavailable dates, invalid times and missing parent titles before staging', async t => {
  const {default: Excel} = await import('exceljs');
  const initial = roleCalendar();
  initial.years[2027].lanes.push('Assembly');
  const {page, click, saves} = await boot('calendar', t, initial, 'power');
  await calendarView(page,'Events');
  await click('List');
  const pending = page.waitForEvent('download');
  await click('Export Excel');
  await click('Export All');
  const book = new Excel.Workbook();
  await book.xlsx.readFile(await (await pending).path());
  const sheet = book.worksheets[0];
  const row = sheet.addRow(['2027-01-05','2027-01-05','08:30','09:00','Family day','Assembly',
    'Hall','Staff and parents','','','']);
  const upload = async () => page.getByLabel('Workbook (.xlsx)').setInputFiles({
    name:'events.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await book.xlsx.writeBuffer()),
  });
  await click('Import Excel');
  await upload();
  const problem = page.getByRole('dialog').getByRole('alert');
  const repair = (key,value)=>page.getByLabel(key+' in import row 2',{exact:true}).fill(value);
  await problem.filter({hasText:'Assembly is unavailable'}).waitFor();
  await repair('Category','Day');
  await repair('To','07:00');
  await click('Check changes');
  assert.match(await problem.innerText(),/end after the start/);
  await repair('To','09:00');
  await click('Check changes');
  assert.match(await problem.innerText(),/parent event title/);
  assert.equal(saves.length,0);
  await repair('Parent title','Join us');
  await click('Check changes');
  await click('Apply events');
  assert.equal(saves.length,0);
  await click('Save');
  await page.getByText('No unsaved edits',{exact:true}).waitFor();
  const added = saves[0].years[2027].events.at(-1);
  assert.equal(added.hidden,true);
  assert.equal(added.parentText,'Join us');
  assert.equal(added.to,'09:00');
  assert.equal(added.lane,'Day');
  // A full year can exceed the generic 500 row spreadsheet limit.
  row.getCell(6).value='Day';
  row.getCell(9).value='Join us';
  for (let n=1;n<=499;n++) sheet.addRow(row.values).getCell(5).value='Family day '+n;
  await click('Import Excel');
  await upload();
  await page.getByRole('button',{name:'Apply events'}).waitFor();
  await click('Cancel');
  assert.equal(saves.length,1);
  assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isDisabled(),true);
});

test('Calendar Excel checks year and exact new duplicates before preview without merging distinct venues', async t => {
  const { default: Excel } = await import('exceljs');
  const { apply } = await import('../server/suite-calendar.mjs');
  const initial = roleCalendar();
  initial.years[2027].events[0].notes = '';
  const { page, click, saves, errors } = await boot('calendar', t, initial, 'power');
  await calendarView(page, 'Events');
  await click('List');
  const pending = page.waitForEvent('download');
  await click('Export Excel');
  await click('Export All');
  const book = new Excel.Workbook();
  await book.xlsx.readFile(await (await pending).path());
  const sheet = book.worksheets[0];
  const copy = sheet.getRow(2);
  copy.getCell(5).value = 'Workshop';
  copy.getCell(12).value = crypto.randomUUID();
  await click('Import Excel');
  const upload = async () => page.getByLabel('Workbook (.xlsx)').setInputFiles({
    name:'events.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await book.xlsx.writeBuffer()),
  });
  const rejected = async message => {
    await upload();
    await page.getByText(message, {exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Apply events'}).count(), 0);
    assert.equal(saves.length, 0);
  };
  copy.getCell(1).value = '2026-12-31';
  await rejected('Workshop: Choose dates within 2027.');
  copy.getCell(1).value = '2027-01-04';
  copy.getCell(2).value = '2028-01-01';
  await rejected('Workshop: Choose dates within 2027.');
  copy.getCell(2).value = '2027-01-04';
  const other = sheet.addRow(copy.values);
  other.getCell(12).value = '';
  await rejected('Duplicate new event Workshop on 2027-01-04. Keep one copy.');
  other.getCell(7).value = 'Library';
  sheet.addRow(other.values).getCell(5).value = 'Briefing';
  await upload();
  await click('Apply events');
  await click('Save');
  await page.getByText('No unsaved edits',{exact:true}).waitFor();
  const saved = apply(saves[0],initial,{role:'power',email:'test@gsps.edu.sg'});
  assert.deepEqual(saved.years[2027].events.filter(e => e.hidden).map(e => [e.title,e.venue]),
    [['Workshop','Hall'],['Workshop','Library'],['Briefing','Library']]);
  assert.deepEqual(errors,[]);
});
