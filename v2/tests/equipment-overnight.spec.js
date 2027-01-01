import { test, expect } from '@playwright/test';
import { fixture } from './lord-fixture.mjs';

const day = '2026-12-31';
const next = '2027-01-01';
const email = 'test.borrower@gsps.edu.sg';
const types = ['iPad', 'Samsung Tablet', 'HP Acad Laptop', 'MacBook Neo'];
const items = types.map((deviceType, i) => ({
  id: 'asset' + i, name: 'Set ' + i, cart: 'Unit ' + i, capacity: 14, enabled: true, buffer: 30, deviceType,
}));

function booking(i, status = 'Booked') {
  return {
    id: 'test000' + i, owner: email, name: items[i].cart, date: day, className: 'Synthetic',
    subject: 'Science', requested: 4, from: '08:00', to: '08:30', status,
    items: [{ ...items[i], out: status === 'Collected' ? 4 : 0, returned: 0 }],
    ...(status === 'Collected' && {collectedAt: day + 'T08:00:00+08:00'}),
  };
}

async function open(page, app, time, bookings = [], role = 'admin', jobs = []) {
  await page.clock.install({ time: new Date(day + 'T' + time + '+08:00') });
  const data = {items, bookings, events: [], jobs};
  await page.route('**/api/state', route => route.fulfill({json: {user: {email,role}, revision: 1, data}}));
  await page.route('**/api/save', route => route.abort());
  await page.goto('/v2/' + app + '/');
  await page.locator(app === 'lord' ? '.menu-action' : '.metric-grid').first().waitFor();
}
const book = page => page.getByRole('button', {name: /^Book Devices /}).click();
const dateField = page => page.getByLabel('Date', {exact: true});
const metric = (page, name) => page.locator('.metric-card').filter({hasText:name}).locator('strong');

test('LORD starts a fresh booking on the new Singapore date after midnight', async ({page}) => {
  await open(page, 'lord', '23:59:30');
  await page.clock.fastForward(60000);
  await book(page);
  await expect(dateField(page)).toHaveValue(next);
});

test('LORD keeps unfinished booking values at midnight and warns before backdating', async ({page}) => {
  await open(page, 'lord', '23:59:30');
  await book(page);
  const subject = page.getByLabel('Subject (public)');
  await subject.fill('Keep my input');
  await page.clock.fastForward(60000);
  await expect(dateField(page)).toHaveValue(day);
  await expect(subject).toHaveValue('Keep my input');
  await expect(page.locator('.booking-card [role="status"]')).toContainText(next);
  await expect(page.locator('.equipment-now')).toBeHidden();
});

test('OVERLORD updates Today counts across Singapore midnight and follows the current date', async ({page}) => {
  await open(page, 'overlord', '23:59:30', [booking(0),booking(1),{...booking(2),date:next}]);
  await expect(metric(page, 'Bookings today')).toHaveText('2');
  await page.clock.fastForward(60000);
  await expect(metric(page, 'Bookings today')).toHaveText('1');
  await expect(dateField(page)).toHaveValue(next);
  await expect(page.locator('.movement.booking')).toHaveCount(1);
  await expect(page.locator('.equipment-now')).toBeHidden();
});

test('OVERLORD updates actual movement and overdue status without reopening the page', async ({page}) => {
  await open(page, 'overlord', '08:29:45', [booking(0, 'Collected')]);
  const bar = page.locator('.movement:not(.booking)');
  const width = (await bar.boundingBox()).width;
  await expect(bar).toHaveClass(/active/);
  await page.clock.fastForward(90000);
  await expect(bar).toHaveClass(/grace/);
  expect((await bar.boundingBox()).width).toBeGreaterThan(width);
  await page.clock.fastForward(30 * 60000);
  await expect(bar).toHaveClass(/overdue/);
  await expect(metric(page, 'Overdue')).toHaveText('1');
});

test('Inventory choices survive reload and drive LORD labels and STARLORD thumbnails', async ({page, baseURL}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const f = await fixture({spare: 4});
  try {
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === '/v2/starlord/api/board') return route.fulfill({json:await f.board()});
      const [,app,op] = /^\/v2\/(lord|overlord)\/api\/(state|save)$/.exec(url.pathname) || [];
      if (!app) return route.continue();
      if (op === 'state') return route.fulfill({json:await f.state(f.admin,app)});
      const {revision,data} = req.postDataJSON();
      return route.fulfill({json:await f.save(revision,data,f.admin,app)});
    });
    await page.clock.setFixedTime(new Date(f.date + 'T08:15:00+08:00'));
    await page.goto('/v2/overlord/');
    const inventory = page.getByRole('button',{name:'Inventory',exact:true});
    const row = i => page.getByRole('row').filter({hasText:'Tray ' + i});
    await inventory.click();
    for (const [i,type] of types.entries()) {
      await row(i).getByRole('button',{name:'Edit',exact:true}).press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Device type',{exact:true}).selectOption({label:type});
      await dialog.getByLabel('Turnaround periods').fill('1');
      await dialog.getByRole('button',{name:'Save changes'}).press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(row(i)).toContainText(type);
    }
    await page.reload();
    await inventory.click();
    for (const [i,type] of types.entries()) {
      await expect(row(i)).toContainText(type);
      const {revision} = await f.state(f.admin,'lord');
      await f.save(revision,{...f.command(i),notes:'Private note'},f.admin,'lord');
    }
    await page.goto('/v2/lord/');
    await book(page);
    for (const [i,type] of types.entries()) {
      await expect(page.locator('.resource-name').filter({hasText:'Cart ' + i}).locator('small')).toHaveText(type);
    }
    const board = await f.board();
    expect(board.bookings).toHaveLength(4);
    expect(JSON.stringify(board)).not.toMatch(/Private note|@gsps|owner|email|notes/i);
    await page.goto('/v2/starlord/');
    const images = ['device-ipad.webp','device-android.webp','device-laptop.jpg','device-mbn.webp'];
    for (const [i,type] of types.entries()) {
      const img = page.locator('.tile').filter({hasText:'Cart ' + i}).getByAltText(type,{exact:true});
      await expect(img).toHaveAttribute('src',images[i]);
      await expect.poll(() => img.evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
    }
  } finally {
    f.db.close();
  }
});

test.describe('Singapore timing on a browser outside Singapore', () => {
  test.use({timezoneId:'America/New_York'});
  test('STARLORD distinguishes a confirmed empty day from an unavailable feed', async ({page}) => {
    await page.clock.install({time:new Date(day + 'T08:30:00+08:00')});
    let online = true;
    await page.route('**/api/board', route => online
      ? route.fulfill({json:{ok:true,date:day,bookings:[]}})
      : route.fulfill({status:503,json:{ok:false}}));
    await page.goto('/v2/starlord/');
    await expect(page.locator('#feedStatus')).toContainText('Updated');
    online = false;
    await page.reload();
    await expect(page.locator('#feedStatus')).toContainText('last updated');
    await expect(page.locator('#activeGrid')).toContainText('No active or upcoming bookings');
    await expect(page.locator('#pastStrip')).toContainText('No past or returned bookings');
  });

  test('STARLORD clears yesterday during a midnight feed failure and recovers', async ({page}) => {
    await page.clock.install({time:new Date(day + 'T23:59:30+08:00')});
    const feed = (date,resource) => {
      const epochStart = Date.parse(date + 'T08:00:00+08:00');
      return {ok:true,date,bookings:[{
        deviceType:'iPad',resource,reference:'Loan A1',epochStart,epochEnd:epochStart+1800000,
        startTime:'8:00 AM',endTime:'8:30 AM',movementState:'Booked',requestedQuantity:4,
      }]};
    };
    let count = 0;
    await page.route('**/api/board',route => {
      count++;
      if (count === 2) return route.fulfill({status:503,json:{ok:false}});
      return route.fulfill({json: count <= 3 ? feed(day,'Old cart') : feed(next,'Fresh cart')});
    });
    await page.goto('/v2/starlord/');
    await expect(page.locator('body')).toContainText('Old cart');
    await page.reload();
    await expect(page.locator('#feedStatus')).toContainText('Live update delayed');
    await expect(page.locator('body')).toContainText('Old cart');
    await page.clock.fastForward(35000);
    await expect(page.locator('body')).not.toContainText('Old cart');
    await expect(page.locator('#currentDayLabel')).toHaveText('Friday');
    await expect(page.locator('#feedStatus')).toContainText('live update delayed');
    await expect(page.locator('#activeGrid')).not.toContainText('No active or upcoming bookings');
    await expect(page.locator('#pastStrip')).not.toContainText('No past or returned bookings');
    await expect(page.locator('.error-card')).toContainText('Retrying');
    await page.clock.fastForward(31000);
    await expect(page.locator('.tile')).toContainText('Fresh cart');
  });

  for (const app of ['lord','overlord']) {
    test(app + ' shows the Singapore time line inside the visible timetable only',async ({page}) => {
      await open(page,app,'06:59:30');
      if (app === 'lord') await book(page);
      const line = page.locator('.equipment-now');
      await expect(line).toBeHidden();
      await page.clock.fastForward(45000);
      await expect(line).toBeVisible();
      await page.clock.fastForward(10 * 3600000 + 59 * 60000);
      await expect(line).toBeVisible();
      await page.clock.fastForward(60000);
      await expect(line).toBeHidden();
    });
  }
});

for (const role of ['user','power','admin']) {
  test('LORD enforces both sides of a booking buffer for ' + role,async ({page}) => {
    await open(page,'lord','07:00:00',[booking(0)],role);
    await book(page);
    const slot = i => page.locator('[data-slot="asset0:' + i + '"]');
    await expect(slot(0)).toBeEnabled();
    await expect(slot(2)).toBeDisabled();
    await expect(slot(4)).toBeEnabled();
    await slot(0).press('ArrowRight');
    await expect(slot(role === 'admin' ? 1 : 4)).toBeFocused();
    for (const i of [1,3]) {
      if (role !== 'admin') {
        await expect(slot(i)).toBeDisabled();
        continue;
      }
      await slot(i).press('Enter');
      await slot(i).press('Space');
      const reason = page.getByLabel(/Administrator reason/);
      await expect(reason).toBeVisible();
      expect(await reason.evaluate(el => el.required && !el.checkValidity())).toBe(true);
      await page.getByRole('button',{name:/Clear selection.*Unit 0/}).click();
      await page.getByRole('button',{name:'Clear selection',exact:true}).click();
    }
  });
}

test('OVERLORD respects an explicit date selection when Today rolls over', async ({page}) => {
  await open(page,'overlord','23:59:30',[booking(0)]);
  await page.getByRole('button',{name:'Previous day'}).press('Enter');
  await page.clock.fastForward(60000);
  await expect(dateField(page)).toHaveValue('2026-12-30');
  await expect(metric(page,'Bookings today')).toHaveText('0');
  await page.getByRole('button',{name:'Today',exact:true}).press('Enter');
  await expect(dateField(page)).toHaveValue(next);
});

test('OVERLORD preserves a keyboard editing session on rollover and resumes Today after Escape', async ({page}) => {
  await open(page,'overlord','23:59:30',[booking(0)]);
  await page.locator('.movement.booking').press('Enter');
  const dialog = page.getByRole('dialog',{name:'Edit booking'});
  const subject = dialog.getByLabel('Subject (public)');
  await subject.fill('Draft title');
  await page.clock.fastForward(60000);
  await expect(subject).toBeFocused();
  await expect(subject).toHaveValue('Draft title');
  await expect(dateField(dialog)).toHaveValue(day);
  await expect(dialog.locator('[role="status"]')).toContainText(next);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.movement.booking')).toBeFocused();
  await page.clock.fastForward(16000);
  await expect(dateField(page)).toHaveValue(next);
  await expect(page.getByRole('button',{name:'Today',exact:true})).toBeFocused();
});

test('OVERLORD keeps a keyboard edit opener while an overdue loan extends the timeline',async ({page}) => {
  await open(page,'overlord','18:59:30',[booking(0,'Collected'),booking(1)]);
  const opener = page.locator('.movement.booking').nth(1);
  await opener.press('Enter');
  const subject = page.getByRole('dialog').getByLabel('Subject (public)');
  await subject.fill('Hold this draft');
  await page.clock.fastForward(60000);
  await expect(subject).toBeFocused();
  await expect(subject).toHaveValue('Hold this draft');
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await page.clock.fastForward(16000);
  await expect(page.locator('.period-head')).toHaveCount(26);
  await expect(opener).toBeFocused();
});

test('OVERLORD booking records honour the same grace period as the dashboard',async ({page}) => {
  await open(page,'overlord','08:45:00',[booking(0,'Collected')]);
  await expect(page.locator('.movement.grace')).toHaveCount(1);
  await expect(metric(page,'Overdue')).toHaveText('0');
  await page.getByRole('button',{name:'Bookings',exact:true}).click();
  const record = page.getByRole('row').filter({hasText:'Unit 0'});
  await expect(record).toContainText('Grace period');
  const header = page.getByRole('button',{name:'Filter Status',exact:true});
  await header.focus();
  await page.clock.fastForward(16*60000);
  await expect(record).toContainText('Overdue');
  await expect(header).toBeFocused();
});

test('OVERLORD excludes loans returned exactly at the start of another day',async ({page}) => {
  const loan = {...booking(0,'Collected'), status:'Returned', returnedAt:next+'T00:00:00+08:00'};
  await open(page,'overlord','23:59:30',[loan]);
  await expect(page.locator('.movement.returned')).toHaveCount(1);
  await page.clock.fastForward(60000);
  await expect(dateField(page)).toHaveValue(next);
  await expect(page.locator('.movement.returned')).toHaveCount(0);
});

test('OVERLORD keyboard photo viewer skips unsafe and unrelated photos and returns focus',async ({page}) => {
  const loan = booking(0,'Collected');
  const photo = {type:'photo',booking:loan.id,status:'done'};
  const jobs = [
    {...photo,fileId:'first',filename:'Front'},
    {...photo,fileId:'second',filename:'Back'},
    {...photo,fileId:'bad/../name',filename:'Unsafe'},
    {...photo,fileId:'draft',filename:'Draft',status:'queued'},
    {...photo,fileId:'elsewhere',filename:'Unrelated',booking:'another'},
  ];
  await page.route('https://**/*',route => route.fulfill({contentType:'text/html',body:'Synthetic preview'}));
  await page.setViewportSize({width:320,height:680});
  await open(page,'overlord','08:20:00',[loan],'admin',jobs);
  const bar = page.locator('.movement.active');
  await bar.press('Enter');
  const viewer = page.getByRole('dialog',{name:'Collection and return photos'});
  await expect(viewer).toContainText('1 of 2 · Front');
  await expect(viewer.locator('iframe')).toHaveAttribute('referrerpolicy','no-referrer');
  await viewer.getByRole('button',{name:'Previous photo'}).press('Enter');
  await expect(viewer).toContainText('2 of 2 · Back');
  await expect(viewer.getByRole('link')).toHaveAttribute('href','https://drive.google.com/file/d/second/view');
  await viewer.getByRole('button',{name:'Next photo'}).press('Space');
  await expect(viewer).toContainText('1 of 2 · Front');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(bar).toBeFocused();
});

test('OVERLORD excludes bookings with an issue or marked for UAT from the edit dialog',async ({page}) => {
  await open(page,'overlord','08:00:00',[
    {...booking(0),issue:true}, {...booking(1),isolatedTest:true}, {...booking(2),notifyV2:{uat:true}},
  ]);
  await expect(page.locator('.movement.booking')).toHaveCount(3);
  for (const bar of await page.locator('.movement.booking').all()) {
    await bar.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.detail-panel')).toContainText('Synthetic');
    await expect(page.getByRole('button',{name:'Edit booking'})).toHaveCount(0);
  }
});

test('OVERLORD locks a declared borrower while keeping other booking fields editable',async ({page}) => {
  const loan = { ...booking(0), to: '09:00', declarations: [{ outcome: 'later' }] };
  await open(page, 'overlord', '08:40:00', [loan]);
  await page.locator('.movement.booking').press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit booking' });
  const borrower = dialog.getByLabel('Borrower', { exact: true });
  await expect(borrower).toHaveValue(email);
  await expect(borrower).not.toBeEditable();
  await expect(dialog).toContainText(/cancel.*new booking/i);
  await expect(dialog.getByLabel('Subject (public)')).toBeEditable();
});

for (const app of ['lord','overlord']) {
  test(app + ' keeps the time line aligned with a half period on phone and desktop', async ({page}) => {
    await open(page,app,'12:15:00');
    if (app === 'lord') await book(page);
    const head = page.locator(app === 'lord' ? '.slot-time' : '.period-head').nth(10);
    const line = page.locator('.equipment-now');
    for (const width of [320,1280,1920]) {
      await page.setViewportSize({width,height:780});
      const a = await head.boundingBox();
      const b = await line.boundingBox();
      expect(Math.abs((a.x + a.width/2) - (b.x + b.width/2))).toBeLessThan(1);
    }
  });
}

test('LORD warns about staged entries when the form date advances after midnight',async ({page}) => {
  await open(page,'lord','23:59:30');
  await book(page);
  await page.locator('[data-slot="asset0:0"]').press('Enter');
  await page.getByLabel('Class / TG or activity (public)').fill('Synthetic test');
  await page.getByLabel('Subject (public)').fill('Reading');
  await page.locator('[data-slot="asset0:0"]').press('Space');
  await expect(page.getByRole('button',{name:'Confirm booking'})).toBeVisible();
  await page.clock.fastForward(60000);
  await dateField(page).fill(next);
  await expect(page.locator('.booking-card [role="status"]')).toContainText(next);
  await page.getByRole('button',{name:/Clear selection.*Unit 0/}).click();
  await page.getByRole('button',{name:'Clear selection',exact:true}).click();
  await expect(page.locator('.booking-card [role="status"]')).toBeEmpty();
});

test('LORD updates ad hoc links on the new Singapore day without replacing the list',async ({page}) => {
  const before = {...booking(0),id:'00000000-0000-4000-a000-000000000001'};
  const after = {...booking(1),id:'00000000-0000-4000-a000-000000000002',date:next};
  await open(page,'lord','23:59:30',[before,after],'user');
  await page.getByRole('button',{name:/^Manage Bookings /}).press('Enter');
  const copy = cart => page.locator('.loan-record').filter({hasText:cart})
    .getByRole('button',{name:'Copy ad hoc link'});
  const search = page.getByRole('searchbox');
  await search.fill('Unit');
  await expect(copy('Unit 0')).toBeVisible();
  await expect(copy('Unit 1')).toHaveCount(0);
  await page.clock.fastForward(60000);
  await expect(search).toHaveValue('Unit');
  await expect(search).toBeFocused();
  await expect(copy('Unit 0')).toHaveCount(0);
  await expect(copy('Unit 1')).toBeVisible();
});

test('LORD opens reporting for the eligible borrower alone',async ({page}) => {
  const other = {...booking(1),owner:'other@example.test'};
  await open(page,'lord','08:29:30',[booking(0),other],'user');
  await page.getByRole('button',{name:/^Collect Devices /}).press('Enter');
  const report = page.getByRole('button',{name:'Report collection status'});
  await expect(report).toHaveCount(0);
  await page.clock.fastForward(60000);
  await expect(report).toHaveCount(1);
  await expect(page.locator('.loan-record').filter({hasText:'Unit 0'})).toContainText('Report collection status');
  await page.clock.fastForward(60000);
  await expect(report).toHaveCount(1);
});

test('OVERLORD dates wait for a full typed year and restore the selected day when cleared', async ({page}) => {
  await page.setViewportSize({width:360,height:740});
  await open(page,'overlord','08:15:00',[booking(0)]);
  const date = dateField(page);
  await date.fill('');
  await date.blur();
  await expect(date).toHaveValue(day);
  await expect(page.locator('.movement.booking')).toHaveCount(1);
  const typeYear = async (field, year) => {
    await field.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await field.pressSequentially(year);
    await expect(field).toHaveValue(year + '-12-31');
  };
  await typeYear(date,'2027');
  await expect(page.locator('.movement.booking')).toHaveCount(0);
  await date.fill('2100-01-01');
  await date.blur();
  await expect(date).toHaveValue('2027-12-31');
  await date.fill('2099-12-31');
  await expect(page.getByRole('button',{name:'Next day'})).toBeDisabled();
  await date.fill('2000-01-01');
  await expect(page.getByRole('button',{name:'Previous day'})).toBeDisabled();
  await date.fill('2027-12-31');
  await page.getByRole('button',{name:'Bookings',exact:true}).click();
  const selected = page.getByLabel('Day',{exact:true});
  await typeYear(selected,'2026');
  await selected.fill('');
  await selected.blur();
  await expect(selected).toHaveValue(day);
  await expect(page.locator('tbody')).toContainText('TEST0000');
});

test('OVERLORD distinguishes an empty timeline search from empty inventory', async ({page}) => {
  await open(page,'overlord','08:15:00',[booking(0),booking(1)]);
  const filter = page.getByLabel('Filter timeline');
  await filter.fill('unlisted borrower');
  await expect(page.locator('.timeline-panel')).toContainText('No matching loans or carts');
  await expect(page.getByRole('button',{name:'Open inventory'})).toHaveCount(0);
  await page.getByRole('button',{name:'Clear filter',exact:true}).click();
  await expect(filter).toHaveValue('');
  await expect(filter).toBeFocused();
  await expect(page.locator('.movement.booking')).toHaveCount(2);
});
