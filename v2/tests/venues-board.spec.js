import { signIn } from '../server/auth.mjs';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { clock, periodCount } from '../public/lord-schedule.js';
import { validate, view } from '../server/suite-venues.mjs';

// Use the real suite shell, projections and validator. Intercept all traffic in memory.
const origin = 'https://example.invalid';
const today = '2027-02-01';
const person = (role) => ({ role, email: 'example.' + role + '@gsps.edu.sg' });
const room = (unit, name, extra = {}) => ({
  id: randomUUID(),
  unit,
  name,
  capacity: 10,
  buffer: 0,
  enabled: true,
  notes: '',
  link: '',
  ...extra,
});
const button = (root, name) => root.getByRole('button', { name, exact: true });
const cells = (page, venue) => page.locator('button.grid-cell[data-venue="' + venue.id + '"]');

async function fixture(page, role = 'user', extra = [], setup = {}) {
  const hall = room('A1', 'Hall'),
    linked = room('A2', 'Annex', { link: hall.id, buffer: 10 });
  const studio = room('B1', 'Studio', { owners: [person('power').email], ...setup.studio }),
    closed = room('C1', 'Lab', { enabled: false });
  if (setup.retiredLink) {
    studio.link = hall.id;
    hall.enabled = false;
  }
  const other = {
    id: randomUUID(),
    room: hall.id,
    date: today,
    from: '09:00',
    to: '09:30',
    kind: 'Booking',
    purpose: 'Private meeting',
    size: 4,
    owner: person('admin').email,
    status: 'Confirmed',
    series: '',
  };
  let data = setup.empty
    ? { rooms: [], bookings: [] }
    : { rooms: [hall, linked, studio, closed, ...extra], bookings: [other] };
  let user = person(role),
    revision = 7;
  const options = {
    powerUsers: [person('power').email],
    deployedIds: setup.deployed ? [studio.id] : undefined,
  };
  if (setup.reusedUnit) {
    const replacement = room(hall.unit, 'Replacement');
    linked.enabled = false;
    data.rooms.unshift(replacement);
    options.deployedIds.push(replacement.id);
  }
  const state = () => ({
    user,
    revision,
    data: view(data, user, options),
    deployedIds: options.deployedIds,
    access:
      user.role === 'admin' ? { members: ['power', 'user', 'admin'].map(person), history: [] } : undefined,
    occupancy: setup.roster
      ? {
          rooms: [studio.id],
          times: setup.periodTimes ?? Array.from({ length: periodCount }, (_, i) => [clock(i), clock(i + 1)]),
          days: { [today]: { 0: setup.periodMask ?? (1 << 4) } },
          sources: { [today]: setup.source },
        }
      : [],
  });
  if (setup.midnight || setup.time) await page.clock.install({ time: new Date(today + 'T' + (setup.time || '23:59:30') + '+08:00') });
  else await page.clock.setFixedTime(new Date((setup.today || today) + 'T08:00:00+08:00'));
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (setup.backend && ['/v2/venues/api/state','/v2/venues/api/save'].includes(url.pathname)) {
      const op=url.pathname.split('/').at(-1);
      try {return route.fulfill({json:setup.backend(user,op,op==='save' ? req.postDataJSON() : undefined)});}
      catch (error) {return route.fulfill({status:error.status || 400,json:{error:error.message}});}
    }
    if (url.pathname === '/v2/venues/api/state') return route.fulfill({ json: state() });
    if (url.pathname === '/v2/venues/api/save') {
      const body = req.postDataJSON();
      if (req.method() !== 'POST' || body.revision !== revision || body.expectedActor !== user.email)
        return route.fulfill({ status: 409, json: { error: 'Stale booking' } });
      try {
        validate(body.data, data, user, options);
      } catch (err) {
        return route.fulfill({ status: 400, json: { error: err.message } });
      }
      revision++;
      data = body.data;
      return route.fulfill({ json: state() });
    }
    if (url.pathname === '/v2/api/session') return route.fulfill({ json: { enabled: true, ...user } });
    if (!/^\/v2\/venues\/([a-z0-9.-]+\.(js|css))?$/.test(url.pathname)) return route.abort();
    const file = url.pathname.slice('/v2/venues/'.length) || 'suite.html';
    const contentType = file.endsWith('.css')
      ? 'text/css'
      : file.endsWith('.js')
        ? 'text/javascript'
        : 'text/html';
    return route.fulfill({
      contentType,
      body: await readFile(new URL('../public/' + file, import.meta.url)),
    });
  });
  await page.goto(origin + '/v2/venues/');
  return {
    hall,
    linked,
    studio,
    closed,
    other,
    read: () => data,
    concurrentSave() {
      revision++;
    },
    async as(next) {
      user = person(next);
      await page.reload();
    },
  };
}

test('Venues Users explains the last owner rule for role changes and removal',async({page})=>{
  const {read}=await fixture(page,'admin',[],{studio:{restricted:false}});
  const original=structuredClone(read());
  await button(page,'Users').click();
  const member=page.getByRole('row').filter({hasText:person('power').email});
  for(const action of ['Change role','Delete']) {
    await button(member,action).click();
    const dialog=page.getByRole('dialog');
    await expect(dialog).toContainText('Any room that loses its last owner closes for bookings.');
    await expect(dialog).not.toContainText('special room');
    await button(dialog,'Cancel').click();
  }
  expect(read()).toEqual(original);
});

test('Venues keeps private occupancy anonymous and blocks linked room conflicts across a range', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { hall, linked, closed, read } = await fixture(page);
  await expect(button(page, 'Book a venue')).toBeVisible();
  for (const name of [
    'Users',
    'Approvals',
    'All bookings',
    'Room settings',
    'Add closure',
    'Block timetable',
  ])
    await expect(button(page, name)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Private meeting');
  await expect(page.locator('body')).not.toContainText(person('admin').email);
  const spaces = cells(page, linked);
  await expect(spaces.nth(4)).toBeDisabled();
  await expect(spaces.nth(3)).toBeDisabled();
  await expect(spaces.nth(5)).toBeDisabled();
  await expect(cells(page, hall).nth(3)).toBeEnabled();
  await expect(cells(page, closed).and(page.locator(':enabled'))).toHaveCount(0);
  await spaces.nth(2).click();
  await spaces.nth(6).click();
  await expect(spaces.nth(4)).not.toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Review booking')).toBeDisabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(read().bookings).toHaveLength(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1);
});

test('Staff can request a series, recover from rejection and see an approval after reload', async ({
  page,
}) => {
  const { studio, other, read, as } = await fixture(page);
  const slots = cells(page, studio);
  await slots.nth(2).press('Enter');
  await slots.nth(3).press('Space');
  await expect(slots.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(slots.nth(3)).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Repeating').click();
  await page.getByLabel('Purpose or preparation').fill('Practice');
  await button(page, 'Review booking').click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Booked for')).toHaveCount(0);
  await expect(modal.getByLabel('Purpose')).toHaveValue('Practice');
  await expect(modal.getByLabel('Number of weekly occurrences')).toHaveValue('2');
  await expect(modal.getByLabel('Start', { exact: true })).toHaveValue('08:00');
  await expect(modal.getByLabel('End', { exact: true })).toHaveValue('09:00');
  await modal.getByLabel('Group size').fill('11');
  await button(modal, 'Request approval').click();
  await expect(modal.getByRole('alert')).toContainText('capacity');
  await expect(modal.getByLabel('Number of weekly occurrences')).toHaveValue('2');
  expect(read().bookings).toHaveLength(1);
  await modal.getByLabel('Group size').fill('6');
  await button(modal, 'Request approval').click();
  await expect(modal).toHaveCount(0);
  const [privateBooking, first, second] = read().bookings;
  expect(privateBooking).toEqual(other);
  expect(first).toMatchObject({
    room: studio.id,
    owner: person('user').email,
    status: 'Pending',
    purpose: 'Practice',
    date: today,
    size: 6,
  });
  expect(first.series).toBeTruthy();
  expect(second).toMatchObject({ series: first.series, date: '2027-02-08', status: 'Pending' });
  expect(second.id).not.toBe(first.id);
  await as('power');
  await expect(button(page, 'Room settings')).toHaveCount(0);
  await button(page, 'Approvals').click();
  await button(page, 'Approve').first().click();
  await button(modal, 'Approve').click();
  await expect(modal).toHaveCount(0);
  await as('user');
  await button(page, 'My bookings').click();
  await expect(page.locator('tbody')).toContainText('Confirmed');
  await expect(page.locator('tbody')).toContainText('Pending');
  expect(read().bookings[1]).toEqual({ ...first, status: 'Confirmed' });
  expect(read().bookings[2]).toEqual(second);
  const show = page.getByLabel('Show', { exact: true });
  await show.selectOption('Pending');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('2027-02-08');
  await page.getByLabel('To date', { exact: true }).fill(today);
  await expect(page.locator('tbody')).not.toContainText('Practice');
  await button(page, 'Clear filters').click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await button(page, 'Cancel remaining').first().click();
  await button(modal, 'Cancel series').click();
  await expect(modal).toHaveCount(0);
  await page.reload();
  await button(page, 'My bookings').click();
  await expect(page.getByRole('cell', { name: 'Cancelled', exact: true })).toHaveCount(2);
  expect(read().bookings[0]).toEqual(other);
});

test('A weekly booking keeps the original first date ahead and a reordered legacy request still needs approval', async ({ page }) => {
  const { studio, read, as } = await fixture(page, 'user', [], { studio: { restricted: false } });
  await cells(page, studio).nth(2).click();
  await button(page, 'Repeating').click();
  await button(page, 'Review booking').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Save').click();
  await expect(dialog).toHaveCount(0);
  await button(page, 'My bookings').click();
  await button(page, 'Amend').first().click();
  const date = dialog.getByLabel('Date', { exact: true });
  await date.fill('2027-02-15');
  await button(dialog, 'Save').click();
  await expect(dialog.getByRole('alert')).toContainText('first occurrence');
  await expect(date).toHaveValue('2027-02-15');
  expect(read().bookings[1].date).toBe(today);
  await date.fill('2027-02-02');
  await button(dialog, 'Save').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[1]).toMatchObject({ date: '2027-02-02', status: 'Confirmed' });

  // Simulate a series saved out of order by the previous release.
  read().bookings[1].date = '2027-02-15';
  await page.reload();
  await button(page, 'My bookings').click();
  await button(page, 'Amend').first().click();
  await expect(date).toHaveValue('2027-02-08');
  await expect(dialog).toContainText('Changes to this occurrence need approval');
  await dialog.getByLabel('Purpose').fill('Rescheduled practice');
  await button(dialog, 'Request approval').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[2]).toMatchObject({ purpose: 'Rescheduled practice', status: 'Pending' });
  await as('power');
  await button(page, 'Approvals').click();
  await button(page, 'Approve').click();
  await button(dialog, 'Approve').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[2].status).toBe('Confirmed');
});

test('A reassigned holder can amend an approved later occurrence without seeing the original holder', async ({ page }) => {
  const { studio, read } = await fixture(page, 'user', [], { studio: { restricted: false } });
  const original = read().bookings[0];
  Object.assign(original, { room: studio.id, series: randomUUID() });
  read().bookings.push({
    ...original, id: randomUUID(), date: '2027-02-08', purpose: 'New holder', owner: person('user').email,
  });
  await page.reload();
  await button(page, 'My bookings').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).not.toContainText(original.purpose);
  await button(page, 'Amend').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Purpose').fill('Revised by holder');
  await button(dialog, 'Request approval').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[1]).toMatchObject({ status: 'Pending', purpose: 'Revised by holder' });
  expect(read().bookings[0]).toEqual(original);
  expect(read()).not.toHaveProperty('approvalOnAmend');
});

test('Admin can remove a closed local room but cannot delete a room with active bookings or a deployed venue', async ({
  page,
}) => {
  const { read, hall, other, closed } = await fixture(page, 'admin', [], { deployed: true });
  await button(page, 'Room settings').click();
  const row = (name) => page.getByRole('row').filter({ hasText: name });
  await expect(button(row('Hall'), 'Delete')).toHaveCount(0);
  await expect(button(row('Studio'), 'Delete')).toHaveCount(0);
  await button(row('Lab'), 'Delete').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('C1 · Lab');
  await button(dialog, 'Cancel').click();
  expect(read().rooms).toContainEqual(closed);
  await button(row('Lab'), 'Edit').click();
  const edit = page.getByRole('dialog', { name: 'Edit venue' });
  await button(edit, 'Delete venue').click();
  const confirm = page.getByRole('dialog', { name: 'Delete venue?' });
  await button(confirm, 'Cancel').click();
  await expect(edit).toBeVisible();
  await button(edit, 'Delete venue').click();
  await button(confirm, 'Delete permanently').click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await button(page, 'Room settings').click();
  await expect(row('Lab')).toHaveCount(0);
  expect(read().rooms[0]).toEqual(hall);
  expect(read().bookings).toEqual([other]);
});

test('Closures and timetable blocks persist and ordinary staff see only availability', async ({ page }) => {
  const { studio, read, as } = await fixture(page, 'admin');
  await button(page, 'Room dashboard').click();
  for (const [action, reason, from, to] of [
    ['Add closure', 'Maintenance', '08:00', '09:00'],
    ['Block timetable', 'Reserved lesson', '10:00', '10:30'],
  ]) {
    await button(page, action).click();
    const modal = page.getByRole('dialog');
    await modal.getByLabel('Venue', { exact: true }).selectOption(studio.id);
    await modal.getByLabel('Reason').fill(reason);
    await modal.getByLabel('Start').fill(from);
    await modal.getByLabel('End').fill(to);
    await button(modal, 'Save').click();
    await expect(modal).toHaveCount(0);
  }
  expect(
    read()
      .bookings.slice(1)
      .map((b) => b.kind),
  ).toEqual(['Closure', 'Timetable']);
  await as('user');
  await button(page, 'Room dashboard').click();
  for (const name of ['Add closure', 'Block timetable', 'Settings'])
    await expect(button(page, name)).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: 'Studio' });
  await expect(row).toContainText('Busy');
  await expect(row).not.toContainText(/Maintenance|Reserved lesson/);
  await button(page, 'Clear rooms').click();
  await page.getByLabel('Find rooms').fill('studio');
  await expect(page.locator('.room-choices input')).toHaveCount(1);
  await button(page, 'Select filtered').click();
  const entries = page.locator('.booking-row');
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText('Occupied');
  await expect(page.locator('body')).not.toContainText(/Maintenance|Reserved lesson/);
  await page.getByLabel('Find rooms').fill('Hall');
  await button(page, 'Select filtered').click();
  await expect(entries).toHaveCount(3);
  await button(page, 'Clear rooms').click();
  await expect(entries).toHaveCount(0);
});

test('A stale room edit keeps the input open and cannot overwrite a later save', async ({ page }) => {
  const { concurrentSave, read, hall } = await fixture(page, 'admin');
  await button(page, 'Room settings').click();
  await button(page.getByRole('row').filter({ hasText: 'Hall' }), 'Edit').click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Venue name').fill('Renamed hall');
  concurrentSave();
  await button(modal, 'Save changes').click();
  await expect(modal.getByRole('alert')).toContainText('Stale booking');
  await expect(modal.getByLabel('Venue name')).toHaveValue('Renamed hall');
  expect(read().rooms[0]).toEqual(hall);
});

test('A large register filters by room and catches a clash in a later week before review', async ({
  page,
}) => {
  const extra = Array.from({ length: 139 }, (_, i) => room('R' + i, 'Classroom ' + i));
  const { hall, read } = await fixture(page, 'user', extra);
  const search = page.getByLabel('Find a room');
  await expect(page.locator('.timetable tbody tr')).toHaveCount(142);
  await button(page,'Show closed rooms (1)').click();
  await expect(page.locator('.timetable tbody tr')).toHaveCount(143);
  await search.fill('hall');
  await expect(page.locator('.timetable tbody tr:visible')).toHaveCount(1);
  await page.getByLabel('Booking date', { exact: true }).fill('2027-01-25');
  await cells(page, hall).nth(4).click();
  await expect(button(page, 'Review booking')).toBeEnabled();
  await button(page, 'Repeating').click();
  await expect(button(page, 'Review booking')).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText(today);
  await button(page, 'Single').click();
  await button(page, 'Review booking').click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Number of weekly occurrences')).toHaveValue('1');
  await expect(modal.getByLabel('Start', { exact: true })).toHaveValue('09:00');
  await expect(modal.getByLabel('End', { exact: true })).toHaveValue('09:30');
  await button(modal, 'Cancel').click();
  expect(read().bookings).toHaveLength(1);
});

test('UAT 20. Empty register explains how to add rooms without a published Deploy list', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { read, as } = await fixture(page, 'admin', [], { empty: true, venues: [] });
  const view = page.locator('.venue-board');
  for (const tab of ['Book a venue', 'Room settings', 'Room dashboard']) {
    await button(page, tab).click();
    await expect(view).toContainText('No rooms are published in Deploy.');
    await expect(button(page, 'Copy from Deploy')).toHaveCount(0);
    await expect(button(page, 'Add venue')).toBeVisible();
  }
  await button(page, 'Add venue').click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByLabel('Open for bookings')).toHaveValue('No');
  await button(modal, 'Cancel').click();
  expect(read().rooms).toHaveLength(0);
  for (const role of ['power', 'user']) {
    await as(role);
    await expect(view).toContainText('Ask a Venues administrator to add rooms.');
    for (const action of ['Add venue', 'Copy from Deploy', 'Room settings'])
      await expect(button(page, action)).toHaveCount(0);
  }
});

test('Published rooms appear automatically, keep Deploy identifiers and accept only Power Users as owners', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { read, studio } = await fixture(page, 'admin', [], {
    deployed: true,
    studio: { enabled: false, owners: [] },
  });
  await button(page,'Show closed rooms (1)').click();
  await expect(page.locator('.timetable tbody tr')).toHaveCount(1);
  await button(page, 'Room settings').click();
  await expect(button(page, 'Add venue')).toHaveCount(0);
  await expect(button(page, 'Copy from Deploy')).toHaveCount(0);
  await button(page.getByRole('row').filter({ hasText: 'Studio' }), 'Edit').click();
  const modal = page.getByRole('dialog');
  for (const name of ['Unit number', 'Venue name']) await expect(modal.getByLabel(name)).not.toBeEditable();
  await modal.getByLabel('Open for bookings').selectOption('Yes');
  await expect(modal.getByLabel('Booking policy')).toBeHidden();
  await modal.getByLabel('Room ownership').selectOption('assigned');
  await expect(modal.getByLabel('Booking policy')).toHaveValue('approval');
  await expect(modal.getByRole('checkbox')).toHaveCount(1);
  expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button(modal, 'Save changes').click();
  await expect(modal.getByRole('alert')).toContainText('Power User');
  await modal.getByLabel(person('power').email).check();
  await button(modal, 'Save changes').click();
  await expect(modal).toHaveCount(0);
  await page.reload();
  await expect(cells(page, studio).first()).toBeEnabled();
  expect(read().rooms.find((r) => r.id === studio.id)).toMatchObject({
    special: false,
    restricted: true,
    owners: [person('power').email],
  });
});

test('UAT 18. A successful save closes the dialog and leaves one booking after reload', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { studio, read } = await fixture(page, 'admin', [], { studio: { restricted: false } });
  await cells(page, studio).nth(3).click();
  await page.getByLabel('Purpose or preparation').fill('One rehearsal');
  await button(page, 'Review booking').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Save').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#connection')).toHaveText('Booking saved.');
  await page.reload();
  await button(page, 'My bookings').click();
  await expect(page.getByRole('row').filter({ hasText: 'One rehearsal' })).toHaveCount(1);
  expect(read().bookings.filter((r) => r.purpose === 'One rehearsal')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('Periods use inclusive end numbers, detect an old off grid buffer and block timetable conflicts in review', async ({
  page,
}) => {
  const { studio, read, other, linked } = await fixture(page, 'user', [], {
    studio: { restricted: false },
    roster: true,
  });
  read().bookings.push({ ...other, id: randomUUID(), from: '06:10', to: '06:55' });
  await page.reload();
  await expect(cells(page, linked).first()).toHaveText('Buffer');
  await expect(cells(page, studio).nth(4)).toHaveText('Timetable');
  await expect(cells(page, studio).nth(4)).toBeDisabled();
  await cells(page, studio).nth(2).click();
  const start = page.getByLabel('Start time', { exact: true }),
    end = page.getByLabel('End time', { exact: true });
  await expect(start.locator('option')).toHaveCount(22);
  await expect(start.locator('option:checked')).toHaveText('P2 · 08:00');
  await expect(end.locator('option:checked')).toHaveText('P2 · 08:30');
  await expect(end.locator('option').last()).toHaveText('P21 · 18:00');
  await button(page, 'Review booking').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('End', { exact: true }).selectOption('09:30');
  await button(dialog, 'Save').click();
  await expect(dialog.getByRole('alert')).toContainText('Timetable conflict');
  await dialog.getByLabel('End', { exact: true }).selectOption('09:00');
  await button(dialog, 'Save').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.at(-1)).toMatchObject({ from: '08:00', to: '09:00', status: 'Confirmed' });
  expect(read().bookings.some((b) => b.source === 'Roster')).toBe(false);
  await button(page, 'My bookings').click();
  await expect(page.locator('tbody')).toContainText('P3 · 09:00');
});

test('A cleared date leaves a visible day on the booking grid and dashboard', async ({ page }) => {
  await fixture(page);
  for (const [tab, label] of [
    ['Book a venue', 'Booking date'],
    ['Room dashboard', 'Date'],
  ]) {
    await button(page, tab).click();
    const date = page.getByLabel(label, { exact: true });
    await date.fill('2027-02-12');
    await date.fill('');
    await date.blur();
    await expect(date).toHaveValue('2027-02-12');
    await date.focus();
    await date.press('ArrowRight');
    await date.press('ArrowRight');
    await date.pressSequentially('2028');
    await expect(date).toHaveValue('2028-02-12');
  }
});

test('Changing day keeps the room filter, focus and an accurate single grid', async ({ page }) => {
  const { linked } = await fixture(page);
  const slot = cells(page, linked).nth(4);
  const picker = page.getByLabel('Booking date', { exact: true });
  const search = page.getByLabel('Find a room');
  await search.fill('Annex');
  await expect(slot).toBeDisabled();
  await picker.focus();
  await picker.fill('2027-02-02');
  await expect(picker).toBeFocused();
  await expect(slot).toBeEnabled();
  await expect(slot).toHaveAccessibleName(/Available$/);
  await expect(search).toHaveValue('Annex');
  await expect(page.locator('.timetable tbody tr:visible')).toHaveCount(1);
  await slot.click();
  await expect(button(page, 'Review booking')).toBeEnabled();
  await button(page, 'Today').click();
  await expect(picker).toHaveValue(today);
  await expect(page.getByRole('table', { name: 'Venue availability for ' + today })).toHaveCount(1);
  await expect(slot).toBeDisabled();
  await expect(slot).toHaveAccessibleName(/Booked$/);
  await expect(slot).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Review booking')).toBeDisabled();
  await picker.fill('');
  await expect(picker).toBeFocused();
  await expect(page.getByRole('table', { name: 'Venue availability for ' + today })).toHaveCount(1);
  await picker.blur();
  await expect(picker).toHaveValue(today);
});

test('An idle booking page saves a fresh request on the new Singapore day', async ({ page }) => {
  const { studio, read } = await fixture(page, 'user', [], { midnight: true });
  const search = page.getByLabel('Find a room');
  await search.fill('Studio');
  await page.clock.fastForward(75000);
  await expect(page.getByLabel('Booking date', { exact: true })).toHaveValue('2027-02-02');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Studio');
  await cells(page, studio).nth(3).press('Enter');
  await page.getByLabel('Purpose or preparation').fill('Rehearsal');
  await button(page, 'Review booking').click();
  await button(page.getByRole('dialog'), 'Request approval').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(read().bookings.at(-1)).toMatchObject({ room: studio.id, date: '2027-02-02', status: 'Pending' });
});

test('A prior manual date stays selected across midnight and Today resumes the current day', async ({
  page,
}) => {
  await fixture(page, 'user', [], { midnight: true });
  const picker = page.getByLabel('Booking date', { exact: true });
  await picker.fill('2027-01-29');
  await picker.blur();
  await page.clock.fastForward(75000);
  await expect(picker).toHaveValue('2027-01-29');
  await expect(page.getByText(/Today is 2027-02-02 in Singapore/)).toBeVisible();
  await button(page, 'Today').click();
  await expect(picker).toHaveValue('2027-02-02');
  await expect(page.getByText(/earlier booking date/)).toHaveCount(0);
});

test('Singapore midnight preserves the weekly draft and warns in the open review dialog', async ({
  page,
}) => {
  const { studio } = await fixture(page, 'user', [], { midnight: true });
  await cells(page, studio).nth(2).press('Enter');
  await button(page, 'Repeating').click();
  await page.getByLabel('Weeks').fill('3');
  await page.getByLabel('Purpose or preparation').fill('Draft rehearsal');
  await button(page, 'Review booking').press('Enter');
  const dialog = page.getByRole('dialog');
  const purpose = dialog.getByLabel('Purpose');
  await purpose.fill('Revised rehearsal');
  await page.clock.fastForward(75000);
  await expect(purpose).toBeFocused();
  await expect(purpose).toHaveValue('Revised rehearsal');
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue(today);
  await expect(dialog.getByLabel('Number of weekly occurrences')).toHaveValue('3');
  await expect(dialog.getByRole('status')).toContainText('2027-02-02');
  await dialog.getByLabel('Date', { exact: true }).fill('2027-02-02');
  await expect(dialog.getByRole('status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Purpose or preparation')).toHaveValue('Draft rehearsal');
  await expect(page.getByLabel('Booking date', { exact: true })).toHaveValue(today);
  await expect(page.getByText(/Today is 2027-02-02 in Singapore/)).toBeVisible();
});

test('My bookings updates Upcoming and defaults new requests to the new date', async ({ page }) => {
  const { read, other } = await fixture(page, 'user', [], { midnight: true });
  read().bookings = [today, '2027-02-02'].map((date) => ({
    ...other,
    id: randomUUID(),
    date,
    owner: person('user').email,
  }));
  await page.reload();
  await button(page, 'My bookings').click();
  await page.getByLabel('Show', { exact: true }).selectOption('Upcoming');
  const rows = page.locator('.sheet-grid tbody tr');
  await expect(rows).toHaveCount(2);
  await page.clock.fastForward(75000);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('2027-02-02');
  await button(page, 'Book venue').click();
  await expect(page.getByRole('dialog').getByLabel('Date', { exact: true })).toHaveValue('2027-02-02');
});

test('Filtering a selected venue out clears the room and range anchor but keeps preparation', async ({
  page,
}) => {
  const { studio } = await fixture(page);
  await cells(page, studio).nth(2).press('Enter');
  await page.getByLabel('Purpose or preparation').fill('Keep this purpose');
  await expect(button(page, 'Review booking')).toBeEnabled();
  const search = page.getByLabel('Find a room');
  await search.fill('No match');
  await expect(page.getByText('No matching rooms.')).toBeVisible();
  await expect(button(page, 'Review booking')).toBeDisabled();
  await expect(page.getByLabel('Venue', { exact: true })).toHaveValue('');
  await search.fill('Studio');
  await cells(page, studio).nth(4).press('Enter');
  await expect(page.getByLabel('Start time')).toHaveValue('09:00');
  await expect(page.getByLabel('Purpose or preparation')).toHaveValue('Keep this purpose');
});

test('The first room choice after a sleeping tab checks the day before the next timer', async ({ page }) => {
  const { studio } = await fixture(page, 'user', [], { midnight: true });
  const picker = page.getByLabel('Booking date', { exact: true });
  const venue = page.getByLabel('Venue', { exact: true });
  await expect(picker).toHaveValue(today);
  await page.clock.setSystemTime(new Date('2027-02-02T00:00:01+08:00'));
  await venue.selectOption(studio.id);
  await expect(picker).toHaveValue('2027-02-02');
  await expect(venue).toHaveValue(studio.id);
});

test('Only an assigned Power User sees the private request and changes ordinary room policy', async ({
  page,
}) => {
  const { studio, read, other, as } = await fixture(page, 'power', [], { studio: { restricted: true } });
  read().bookings.push(
    { ...other, id: randomUUID(), room: studio.id, status: 'Pending', purpose: 'Assigned request' },
    { ...other, id: randomUUID(), from: '12:00', to: '13:00', status: 'Pending', purpose: 'Another queue' },
  );
  await page.reload();
  await expect(button(page, 'All bookings')).toHaveCount(0);
  await button(page, 'Approvals').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('Assigned request');
  await expect(page.locator('body')).not.toContainText('Another queue');
  for (const action of ['Amend', 'Cancel', 'Settings']) await expect(button(page, action)).toHaveCount(0);
  await button(page, 'Decline').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Decline').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.map((b) => b.status)).toEqual(['Confirmed', 'Declined', 'Pending']);
  await button(page, 'Room dashboard').click();
  await expect(button(page, 'Booking policy')).toHaveCount(1);
  await button(page, 'Booking policy').click();
  await expect(dialog.getByLabel('Venue name')).toHaveCount(0);
  await dialog.getByLabel('Booking policy',{exact:true}).selectOption('notify');
  await button(dialog, 'Save changes').click();
  await expect(dialog).toHaveCount(0);
  expect(read().rooms.find((r) => r.id === studio.id)).toMatchObject({
    restricted: false,
    owners: [person('power').email],
  });
  await as('user');
  await cells(page, studio).nth(2).click();
  await button(page, 'Repeating').click();
  await button(page, 'Review booking').click();
  await expect(dialog).toContainText('Later dates require approval');
  await button(dialog, 'Save').click();
  await expect(dialog).toHaveCount(0);
  expect(
    read()
      .bookings.filter((b) => b.owner === person('user').email)
      .map((b) => b.status),
  ).toEqual(['Confirmed', 'Pending']);
  await as('power');
  await button(page, 'Approvals').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('2027-02-08');
});
test('Former special rooms default to separate approval for every date even for the assigned owner', async ({
  page,
}) => {
  const { studio, read } = await fixture(page, 'power', [], { studio: { special: true, restricted: false } });
  await button(page, 'Room dashboard').click();
  await expect(button(page, 'Booking policy')).toHaveCount(1);
  await button(page, 'Book a venue').click();
  await cells(page, studio).nth(2).click();
  await button(page, 'Review booking').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Booked for')).toHaveCount(0);
  await expect(button(dialog, 'Request approval')).toBeVisible();
  await dialog.getByLabel('Number of weekly occurrences').fill('2');
  await button(dialog, 'Request approval').click();
  await expect(dialog).toHaveCount(0);
  expect(
    read()
      .bookings.slice(-2)
      .map((b) => b.status),
  ).toEqual(['Pending', 'Pending']);
  await button(page, 'Approvals').click();
  await button(page, 'Approve').first().click();
  await button(dialog, 'Approve').click();
  await expect(dialog).toHaveCount(0);
  expect(
    read()
      .bookings.filter((b) => b.owner === person('power').email)
      .map((b) => b.status),
  ).toEqual(['Confirmed', 'Pending']);
});
test('Retired local rooms keep a label on cancelled history and do not block future saves', async ({
  page,
}) => {
  const { read, other, closed } = await fixture(page, 'admin');
  read().bookings.push({ ...other, id: randomUUID(), room: closed.id, status: 'Cancelled' });
  await page.reload();
  await button(page, 'Room settings').click();
  await button(page.getByRole('row').filter({ hasText: closed.name }), 'Delete').click();
  await button(page.getByRole('dialog'), 'Delete permanently').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await button(page, 'My bookings').click();
  await expect(page.getByRole('row').filter({ hasText: 'Cancelled' })).toContainText('C1 · Lab');
  await button(page, 'Room settings').click();
  await button(page.getByRole('row').filter({ hasText: 'Hall' }), 'Edit').click();
  await button(page.getByRole('dialog'), 'Save changes').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('An older booking keeps exact off grid times until the user explicitly chooses periods', async ({
  page,
}) => {
  const { read, other } = await fixture(page, 'admin');
  Object.assign(other, { from: '09:05', to: '09:28' });
  await page.reload();
  await button(page, 'My bookings').click();
  await button(page, 'Amend').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('09:05 to 09:28');
  await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('End', { exact: true })).toHaveValue('');
  await button(dialog, 'Save').click();
  await expect(dialog).toBeVisible();
  await button(dialog, 'Cancel').click();
  await button(page, 'Cancel').click();
  await button(dialog, 'Cancel booking').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[0]).toMatchObject({ from: '09:05', to: '09:28', status: 'Cancelled' });
});
test('Roster occupancy follows date changes, weekly requests and the dashboard date range', async ({
  page,
}) => {
  const { studio, read } = await fixture(page, 'user', [], { roster: true });
  const date = page.getByLabel('Booking date', { exact: true });
  await date.fill('2027-01-25');
  const slot = cells(page, studio).nth(4);
  await expect(slot).toBeEnabled();
  await slot.click();
  await button(page, 'Repeating').click();
  await expect(page.getByRole('alert')).toContainText('2027-02-01');
  await expect(button(page, 'Review booking')).toBeDisabled();
  await button(page, 'Room dashboard').click();
  await page.getByLabel('Find rooms').fill('Studio');
  await button(page, 'Select filtered').click();
  await expect(page.locator('.booking-row')).toHaveCount(0);
  await page.getByLabel('Through').fill(today);
  await expect(page.locator('.booking-row')).toContainText('Timetable');
  await button(page, 'Book a venue').click();
  await date.fill(today);
  await expect(slot).toBeDisabled();
  expect(read().bookings).toHaveLength(1);
});

const reviewUrl = (id) => origin + '/v2/venues/?booking=' + id;
test('A room restored by Deploy leaves the old label on the booking history and review link',async ({page})=>{
  const {studio,read,other}=await fixture(page,'user',[],{deployed:true});
  const booking={...other,room:studio.id,owner:person('user').email,
    status:'Cancelled',roomLabel:'B1 · Former studio',timetableConflict:'baseline'};
  read().bookings=[booking];
  await page.goto(reviewUrl(booking.id));
  await expect(page.locator('.booking-content')).toContainText(booking.roomLabel);
  await button(page,'My bookings').click();
  await expect(page.getByRole('row').filter({hasText:'Cancelled'})).toContainText(booking.roomLabel);
});

for (const source of ['baseline','suspended']) {
  test('Room dashboard keeps custom ' + source + ' period numbers separate from booking slots', async ({page}) => {
    const {studio,linked,read}=await fixture(page,'user',[],{
      roster:true,source,
      periodTimes:[['07:00','08:00'],['08:00','08:30'],['08:30','09:00'],['09:00','09:40'],['09:40','09:50']],
      periodMask:(1<<1) | (1<<3) | (1<<4),
    });
    linked.link=studio.id;
    await page.reload();
    await expect(cells(page,studio).nth(1)).toBeEnabled();
    await expect(cells(page,studio).nth(2)).toHaveText('Timetable');
    await expect(cells(page,linked).nth(1)).toHaveText('Buffer');
    await expect(cells(page,linked).nth(2)).toHaveText('Timetable');
    await expect(cells(page,linked).nth(6)).toBeEnabled();
    await button(page,'Room dashboard').click();
    await expect(page.getByLabel('From',{exact:true}).locator('option:checked')).toHaveText('P2 · 08:00');
    const label=source==='baseline'?'Baseline timetable':'Suspended timetable';
    const periods=['P1 (08:00 to 08:30)','P3 to P4 (09:00 to 09:50)'];
    for (const text of periods) {
      await expect(page.getByRole('row').filter({hasText:'Studio'})).toContainText(label+' · '+text);
      await expect(page.getByRole('row').filter({hasText:'Annex'})).toContainText(label+' · '+text+' · B1');
    }
    await page.getByLabel('Find rooms').fill('Studio');
    await button(page,'Select filtered').click();
    await expect(page.locator('.booking-row .period-list span')).toHaveText(periods);
    await expect(page.locator('.booking-row .booking-content')).toHaveText([label,label]);
    await expect(page.locator('body')).not.toContainText('Private meeting');
    expect(read().bookings).toHaveLength(1);
  });

  test('Room dashboard distinguishes the ' + source + ' timetable in both views', async ({page}) => {
    await fixture(page,'user',[],{roster:true,source});
    await button(page,'Room dashboard').click();
    await page.getByLabel('Find rooms').fill('Studio');
    await button(page,'Select filtered').click();
    const label = source === 'baseline' ? 'Baseline timetable' : 'Suspended timetable';
    await expect(page.locator('.booking-row')).toContainText(label);
    await expect(page.getByRole('row').filter({hasText:'Studio'})).toContainText(label);
    await expect(page.locator('.booking-row')).toContainText('P4 (09:00 to 09:30)');
    await expect(page.locator('body')).not.toContainText('Private meeting');
  });
}

test('Phone approval retains the active tab and identifies the request before a decision',async ({page})=>{
  await page.setViewportSize({width:320,height:568});
  const {studio,read,other}=await fixture(page,'admin',[],{studio:{special:true}});
  const booking={...other,room:studio.id,status:'Pending',owner:'synthetic.staff.member.with.long.name@gsps.edu.sg'};
  read().bookings=[booking];
  await page.reload();
  await button(page,'Approvals').click();
  const active=button(page,'Approvals');
  for (const width of [320,375,319,320]) {
    await page.setViewportSize({width,height:568});
    await expect(active).toBeInViewport({ratio:1});
    // Preserve a visible focus outline at fractional tab widths. Check the
    // inner scroller edges as well as the physical screen.
    await expect.poll(()=>active.evaluate(el=>{
      const box=el.getBoundingClientRect(), nav=el.parentElement.getBoundingClientRect();
      return Math.min(box.left-nav.left,nav.right-box.right);
    })).toBeGreaterThanOrEqual(2);
  }
  for (const action of ['Approve','Decline']) {
    await button(page,action).click();
    const dialog = page.getByRole('dialog');
    for (const text of ['B1 · Studio',booking.owner,'Group size 4','P4 (09:00 to 09:30)',booking.purpose])
      await expect(dialog).toContainText(text);
    expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);
    await button(dialog,'Cancel').click();
  }
  expect(read().bookings[0].status).toBe('Pending');
});

test('A review link survives sign in and opens only the assigned approval on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const { studio, read, other } = await fixture(page, 'power', [], {
    studio: { special: true, restricted: true },
  });
  const target = {
    ...other,
    id: randomUUID(),
    room: studio.id,
    status: 'Pending',
    owner: 'synthetic.education.staff.with.a.long.name@gsps.edu.sg',
    purpose: 'Music practice',
  };
  read().bookings.push(target, {
    ...target,
    id: randomUUID(),
    from: '12:00',
    to: '13:00',
    purpose: 'Different request',
  });
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/save')) writes++;
  });
  const link = reviewUrl(target.id);
  const screen = await signIn({ GOOGLE_CLIENT_ID: 'synthetic' }, 'venues', new Request(link));
  const body = await screen.text();
  await page.route(link, (route) => route.fulfill({ contentType: 'text/html', body }), { times: 1 });
  await page.route(origin + '/v2/venues/api/login', (route) => route.fulfill({ json: { ok: true } }), {
    times: 1,
  });
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Sign in to Venues' })).toBeVisible();
  // Only the identity provider and exchange are simulated. Exercise the real redirect.
  await page.evaluate(() => window.finish({ credential: 'synthetic' }));
  await expect(page.getByRole('heading', { name: 'Review booking' })).toBeVisible();
  await expect(page).toHaveURL(link);
  await expect(button(page, 'Approvals')).toHaveAttribute('aria-current', 'page');
  await expect(button(page, 'Approvals')).toBeInViewport({ratio:1});
  await expect(page.locator('body')).toContainText('Music practice');
  await expect(page.locator('body')).not.toContainText('Different request');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await button(page, 'Approve').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Cancel').click();
  expect(writes).toBe(0);
  await button(page, 'Approve').click();
  await button(dialog, 'Approve').click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toBe(1);
  expect(
    read()
      .bookings.slice(1)
      .map((b) => b.status),
  ).toEqual(['Confirmed', 'Pending']);
  await expect(page).toHaveURL(origin + '/v2/venues/');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Booking unavailable' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Music practice');
});
test('Review links never disclose other rooms or act on invalid, expired or duplicate links', async ({
  page,
}) => {
  const { studio, read, other, as } = await fixture(page, 'power');
  const target = {
    ...other,
    id: randomUUID(),
    owner: person('user').email,
    status: 'Pending',
    from: '12:00',
    to: '12:30',
  };
  const expired = { ...target, id: randomUUID(), room: studio.id, date: '2027-01-01' };
  read().bookings.push(target, expired);
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/save')) writes++;
  });
  for (const id of ['', randomUUID(), 'bad', expired.id, target.id, target.id + '&booking=' + expired.id]) {
    await page.goto(reviewUrl(id));
    await expect(page.getByRole('heading', { name: 'Booking unavailable' })).toBeVisible();
    await expect(button(page, 'Approve')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Private meeting');
  }
  await page.goto(reviewUrl(target.id));
  await as('user');
  await expect(button(page, 'My bookings')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('body')).toContainText('Private meeting');
  await expect(button(page, 'Approve')).toHaveCount(0);
  await as('admin');
  await expect(button(page, 'Approve')).toBeVisible();
  await button(page, 'Approvals').click();
  await expect(page).toHaveURL(origin + '/v2/venues/');
  expect(writes).toBe(0);
});

test('Venues distinguishes empty lists from filtered bookings on phones', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const state = await fixture(page, 'power');
  const notice = page.locator('.section-heading [role="status"]');
  await button(page, 'Approvals').click();
  await expect(notice).toHaveText('No bookings await your approval.');
  await button(page, 'My bookings').click();
  await expect(notice).toHaveText('You have no bookings.');
  await state.as('admin');
  await button(page, 'My bookings').click();
  await expect(notice).toBeHidden();
  await page.getByLabel('Show', { exact: true }).selectOption('Past');
  await expect(notice).toContainText('Select Clear filters');
  await button(page, 'Clear filters').click();
  await expect(notice).toBeHidden();
  await expect(page.getByText('Private meeting')).toBeVisible();
  state.read().bookings.length = 0;
  await page.reload();
  await button(page, 'All bookings').click();
  await expect(notice).toHaveText('There are no bookings.');
});

test('Venues keeps approvals recoverable when column filters hide all pending requests', async ({ page }) => {
  const state = await fixture(page, 'admin');
  state.other.status = 'Pending';
  state.other.room = state.studio.id;
  await state.as('power');
  await button(page, 'Approvals').click();
  const notice = page.locator('.section-heading [role="status"]');
  await expect(button(page, 'Approve')).toBeVisible();
  await button(page, 'Filter Date').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, 'Clear').click();
  await button(dialog, 'OK').click();
  await expect(notice).toContainText('No bookings match the column filters.');
  await expect(button(page, 'Approve')).toBeHidden();
  await button(page, 'Filter Date (filtered)').click();
  await button(dialog, 'Clear filter').click();
  await expect(notice).toBeHidden();
  await expect(button(page, 'Approve')).toBeVisible();
});

test('A confirmed booking shows a later Roster clash only to its holder, room owner and Admin',async ({page})=>{
  await page.setViewportSize({width:360,height:760});
  const {studio,read,other,as}=await fixture(page,'user',[],{roster:true});
  const target={...other,id:randomUUID(),room:studio.id,owner:person('user').email,purpose:'Private event'};
  read().bookings.push(target);
  const writes=[];
  page.on('request',req=>{if(req.url().endsWith('/api/save')) writes.push(req);});
  await as('user');
  await button(page,'My bookings').click();
  const warning=page.getByText('Timetable conflict',{exact:true});
  await expect(warning).toBeInViewport();
  await expect(page.getByRole('row').filter({hasText:'Private event'})).toContainText('Confirmed');
  await as('admin');
  await button(page,'All bookings').click();
  await expect(warning).toHaveCount(1);
  await expect(page.getByRole('row').filter({hasText:'Private meeting'})).not.toContainText('Timetable conflict');
  for (const assigned of [true,false]) {
    if (!assigned) studio.owners=[];
    await as('power');
    await button(page,'Room dashboard').click();
    await expect(page.getByRole('row').filter({hasText:'Studio'})).toContainText(assigned?'Timetable conflict':'Timetable');
    await page.getByLabel('Find rooms').fill('Studio');
    await button(page,'Select filtered').click();
    await expect(page.locator('.booking-row').filter({hasText:'Timetable conflict'})).toHaveCount(assigned?1:0);
    await expect(page.locator('body')).not.toContainText('Private event');
    if (!assigned) await expect(page.locator('body')).not.toContainText('Timetable conflict');
  }
  expect(target.status).toBe('Confirmed');
  expect(writes).toEqual([]);
});

test('Pending and confirmed room warnings include linked space turnaround and stop at the exact boundary',async ({page})=>{
  const {studio,linked,read,other,as}=await fixture(page,'admin',[],{roster:true});
  linked.link=studio.id;
  other.room=linked.id;
  other.from='09:30';
  other.to='10:00';
  const warning=page.getByText('Timetable conflict',{exact:true});
  for (const [buffer,status,expected] of [[10,'Confirmed',1],[0,'Confirmed',0],[10,'Cancelled',0],[10,'Pending',1],[0,'Pending',0]]) {
    linked.buffer=buffer;
    other.status=status;
    await as('admin');
    await button(page,'All bookings').click();
    await expect(page.getByRole('row').filter({hasText:'Private meeting'})).toContainText(status);
    await expect(warning).toHaveCount(expected);
    if (status === 'Pending') {
      if (expected) await expect(button(page,'Approve')).toBeDisabled();
      else await expect(button(page,'Approve')).toBeEnabled();
      await expect(button(page,'Decline')).toBeEnabled();
    }
    expect(read().bookings[0].status).toBe(status);
  }
});

test('A pending timetable clash blocks approval on the signed link and in Approvals without disclosing the request',async ({page})=>{
  await page.setViewportSize({width:320,height:700});
  const {studio,read,other,as}=await fixture(page,'power',[],{roster:true,studio:{special:true}});
  Object.assign(other,{room:studio.id,status:'Pending'});
  const writes=[];
  page.on('request',req=>{if(req.url().endsWith('/api/save')) writes.push(req);});
  await page.goto(reviewUrl(other.id));
  const warning=page.getByText('Timetable conflict',{exact:true});
  await expect(warning).toBeInViewport();
  await expect(button(page,'Approve')).toBeDisabled();
  await expect(button(page,'Decline')).toBeEnabled();
  await button(page,'Approvals').click();
  await expect(warning).toHaveCount(1);
  await expect(button(page,'Approve')).toBeDisabled();
  await button(page,'Decline').click();
  await page.keyboard.press('Escape');
  expect(read().bookings[0].status).toBe('Pending');
  expect(writes).toEqual([]);
  await page.goto(reviewUrl(other.id));
  await as('user');
  await expect(page.getByText('Booking unavailable')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Private meeting');
  await expect(warning).toHaveCount(0);
  await as('power');
  await button(page,'Decline').click();
  await button(page.getByRole('dialog'),'Decline').click();
  await expect.poll(()=>read().bookings[0].status).toBe('Declined');
  expect(writes).toHaveLength(1);
});

test('An Admin can permanently remove disabled UAT18 while keeping its cancelled booking after Deploy publication', async ({page}) => {
  await page.setViewportSize({width:320,height:700});
  const { read, other, closed, as } = await fixture(page,'admin',[],{deployed:true});
  Object.assign(closed,{unit:'UAT18',name:'UAT 18 test only'});
  const history = {...other,id:randomUUID(),room:closed.id,owner:person('user').email,status:'Cancelled'};
  read().bookings.push(history);
  await page.reload();
  await button(page,'Room settings').click();
  const row = page.getByRole('row').filter({hasText:'UAT18'});
  await button(row,'Edit').click();
  const dialog = page.getByRole('dialog');
  await button(dialog,'Delete venue').click();
  const confirm = page.getByRole('dialog',{name:'Delete venue?'});
  await expect(confirm).toContainText('UAT18 · UAT 18 test only');
  await expect(confirm).toContainText('Cancelled and declined bookings keep this room name.');
  await button(confirm,'Delete permanently').click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toHaveCount(0);
  expect(read().rooms.some(r=>r.id===closed.id)).toBe(false);
  expect(read().bookings.find(b=>b.id===history.id)).toEqual({...history,roomLabel:'UAT18 · UAT 18 test only'});
  await as('user');
  await button(page,'My bookings').click();
  await expect(row).toContainText('Cancelled');
  await expect(button(row,'Amend')).toHaveCount(0);
});

test('Stale special room ownership keeps the room closed and stops approval until reassignment', async ({page}) => {
  const { studio,other,as } = await fixture(page,'admin',[],{studio:{special:true,owners:['former@gsps.edu.sg']}});
  Object.assign(other,{room:studio.id,status:'Pending'});
  await page.reload();
  await expect(cells(page,studio)).toHaveCount(0);
  await button(page,'Show closed rooms (2)').click();
  await expect(cells(page,studio).first()).toBeDisabled();
  await button(page,'Approvals').click();
  await expect(button(page,'Decline')).toBeVisible();
  await expect(button(page,'Approve')).toHaveCount(0);
  await button(page,'Room settings').click();
  await button(page.getByRole('row').filter({hasText:'Studio'}),'Edit').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByLabel('Open for bookings')).toHaveValue('No');
  await dialog.getByLabel(person('power').email).check();
  await dialog.getByLabel('Open for bookings').selectOption('Yes');
  await button(dialog,'Save changes').click();
  await expect(dialog).toHaveCount(0);
  await as('power');
  await button(page,'Approvals').click();
  await expect(button(page,'Approve')).toBeVisible();
});

test('Timetable cancellation reasons appear in booking history only for authorised viewers', async ({page}) => {
  await page.setViewportSize({width:320,height:700});
  const { other,read,as } = await fixture(page,'admin');
  Object.assign(other,{status:'Cancelled',timetableConflict:'baseline',owner:person('user').email});
  read().bookings.push({...other,id:randomUUID(),timetableConflict:'suspended'});
  await page.reload();
  for (const [role,tab] of [['admin','All bookings'],['user','My bookings'],['power','My bookings']]) {
    await as(role);
    await button(page,tab).click();
    for (const kind of ['Baseline','Suspended'])
      await expect(page.getByText('Cancelled · '+kind+' timetable conflict',{exact:true})).toHaveCount(role==='power'?0:1);
  }
  await as('user');
  await page.goto(reviewUrl(other.id));
  await expect(page.locator('.booking-content')).toContainText('Baseline timetable conflict');
});

test('Series cancellation reviews every affected booking and requires fresh review after a change', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { studio, hall, other, read, concurrentSave } = await fixture(page, 'admin');
  const series = randomUUID();
  Object.assign(other, { series, room: studio.id });
  const sibling = (date, extra) => ({ ...other, id: randomUUID(), date, ...extra });
  const later = sibling('2027-02-15', { room: hall.id, from: '10:00', to: '11:00' });
  const pending = sibling('2027-02-08', { status: 'Pending' });
  const transferred = sibling('2027-02-22', { owner: person('user').email });
  const declined = sibling('2027-03-01', { status: 'Declined' });
  read().bookings.push(later, transferred, pending, declined);
  await page.reload();
  await button(page, 'My bookings').click();
  await page.getByLabel('To date', { exact: true }).fill(today);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await button(page, 'Cancel remaining').click();
  const dialog = page.getByRole('dialog');
  const rows = dialog.getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('2027-02-01');
  await expect(rows.nth(1)).toContainText('2027-02-08');
  await expect(rows.nth(1)).toContainText('Pending');
  await expect(rows.nth(2)).toContainText('2027-02-15');
  await expect(rows.nth(2)).toContainText('A1 · Hall');
  await expect(rows.nth(2)).toContainText('10:00');
  await expect(dialog).not.toContainText(transferred.owner);
  await expect(dialog).not.toContainText(declined.date);
  await button(dialog, 'Keep bookings').click();
  await button(page, 'Cancel remaining').click();
  later.date = '2027-02-16';
  concurrentSave();
  await button(dialog, 'Cancel series').click();
  await expect(dialog.getByRole('alert')).toContainText('review');
  await expect(button(dialog, 'Cancel series')).toHaveCount(0);
  expect(read().bookings.some(b => b.status === 'Cancelled')).toBe(false);
  await Promise.all([page.waitForEvent('load'), button(dialog, 'Refresh').click()]);
  await button(page, 'My bookings').click();
  await button(page, 'Cancel remaining').first().click();
  await expect(rows.nth(2)).toContainText('2027-02-16');
  await button(dialog, 'Cancel series').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.filter(b => b.status === 'Cancelled').map(b => b.id).sort())
    .toEqual([other.id, later.id, pending.id].sort());
  expect(read().bookings).toEqual(expect.arrayContaining([transferred, declined]));
});

test('Cancel remaining keeps earlier same day bookings and uses the stable ID for tied starts', async ({ page }) => {
  const { studio, other, read } = await fixture(page, 'admin');
  other.series = randomUUID();
  const [first, second] = [randomUUID(), randomUUID()].sort();
  const anchor = { ...other, id: second, room: studio.id, from: '11:00', to: '11:30', purpose: 'Selected anchor' };
  const tied = { ...anchor, id: first, room: other.room, purpose: 'Earlier tie' };
  const later = { ...anchor, id: randomUUID(), from: '12:00', to: '12:30', purpose: 'Later booking' };
  read().bookings.push(later, anchor, tied);
  await page.reload();
  await button(page, 'My bookings').click();
  await button(page.getByRole('row').filter({ hasText: anchor.purpose }), 'Cancel remaining').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog).not.toContainText('09:00');
  await expect(dialog).not.toContainText(tied.purpose);
  await button(dialog, 'Cancel series').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.filter(b => b.status === 'Cancelled').map(b => b.id).sort()).toEqual([anchor.id, later.id].sort());
});

test('A Power User can decline a pending request for their last room removed from Deploy', async ({ page }) => {
  const { hall, studio, other, read, as } = await fixture(page, 'power', [], { deployed: true, studio: { owners: [] } });
  Object.assign(hall, { enabled: false, owners: [person('power').email] });
  other.status = 'Pending';
  const unrelated = { ...other, id: randomUUID(), room: studio.id, purpose: 'Other room request' };
  read().bookings.push(unrelated);
  await page.goto(reviewUrl(other.id));
  await expect(page.getByRole('heading', { name: 'Review booking' })).toBeVisible();
  await expect(button(page, 'Approve')).toHaveCount(0);
  await expect(button(page, 'Decline')).toBeVisible();
  await button(page, 'Approvals').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText(unrelated.purpose);
  await expect(button(page, 'Approve')).toHaveCount(0);
  await button(page, 'Decline').click();
  await button(page.getByRole('dialog'), 'Decline').click();
  await expect.poll(() => read().bookings[0].status).toBe('Declined');
  await expect(button(page, 'Approvals')).toHaveCount(0);
  expect(read().bookings[1]).toEqual(unrelated);
  await as('user');
  await expect(button(page, 'Approvals')).toHaveCount(0);
});

test('Phone Venues navigation exposes every authorised page without a sideways swipe',async({page})=>{
  await page.setViewportSize({width:320,height:760});
  const {as}=await fixture(page,'admin');
  const menu=page.getByRole('navigation',{name:'Venues'});
  for (const [who,count] of [['admin',6],['power',4],['user',3]]) {
    if (who!=='admin') await as(who);
    const choices=menu.getByRole('button');
    await expect(choices).toHaveCount(count);
    for (const width of [320,360,390,640,768]) {
      await page.setViewportSize({width,height:760});
      await expect.poll(()=>menu.evaluate(nav=>{
        const visible=[...nav.querySelectorAll('button')].filter(tab=>{
          const box=tab.getBoundingClientRect();
          return box.width>0 && box.height>=44 && box.left>=0 && box.right<=innerWidth &&
            box.top>=0 && box.bottom<=innerHeight;
        });
        return {overflow:nav.scrollWidth>nav.clientWidth+1,visible:visible.length};
      })).toEqual({overflow:false,visible:count});
    }
  }
});

test('Weekly review lists the dates, updates busy periods and keeps booking details private',async({page})=>{
  await page.setViewportSize({width:320,height:660});
  const {studio,hall,other,read}=await fixture(page,'user',[],{studio:{restricted:false},roster:true});
  await cells(page,studio).nth(2).click();
  await button(page,'Repeating').click();
  await button(page,'Review booking').click();
  const review=page.getByRole('dialog'), list=review.getByRole('list',{name:'Booking dates'});
  const dates=list.getByRole('listitem');
  await expect(dates).toHaveCount(2);
  await expect(dates.first()).toContainText('2027-02-01');
  await expect(dates.first()).toContainText('Confirms if available');
  await expect(dates.last()).toContainText('Needs approval');
  await review.getByLabel('Number of weekly occurrences').fill('3');
  await expect(dates.last()).toContainText('2027-02-15');
  await review.getByLabel('End',{exact:true}).selectOption('09:30');
  await expect(dates.first()).toContainText('Timetable conflict');
  await button(review,'Save').click();
  await expect(review).toBeVisible();
  expect(read().bookings).toEqual([other]);
  await review.getByLabel('Venue',{exact:true}).selectOption(hall.id);
  await expect(dates.first()).toContainText('Busy');
  await expect(review).not.toContainText(other.purpose);
  await expect(review).not.toContainText(other.owner);
  await review.getByLabel('Date',{exact:true}).fill('');
  await expect(dates).toHaveCount(0);
  await review.getByLabel('Date',{exact:true}).fill('2027-02-08');
  await expect(dates.first()).toContainText('Confirms if available');
  expect(await review.getByLabel('Number of weekly occurrences').evaluate(el=>el.validity.valid)).toBe(true);
  await expect(dates.last()).toContainText('2027-02-22');
  await review.getByLabel('Number of weekly occurrences').fill('52');
  await expect(dates).toHaveCount(52);
  expect(await review.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await button(review,'Cancel').click();
  expect(read().bookings).toEqual([other]);
});

test('A venue notes edit preserves the link and reservations of a room retired from Deploy', async ({ page }) => {
  const { read, studio, hall, other } = await fixture(page, 'admin', [], { deployed: true, retiredLink: true, studio: { restricted: false } });
  await button(page, 'Room settings').click();
  const open = () => button(page.getByRole('row').filter({ hasText: 'Studio' }), 'Edit').click();
  await open();
  const dialog = page.getByRole('dialog', { name: 'Edit venue' });
  const shared = dialog.getByLabel('Shared space');
  await expect(shared).toHaveValue(hall.id);
  await expect(shared.locator('option:checked')).toContainText(/Hall.*closed/i);
  await expect(shared.locator('option')).toHaveCount(2);
  await dialog.getByLabel('Booking conditions').fill('Return key');
  await button(dialog, 'Save changes').click();
  await expect(dialog).toHaveCount(0);
  const data = read();
  expect(data.rooms.find(r => r.id === studio.id)).toMatchObject({ link: hall.id, notes: 'Return key' });
  const clash = { ...other, id: randomUUID(), room: studio.id };
  expect(() => validate({ ...data, bookings: [...data.bookings, clash] }, data, person('admin'),
    { deployedIds: [studio.id], powerUsers: [person('power').email] })).toThrow(/unavailable.*linked rooms/i);
  await open();
  await shared.selectOption('');
  await button(dialog, 'Save changes').click();
  await expect(dialog).toHaveCount(0);
  expect(read().rooms.find(r => r.id === studio.id).link).toBe('');
});

test('Room settings Excel keeps a retired shared space when Deploy reuses its unit', async ({ page }) => {
  const {read,studio,hall,other}=await fixture(page,'admin',[],{
    deployed:true,retiredLink:true,reusedUnit:true,studio:{restricted:false},
  });
  const before=structuredClone(read());
  await button(page,'Room settings').click();
  await button(page,'Export Excel').click();
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,'Export All').click()]);
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await download.path());
  const sheet=book.worksheets[0];
  const ids=sheet.getColumn(sheet.columnCount);
  expect(ids.hidden).toBe(true);
  expect(ids.values[1]).toBe('_PlanRowId');
  expect(ids.values).toContain(hall.id);
  const row=sheet.getRow(ids.values.indexOf(studio.id));
  expect(row.getCell(6).value).toBe(hall.unit);
  row.getCell(7).value='Leave by the side door';
  await button(page,'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)').setInputFiles({
    name:'Rooms.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:await book.xlsx.writeBuffer(),
  });
  const preview=page.getByRole('dialog',{name:'Preview room settings'});
  await expect(preview).toContainText('Leave by the side door');
  expect(read()).toEqual(before);
  await button(preview,'Save rooms').click();
  await expect(preview).toHaveCount(0);
  before.rooms.find(r=>r.id===studio.id).notes='Leave by the side door';
  expect(read()).toEqual(before);
  const clash={...other,id:randomUUID(),room:studio.id};
  const deployedIds=[studio.id,before.rooms.find(r=>r.name==='Replacement').id];
  expect(()=>validate({...read(),bookings:[other,clash]},read(),person('admin'),{
    deployedIds,powerUsers:[person('power').email],
  })).toThrow(/unavailable.*linked rooms/i);
});

test('My bookings retains focus for all four year digits in both optional date filters',async({page})=>{
  const {read}=await fixture(page,'admin');
  const before=structuredClone(read());
  await button(page,'My bookings').click();
  for(const name of ['From date','To date']) {
    const date=page.getByLabel(name,{exact:true});
    await date.fill('2027-02-12');
    await date.focus();
    await date.press('ArrowRight');
    await date.press('ArrowRight');
    await date.evaluate(field=>{
      window.typedYears=[];
      field.addEventListener('input',()=>window.typedYears.push(field.value.slice(0,4)));
    });
    await page.keyboard.type('2028');
    expect(await page.evaluate(()=>window.typedYears)).toEqual(['0002','0020','0202','2028']);
    await expect(date).toHaveValue('2028-02-12');
    await expect(page.getByText('Private meeting')).toHaveCount(name==='From date' ? 0 : 1);
    await date.fill('');
    await expect(page.getByText('Private meeting')).toBeVisible();
    await expect(date).toHaveValue('');
  }
  expect(read()).toEqual(before);
});

test('An earlier closure keeps its retired room when its reason changes',async({page})=>{
  const {hall,read,other,linked}=await fixture(page,'admin',[],{deployed:true,retiredLink:true});
  linked.enabled=false;
  const closure={...other,id:randomUUID(),room:hall.id,kind:'Closure',from:'10:00',to:'11:00',size:0,purpose:'Old closure'};
  read().bookings.push(closure);
  await page.reload();
  await button(page,'All bookings').click();
  await button(page.getByRole('row').filter({hasText:'Old closure'}),'Amend').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByLabel('Venue',{exact:true})).toHaveValue(hall.id);
  await dialog.getByLabel('Reason',{exact:true}).fill('Corrected closure');
  await button(dialog,'Save').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.at(-1)).toEqual({...closure,purpose:'Corrected closure'});
  await button(page,'Room dashboard').click();
  await button(page,'Add closure').click();
  await expect(dialog.getByLabel('Venue',{exact:true}).locator('option[value="'+hall.id+'"]')).toHaveCount(0);
  await dialog.getByLabel('Reason',{exact:true}).fill('Missing room');
  await button(dialog,'Save').click();
  await expect(dialog.getByRole('alert')).toContainText('Choose a venue');
  expect(read().bookings).toHaveLength(2);
});

test('Separate two retired linked rooms only after resolving all their open reservations',async({page})=>{
  const {hall,read,other,linked}=await fixture(page,'admin',[],{deployed:true});
  Object.assign(hall,{enabled:false,link:linked.id});
  linked.enabled=false;
  const history=structuredClone(other);
  const dialog=page.getByRole('dialog');
  const edit=async()=>{
    await page.reload();
    await button(page,'Room settings').click();
    await button(page.getByRole('row').filter({has:page.getByRole('cell',{name:'Hall',exact:true})}),'Edit').click();
  };
  await edit();
  await expect(button(dialog,'Remove shared space')).toHaveCount(0);
  await button(dialog,'Cancel').click();
  other.status='Cancelled';
  await edit();
  await button(dialog,'Remove shared space').click();
  const confirm=page.getByRole('dialog',{name:'Remove shared space?'});
  await expect(confirm).toContainText('Annex');
  await button(confirm,'Remove link').click();
  await expect(dialog).toHaveCount(0);
  expect(read().rooms.find(r=>r.id===hall.id)).toMatchObject({link:'',enabled:false});
  expect(read().bookings).toEqual([{...history,status:'Cancelled'}]);
});

test('A shared room reflects a hold at a reused unit',async({page})=>{
  const {read,studio}=await fixture(page,'admin',[],{deployed:true,retiredLink:true,reusedUnit:true});
  const replacement=read().rooms.find(r=>r.name==='Replacement');
  studio.link=replacement.id;
  await page.reload();
  for(const r of [replacement,studio]) await expect(cells(page,r).nth(4)).toBeDisabled();
  expect(read().bookings).toHaveLength(1);
});

test('My bookings keeps both digits when typing days and months',async({page})=>{
  await fixture(page,'admin');
  await button(page,'My bookings').click();
  for(const name of ['From date','To date']) {
    const date=page.getByLabel(name,{exact:true});
    await date.fill('2028-02-12');
    await date.focus();
    await date.press('ArrowRight');
    await page.keyboard.type('15');
    await expect(date).toHaveValue('2028-02-15');
    await expect(date).toBeFocused();
    await date.blur();
    await date.focus();
    await page.keyboard.type('11');
    await expect(date).toHaveValue('2028-11-15');
    await expect(date).toBeFocused();
    await date.fill('');
  }
});

test('Invalid range after a valid first digit restores the previous complete date',async({page})=>{
  const {read,other,studio}=await fixture(page,'user');
  read().bookings.push(...['2028-01-12','2028-02-02','2028-02-12','2028-02-15','2028-02-27'].map(date=>({...other,id:randomUUID(),room:studio.id,purpose:'Trip '+date,date,owner:person('user').email})));
  await page.reload();await button(page,'My bookings').click();
  const outside=()=>page.getByRole('heading',{name:'My bookings',exact:true}).last().click();
  for (const [arrows,digits] of [[1,'27'],[0,'11']]) {
    const from=page.getByLabel('From date',{exact:true}), to=page.getByLabel('To date',{exact:true});
    await button(page,'Clear filters').click();await from.fill('2028-02-12');await to.fill('2028-02-15');
    await outside();
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await from.focus();
    for(let i=0;i<arrows;i++)await page.keyboard.press('ArrowRight');
    await page.keyboard.type(digits);
    await outside();
    expect.soft(await from.inputValue(),digits).toBe('2028-02-12');
    expect.soft(await page.locator('tbody tr').count(),digits).toBe(2);
  }
});

// Reuse the real suite shell, room projections and booking validator from fixture().
// Only calculate proposed messages in memory. No provider or live recipients.
function syntheticVenueNotices(previous, data) {
  const members = ['user','power'].map(person).concat({ role:'power', email:'unassigned@gsps.edu.sg' });
  const contacts = members.map(({ email }, index) => ({
    email, id:email, name:'Fixture ' + index, mobile:'8000000' + index,
  }));
  return { previous, data, contacts, members, revision:9, now:Date.parse(today + 'T08:00:00+08:00') };
}

for (const deployed of [false, true])
  test('Admin assigns and removes an ordinary room owner in ' + (deployed ? 'Deploy' : 'local') + ' rooms', async ({page})=>{
    const {read,studio}=await fixture(page,'admin',[],{
      deployed, studio:{owners:[],restricted:false},
    });
    const edit=async()=>{
      await button(page,'Room settings').click();
      await button(page.getByRole('row').filter({hasText:'Studio'}),'Edit').click();
    };
    const dialog=page.getByRole('dialog',{name:'Edit venue'});
    const owner=dialog.getByLabel(person('power').email);
    const ownership=dialog.getByLabel('Room ownership',{exact:true});
    const policy=dialog.getByLabel('Booking policy',{exact:true});
    const saved=()=>read().rooms.find(r=>r.id===studio.id);
    const save=async()=>{
      await button(dialog,'Save changes').click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await edit();
    };
    await edit();
    await expect(dialog.getByLabel('Special venue')).toHaveCount(0);
    await expect(ownership.locator('option:checked')).toHaveText('No owner');
    await ownership.selectOption({label:'Assigned owners'});
    await expect(owner).toBeVisible();
    await expect(dialog.getByLabel(person('user').email)).toHaveCount(0);
    await owner.check();
    await policy.selectOption({label:'Confirm and notify owners'});
    await save();
    expect(saved()).toMatchObject({owners:[person('power').email],restricted:false});
    await expect(ownership.locator('option:checked')).toHaveText('Assigned owners');
    await expect(owner).toBeChecked();
    await expect(policy.locator('option:checked')).toHaveText('Confirm and notify owners');
    await policy.selectOption({label:'Require owner approval'});
    await save();
    expect(saved()).toMatchObject({owners:[person('power').email],restricted:true});
    await expect(policy.locator('option:checked')).toHaveText('Require owner approval');
    await ownership.selectOption({label:'No owner'});
    await save();
    await expect(dialog.getByLabel('Special venue')).toHaveCount(0);
    await expect(ownership.locator('option:checked')).toHaveText('No owner');
    expect(saved().owners || []).toEqual([]);
    expect(saved().enabled).toBe(true);
  });

for (const restricted of [false,true])
  test('Ordinary room owners receive a single ' + (restricted ? 'approval request' : 'confirmed booking notice'), async ({page})=>{
    const {venueNotices}=await import('../server/wa-venues.mjs');
    const {read,as,studio,other}=await fixture(page,'user',[],{
      deployed:true,studio:{restricted,owners:[person('power').email]},
    });
    const before=structuredClone(read());
    const purpose='Private rehearsal arrangement';
    await cells(page,studio).nth(6).click();
    await page.getByLabel('Purpose or preparation').fill(purpose);
    await button(page,'Review booking').click();
    const dialog=page.getByRole('dialog');
    await expect(dialog).not.toContainText(person('power').email);
    await button(dialog,restricted?'Request approval':'Save').click();
    await expect(dialog).toHaveCount(0);
    const saved=read().bookings.at(-1);
    expect(saved).toMatchObject({room:studio.id,status:restricted?'Pending':'Confirmed',owner:person('user').email,purpose});
    const args=syntheticVenueNotices(before,read());
    const notices=venueNotices(args).filter(job=>job.bookingId===saved.id);
    expect.soft(notices.map(job=>job.recipient.email).sort()).toEqual([person('power').email,person('user').email].sort());
    expect(JSON.stringify(notices.map(job=>job.fields))).not.toContain(purpose);
    expect(venueNotices({...args,previous:read()})).toHaveLength(0);
    await as('power');
    await expect(button(page,'Room settings')).toHaveCount(0);
    await button(page,'Approvals').click();
    const request=page.getByRole('row').filter({hasText:purpose});
    await expect(request).toHaveCount(restricted?1:0);
    if (restricted) {
      await button(request,'Approve').click();
      await button(dialog,'Approve').click();
      await expect(dialog).toHaveCount(0);
      expect(read().bookings.at(-1)).toEqual({...saved,status:'Confirmed'});
    } else await expect(button(page,'Approve')).toHaveCount(0);
    await as('user');
    await button(page,'My bookings').click();
    await expect(page.getByRole('row').filter({hasText:purpose})).toContainText('Confirmed');
    expect(read().bookings[0]).toEqual(other);
  });

test('Confirmed booking link lets current assigned owner read without deciding or amending', async ({page})=>{
  const {read,studio,other}=await fixture(page,'power',[],{
    studio:{restricted:false,owners:[person('power').email]},
  });
  const target={...other,id:randomUUID(),room:studio.id,from:'11:00',to:'11:30',owner:person('user').email,purpose:'Private rehearsal arrangement'};
  read().bookings.push(target);
  const writes=[];
  page.on('request',req=>{if(req.url().endsWith('/api/save'))writes.push(req.url())});
  await page.goto(origin+'/v2/venues/?booking='+target.id);
  await expect(button(page,'Room dashboard')).toBeVisible();
  await expect.soft(page.locator('body')).toContainText(target.purpose);
  await expect(page.locator('body')).not.toContainText(other.purpose);
  for(const label of ['Approve','Decline','Amend','Cancel'])await expect(button(page,label)).toHaveCount(0);
  read().rooms.find(r=>r.id===studio.id).owners=[];
  await page.reload();
  await expect(page.getByRole('heading',{name:'Booking unavailable'})).toBeVisible();
  await expect(page.locator('body')).not.toContainText(target.purpose);
  expect(writes).toEqual([]);
});

for (const scenario of [
  {policy:'No owner', owners:[], restricted:false, statuses:['Confirmed','Confirmed','Confirmed']},
  {policy:'Confirm and notify owners', owners:[person('power').email], restricted:false, statuses:['Confirmed','Pending','Pending']},
  {policy:'Require owner approval', owners:[person('power').email], restricted:true, statuses:['Pending','Pending','Pending']},
])
  test('Weekly review, saved dates and approvals match policy ' + scenario.policy,async({page})=>{
    const {read,as,studio}=await fixture(page,'user',[],{
      studio:{owners:scenario.owners,restricted:scenario.restricted},
    });
    const purpose='Weekly studio group';
    await cells(page,studio).nth(6).click();
    await button(page,'Repeating').click();
    await page.getByLabel('Purpose or preparation').fill(purpose);
    await button(page,'Review booking').click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('Number of weekly occurrences').fill('3');
    const preview=dialog.getByRole('list',{name:'Booking dates'}).getByRole('listitem');
    await expect(preview).toHaveCount(3);
    expect.soft(await preview.locator('span').allTextContents()).toEqual(
      scenario.statuses.map(s=>s==='Pending'?'Needs approval':'Confirms if available'));
    await expect(dialog).not.toContainText(person('power').email);
    await button(dialog,scenario.restricted?'Request approval':'Save').click();
    await expect(dialog).toHaveCount(0);
    const bookings=read().bookings.filter(b=>b.purpose===purpose);
    expect(bookings.map(b=>b.date)).toEqual(['2027-02-01','2027-02-08','2027-02-15']);
    expect.soft(bookings.map(b=>b.status)).toEqual(scenario.statuses);
    expect(new Set(bookings.map(b=>b.series)).size).toBe(1);
    await page.reload();
    await button(page,'My bookings').click();
    const rows=page.getByRole('row').filter({hasText:purpose});
    await expect(rows).toHaveCount(3);
    for(const [i,b] of bookings.entries())
      expect.soft(await rows.filter({hasText:b.date}).innerText()).toContain(scenario.statuses[i]);
    await as('power');
    if (scenario.owners.length) {
      await button(page,'Approvals').click();
      const pending=page.getByRole('row').filter({hasText:purpose});
      await expect(pending).toHaveCount(scenario.statuses.filter(s=>s==='Pending').length);
      for (const [index,b] of bookings.entries())
        await expect(pending.filter({hasText:b.date})).toHaveCount(scenario.statuses[index]==='Pending'?1:0);
    } else {
      await expect(button(page,'Book a venue')).toBeVisible();
      await expect(page.locator('body')).not.toContainText(purpose);
      await expect(button(page,'Approve')).toHaveCount(0);
    }
  });
test('Assigned owner can change policy only for the assigned room without changing ownership',async({page})=>{
  const {read,studio,as}=await fixture(page,'power',[],{studio:{restricted:true}});
  const otherRooms=read().rooms.filter(room=>room.id!==studio.id);
  await button(page,'Room dashboard').click();
  const settings=button(page.getByRole('row').filter({hasText:'Studio'}),'Booking policy');
  await expect(button(page,'Booking policy')).toHaveCount(1);
  await settings.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByLabel('Room ownership')).toHaveCount(0);
  await expect(dialog.getByLabel(person('power').email)).toHaveCount(0);
  const policy=dialog.getByLabel('Booking policy',{exact:true});
  await expect(policy.locator('option:checked')).toHaveText('Require owner approval');
  await policy.selectOption({label:'Confirm and notify owners'});
  await button(dialog,'Save changes').click();
  await expect(dialog).toHaveCount(0);
  expect(read().rooms.find(r=>r.id===studio.id)).toMatchObject({owners:[person('power').email],restricted:false});
  expect(read().rooms.filter(room=>room.id!==studio.id)).toEqual(otherRooms);
  await as('user');
  await button(page,'Room dashboard').click();
  await expect(button(page,'Booking policy')).toHaveCount(0);
  await button(page,'Book a venue').click();
  await cells(page,studio).nth(6).click();
  await button(page,'Review booking').click();
  await button(dialog,'Save').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings.at(-1)).toMatchObject({room:studio.id,status:'Confirmed'});
});

test('Owner notices list only current confirmations for assigned notify rooms without making a decision',async({page})=>{
  await page.setViewportSize({width:320,height:760});
  const {read,studio,other,as}=await fixture(page,'power',[],{studio:{restricted:false}});
  const confirmed={...other,id:randomUUID(),room:studio.id,owner:person('user').email,purpose:'Choir practice'};
  read().bookings.push(confirmed,
    {...confirmed,id:randomUUID(),date:'2027-01-01',purpose:'Ended'},
    {...confirmed,id:randomUUID(),date:'2027-02-02',status:'Pending',purpose:'Later request'},
    {...confirmed,id:randomUUID(),date:'2027-02-03',status:'Cancelled',purpose:'Released'});
  const saved=structuredClone(read());
  await page.reload();
  const notices=button(page,'Owner notices');
  await expect(notices).toBeInViewport({ratio:1});
  await notices.click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('Choir practice');
  await expect(page.locator('body')).not.toContainText(other.purpose);
  await expect(page.locator('tbody')).not.toContainText('Later request');
  for(const label of ['Approve','Decline','Cancel','Amend']) await expect(button(page,label)).toHaveCount(0);
  expect(read()).toEqual(saved);
  await as('user');
  await expect(notices).toHaveCount(0);
  read().rooms.find(r=>r.id===studio.id).owners=[];
  await as('power');
  await expect(notices).toHaveCount(0);
});

test('Owner notices expire on the open page at the end of the booking in Singapore',async({page})=>{
  const {read,studio,other}=await fixture(page,'power',[],{studio:{restricted:false},time:'09:29:00'});
  Object.assign(other,{room:studio.id});
  const before=structuredClone(read());
  await page.reload();
  const notices=button(page,'Owner notices');
  await notices.click();
  await expect(page.locator('tbody')).toContainText(other.purpose);
  await page.clock.fastForward(75000);
  await expect(page.getByText('No current or upcoming confirmations for these rooms.')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(other.purpose);
  await expect(notices.locator('.badge')).toHaveCount(0);
  expect(read()).toEqual(before);
});

for (const repeat of [true,false]) test('Returning to the original room keeps approval for a '+(repeat?'repeat':'single booking'),async({page})=>{
  const alternate=room('D1','Rehearsal room',{owners:[person('power').email],restricted:true});
  const {hall,studio,other,read,as}=await fixture(page,'user',[alternate],{studio:{restricted:!repeat}});
  const target={...other,id:randomUUID(),date:'2027-02-08',room:studio.id,owner:person('user').email,
    purpose:'Orchestra',series:repeat ? randomUUID() : '',status:'Pending'};
  if (repeat) read().bookings.push({...target,id:randomUUID(),date:today,purpose:'Practice',status:'Confirmed'});
  read().bookings.push(target);
  const row=page.getByRole('row').filter({hasText:'Orchestra'}),dialog=page.getByRole('dialog');
  await as('power');
  await button(page,'Approvals').click();
  await button(row,'Approve').click();
  await button(dialog,'Approve').click();
  await expect(dialog).toHaveCount(0);
  const approved=structuredClone(read().bookings.at(-1));
  expect(approved.status).toBe('Confirmed');
  await as('user');
  await button(page,'My bookings').click();
  await button(row,'Amend').click();
  const venue=dialog.getByLabel('Venue',{exact:true});
  const request=button(dialog,'Request approval');
  await expect(request).toBeDisabled();
  await venue.selectOption(hall.id);
  await expect(button(dialog,'Save')).toBeEnabled();
  await venue.selectOption(alternate.id);
  await expect(request).toBeEnabled();
  await venue.selectOption(studio.id);
  await expect(request).toBeDisabled();
  await expect(dialog).toContainText('This booking stays confirmed');
  await dialog.getByLabel('Purpose').fill('Orchestra ');
  await expect(request).toBeDisabled();
  await dialog.getByLabel('Group size').fill('7');
  await expect(request).toBeEnabled();
  await dialog.getByLabel('Group size').fill(String(approved.size));
  await expect(request).toBeDisabled();
  await button(dialog,'Cancel').click();
  expect(read().bookings.at(-1)).toEqual(approved);
  await as('power');
  await button(page,'Approvals').click();
  await expect(row).toHaveCount(0);
});

test('A pending request remains pending after policy changes and reassigned repeats follow the destination rule',async({page})=>{
  const extra=room('B2','Library',{owners:[person('power').email],restricted:false});
  const {read,studio,other,hall}=await fixture(page,'user',[extra],{studio:{restricted:false}});
  const later={...other,id:randomUUID(),room:studio.id,status:'Pending',owner:person('user').email,date:'2027-02-08',purpose:'Original'};
  read().bookings.push(later);
  await page.reload();
  const dialog=page.getByRole('dialog');
  await button(page,'My bookings').click();
  await button(page,'Amend').click();
  await dialog.getByLabel('Purpose').fill('Updated');
  await button(dialog,'Request approval').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[1]).toMatchObject({status:'Pending',purpose:'Updated'});
  const [first,next]=read().bookings;
  first.series=next.series=randomUUID();
  await page.reload();
  await button(page,'My bookings').click();
  await button(page,'Amend').click();
  await dialog.getByLabel('Venue',{exact:true}).selectOption(extra.id);
  await expect(dialog).not.toContainText(first.purpose);
  await expect(button(dialog,'Request approval')).toBeVisible();
  await dialog.getByLabel('Venue',{exact:true}).selectOption(hall.id);
  await expect(button(dialog,'Save')).toBeVisible();
  await dialog.getByLabel('Venue',{exact:true}).selectOption(extra.id);
  await button(dialog,'Request approval').click();
  await expect(dialog).toHaveCount(0);
  expect(read().bookings[1]).toMatchObject({room:extra.id,status:'Pending'});
});

test('Mobile WhatsApp settings distinguish Venue switch state from each approved template',async({page})=>{
  const {mergeTemplates,venueApprovalTemplate,venueCancellationTemplate,venueOwnerTemplate}=await import('../server/wa-catalog.mjs');
  const templates=mergeTemplates([
    {...venueApprovalTemplate,status:'APPROVED'},
    {...venueCancellationTemplate,status:'APPROVED'},
    {...venueOwnerTemplate,status:'PENDING'},
  ]).filter(t=>t.key?.startsWith('venue_'));
  await page.setViewportSize({width:320,height:760});
  await fixture(page,'admin');
  await page.evaluate(async templates=>{
    const {connectionPanel}=await import('/v2/venues/suite-whatsapp-settings.js');
    const css=document.createElement('link');
    css.rel='stylesheet';
    css.href='/v2/venues/suite-whatsapp.css';
    document.head.append(css);
    await new Promise(resolve=>css.onload=resolve);
    document.body.replaceChildren(connectionPanel({
      ready:true,enabled:false,templates,updatedAt:1,connection:{displayNumber:'Example',missing:[]},
      categories:[{key:'venue_booking',label:'Venue bookings',enabled:true,templateKey:'venue_booking'}],
    },true,()=>{throw Error('Settings must stay unchanged')},()=>null));
  },templates);
  await expect(page.getByText('Automatic dispatch off · Venue bookings on')).toBeVisible();
  await expect(page.locator('.wa-connection dl').last().locator('dd')).toHaveText([
    'Approved','Approved','Pending in catalogue','No approved template',
  ]);
  await expect(page.getByText(/Missing approved templates for Venue bookings/)).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});

test('Venues distinguishes unchanged pending notices from a verified refresh',async({page})=>{
  await page.setViewportSize({width:320,height:690});
  await fixture(page,'admin');
  const render=updatedAt=>page.evaluate(async updatedAt=>{
    const {connectionPanel}=await import('/v2/venues/suite-whatsapp-settings.js');
    const templates=['venue_approval','venue_cancellation'].map(key=>({
      key,status:updatedAt===2?'APPROVED':'PENDING',preferred:updatedAt===2,
    }));
    document.body.replaceChildren(connectionPanel({
      ready:true,enabled:true,templates,updatedAt,venueReview:{revision:1,at:2},
      connection:{displayNumber:'Example',missing:[],checkedAt:1},
      categories:[{key:'venue_booking',label:'Venue bookings',enabled:true}],
    },true,()=>{throw Error('Read only')},()=> '11:35'));
  },updatedAt);
  await render(1);
  await expect(page.getByText('Pending in catalogue',{exact:true})).toHaveCount(2);
  await expect(page.getByText(/saved catalogue is unchanged/)).toBeVisible();
  await render(2);
  await expect(page.getByText('Approved',{exact:true})).toHaveCount(2);
  await expect(page.getByText('Venues approvals refreshed from Meta at 11:35 SGT.')).toBeVisible();
  await render(3);
  await expect(page.getByText(/Venues approvals refreshed|saved catalogue is unchanged/)).toHaveCount(0);
});

for (const dialog of [false,true]) test('A pending link expires while '+(dialog?'confirming approval':'reading the request'),async({page})=>{
  const {read,studio,other}=await fixture(page,'power',[],{time:'09:28:00'});
  Object.assign(other,{room:studio.id,status:'Pending'});
  const before=structuredClone(read());
  await page.goto(reviewUrl(other.id));
  await expect(button(page,'Approve')).toBeVisible();
  if (dialog) await button(page,'Approve').click();
  await page.clock.fastForward(150000);
  if (dialog) {
    const modal=page.getByRole('dialog');
    await button(modal,'Approve').click();
    await expect(modal.getByRole('alert')).toContainText('ended');
    await button(modal,'Cancel').click();
  }
  await expect(page.getByRole('heading',{name:'Booking unavailable'})).toBeVisible();
  await expect(button(page,'Approve')).toHaveCount(0);
  await button(page,'Approvals').click();
  await expect(button(page,'Approve')).toHaveCount(0);
  await expect(button(page,'Decline')).toBeVisible();
  expect(read()).toEqual(before);
});
test('A fully closed school keeps the date and occupancy without mounting 3146 disabled booking slots',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const extra=Array.from({length:139},(_,i)=>room('Z'+i,'Space '+i,{enabled:false}));
  const {read,studio}=await fixture(page,'admin',extra,{roster:true,source:'Baseline timetable'});
  for(const r of read().rooms) r.enabled=false;
  const original=structuredClone(read());
  await page.reload();
  await expect(page.getByText(/All rooms are closed/)).toBeVisible();
  await expect(page.locator('button.grid-cell')).toHaveCount(0);
  await expect(button(page,'Review booking')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const picker=page.getByLabel('Booking date',{exact:true});
  await picker.fill('2027-02-02');
  await button(page,'Show closed rooms (143)').click();
  await expect(picker).toHaveValue('2027-02-02');
  await expect(page.locator('button.grid-cell:disabled')).toHaveCount(3146);
  await expect(page.locator('button.grid-cell:enabled')).toHaveCount(0);
  await page.getByLabel('Find a room').fill('Z53');
  await expect(page.locator('.timetable tbody tr:visible')).toHaveCount(1);
  await button(page,'Hide closed rooms (143)').click();
  await expect(page.locator('.grid-cell')).toHaveCount(0);
  await expect(picker).toHaveValue('2027-02-02');
  await button(page,'Today').click();
  await button(page,'View room schedules').click();
  await expect(page.getByRole('row').filter({hasText:studio.name})).toContainText(/Timetable|09:00/i);
  await button(page,'Book a venue').click();
  await button(page,'Manage rooms').click();
  await expect(button(page,'Room settings')).toHaveAttribute('aria-current','page');
  expect(read()).toEqual(original);
});

test('Ordinary staff can inspect closed rooms without losing an open selection or gaining settings',async({page})=>{
  const {hall,closed,read}=await fixture(page);
  const original=structuredClone(read());
  await expect(cells(page,closed)).toHaveCount(0);
  await cells(page,hall).nth(7).click();
  await page.getByLabel('Purpose or preparation').fill('Planning');
  await button(page,'Show closed rooms (1)').click();
  await expect(cells(page,closed).and(page.locator(':disabled'))).toHaveCount(22);
  await expect(cells(page,hall).nth(7)).toHaveAttribute('aria-pressed','true');
  await button(page,'Hide closed rooms (1)').click();
  await expect(page.getByLabel('Purpose or preparation')).toHaveValue('Planning');
  await expect(button(page,'Review booking')).toBeEnabled();
  expect(read()).toEqual(original);
  for(const r of read().rooms) r.enabled=false;
  await page.reload();
  await expect(button(page,'Show closed rooms (4)')).toBeVisible();
  await expect(button(page,'Manage rooms')).toHaveCount(0);
  await expect(button(page,'Room settings')).toHaveCount(0);
});
for (const [mode,width] of [['free',390],['notify',1366],['approval',390]]) {
  test('New Deploy room keeps '+mode+' policy through reload and real booking at '+width,async({page})=>{
    const {DatabaseSync}=await import('node:sqlite');
    const {Suite}=await import('../server/suite.mjs');
    const db=new DatabaseSync(':memory:');
    const sql={exec(query,...args){
      const result=db.prepare(query).all(...args);
      result.toArray=()=>result.slice();
      return result;
    }};
    try {
      const admin=person('admin'), owner=person('power');
      const env={ADMIN_EMAILS:admin.email+',another@gsps.edu.sg'};
      const backend=(user,op='state',body)=>new Suite(sql,env).run('venues',op,user,body);
      const selected={id:randomUUID(),unit:'S1',name:'Project space'};
      const sibling={...selected,id:randomUUID(),unit:'S2'};
      db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
      sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({venues:[selected,sibling]}));
      backend(admin,'members',{expectedActor:admin.email,revision:backend(admin).access.revision,
        operation:'add',role:'power',emails:owner.email});
      await page.setViewportSize({width,height:850});
      const {as}=await fixture(page,'admin',[],{backend,today:'2099-04-07'});
      const dialog=page.getByRole('dialog');
      const edit=async()=>{
        await button(page,'Room settings').click();
        await button(page.getByRole('row').filter({hasText:'S1'}),'Edit').click();
      };
      await edit();
      await dialog.getByLabel('Open for bookings').selectOption('Yes');
      const owners=dialog.getByLabel('Room ownership',{exact:true});
      if (mode!=='free') {
        await owners.selectOption('assigned');
        await dialog.getByLabel(owner.email).check();
        await dialog.getByLabel('Booking policy').selectOption(mode);
      }
      await button(dialog,'Save changes').click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await edit();
      await expect(owners).toHaveValue(mode==='free'?'none':'assigned');
      if (mode!=='free') await expect(dialog.getByLabel('Booking policy')).toHaveValue(mode);
      const rooms=backend(admin).data.rooms;
      expect(rooms.find(r=>r.id===sibling.id).enabled).toBe(false);
      expect(rooms.find(r=>r.id===selected.id).enabled).toBe(true);
      await as('user');
      const purpose='Set up twelve tables';
      await cells(page,selected).nth(6).click();
      await page.getByLabel('Purpose or preparation').fill(purpose);
      await button(page,'Review booking').click();
      await button(dialog,mode==='approval'?'Request approval':'Save').click();
      await expect(dialog).toHaveCount(0);
      const booking=backend(admin).data.bookings[0];
      expect(booking).toMatchObject({room:selected.id,purpose,status:mode==='approval'?'Pending':'Confirmed'});
      if (mode==='free') expect(backend(owner).data.bookings[0].purpose).toBeUndefined();
      else {
        await as('power');
        await button(page,mode==='approval'?'Approvals':'Owner notices').click();
        await expect(page.locator('main')).toContainText(purpose);
      }
    } finally {db.close();}
  });
}
