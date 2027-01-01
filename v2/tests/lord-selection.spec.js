import { test, expect } from '@playwright/test';
import { applyBooking } from '../server/lord-booking.mjs';
import { view } from '../server/suite-equipment.mjs';

const day = '2027-01-08';
const user = { email: 'synthetic.teacher@gsps.edu.sg', role: 'user' };
const field = (root, name) => root.getByLabel(name, { exact: true });
const button = (root, name) => root.getByRole('button', { name, exact: true });
const slot = (root, cart, period) => root.locator(`[data-slot="${cart}:${period}"]`);
const clearCart = (page, name) => page.getByRole('button', { name: new RegExp('Clear selection.*' + name) });

async function open(page, role = 'user', time, bookings = [], buffer = 30) {
  const items = [
    ['a', 'Atlas', 21], ['a2', 'Atlas', 21], ['b', 'Birch', 14], ['c', 'Cedar', 60],
  ].map(([id, cart, capacity]) => ({
    id, cart, capacity, name: 'Set ' + id, enabled: true, buffer, deviceType: 'iPad',
  }));
  const state = { user: {...user, role}, revision: 1, data: { items, bookings, events: [] } };
  const visible = () => ({ ...state, data: view(state.data, state.user, 'lord') });
  if (time) await page.clock.install({time: new Date(day + 'T' + time + '+08:00')});
  else await page.clock.setFixedTime(new Date(day + 'T07:30:00+08:00'));
  await page.route('**/api/state', route => route.fulfill({ json: visible() }));
  await page.route('**/api/save', route => {
    const { data } = route.request().postDataJSON();
    try {
      applyBooking(data, state.data, state.user, 'lord');
      state.revision++;
      return route.fulfill({ json: visible() });
    } catch (error) {
      return route.fulfill({ status: 400, json: { error: error.message } });
    }
  });
  await page.goto('/v2/lord/');
  await page.getByRole('button', { name: /^Book Devices / }).click();
  return state.data;
}

async function details(page) {
  await field(page, 'Class / TG or activity (public)').fill('Test group');
  await field(page, 'Subject (public)').fill('Science');
  await field(page, 'Notes').fill('Collect from the desk');
}

async function checkColours(cell, pending) {
  const [background, text] = await cell.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.color].map(css => css.match(/\d+/g).map(Number));
  });
  const [r, g, b] = background;
  if (pending) {
    expect(r > 200 && g > 150 && b < 160).toBe(true);
    expect(text[0]).toBeGreaterThan(Math.max(text[1], text[2]) + 60);
  } else {
    expect(b).toBeGreaterThan(Math.max(r, g));
    expect(text).toEqual([255, 255, 255]);
  }
}

test('LORD blocks anonymous reservations and buffers while keeping free carts available',async ({page})=>{
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const other={id:'private1',owner:'other@gsps.edu.sg',date:day,from:'08:00',to:'08:30',
    status:'Booked',name:'Atlas',items:[{id:'a2'}],notes:'Private fixture note'};
  const data=await open(page,'user',null,[other,
    {...other,id:'private2',name:'Birch',status:'Collected',items:[{id:'b'}]},
    {...other,id:'private3',name:'Cedar',date:'2027-01-09',items:[{id:'c'}]},
  ],0);
  expect(errors).toEqual([]);
  for (const cart of ['a','b']) {
    for (const p of [1,2,3]) await expect(slot(page,cart,p)).toBeDisabled();
    await expect(slot(page,cart,4)).toBeEnabled();
  }
  await expect(page.locator('body')).not.toContainText(other.owner);
  await expect(page.locator('body')).not.toContainText(other.notes);
  await details(page);
  await slot(page,'c',2).click();
  await slot(page,'c',2).click();
  await button(page,'Confirm booking').click();
  await expect.poll(()=>data.bookings.length).toBe(4);
  expect(data.bookings.at(-1).name).toBe('Cedar');
  expect(errors).toEqual([]);
});

test('Admin must explain an adjacent booking even on a legacy cart with zero turnaround',async ({page})=>{
  const other={id:'earlier',owner:'other@gsps.edu.sg',date:day,from:'08:00',to:'08:30',
    status:'Booked',name:'Atlas',items:[{id:'a2'}]};
  const data=await open(page,'admin',null,[other],0);
  await details(page);
  await expect(slot(page,'a',2)).toBeDisabled();
  await slot(page,'a',3).click();
  await slot(page,'a',3).click();
  const reason=field(page,'Administrator reason for shortening the turnaround buffer');
  await expect(reason).toBeVisible();
  await button(page,'Confirm booking').click();
  expect(data.bookings).toHaveLength(1);
  await reason.fill('Confirmed direct handover');
  await button(page,'Confirm booking').click();
  await expect.poll(()=>data.bookings.length).toBe(2);
  expect(data.bookings[1]).toMatchObject({bufferOverrideUsed:true,overrideReason:'Confirmed direct handover'});
  expect(data.items[0].buffer).toBe(0);
});

test('LORD distinguishes pending and completed periods, then saves two carts together', async ({page}) => {
  const data = await open(page);
  const quantity = field(page, 'Number of devices');
  await expect(quantity).toHaveValue('42');
  await expect(button(page, 'Add to batch')).toHaveCount(0);
  await details(page);
  const start = slot(page, 'a', 2), end = slot(page, 'a', 4);
  await start.press('Enter');
  await expect(start).toContainText('Start');
  await checkColours(start, true);
  await expect(button(page, 'Confirm booking')).toBeDisabled();
  await end.press('Space');
  await expect(start).toContainText('Start');
  await expect(end).toContainText('End');
  for (const i of [2, 3, 4]) await checkColours(slot(page, 'a', i), false);
  await expect(button(page, 'Confirm booking')).toBeEnabled();
  await quantity.fill('25');
  const single = slot(page, 'b', 7);
  await single.press('Enter');
  await single.press('Space');
  await expect(single).toContainText('Start');
  await expect(single).toContainText('End');
  await expect(quantity).toHaveValue('14');
  await quantity.fill('11');
  await field(page,'Notes').fill('Second cart only');
  const labels = await page.locator('.booking-accessories label').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().top));
  expect(labels).toHaveLength(2);
  expect(labels[0]).toBe(labels[1]);
  await field(page, 'Headphones').check();
  await field(page, 'Styluses').check();
  await field(page, 'Subject (public)').fill('Art');
  await expect(clearCart(page, 'Atlas')).toBeVisible();
  await expect(clearCart(page, 'Birch')).toBeVisible();
  expect(data.bookings).toHaveLength(0);
  await button(page, 'Confirm batch (2)').press('Enter');
  await expect(page.locator('.loan-record')).toHaveCount(2);
  expect(data.events).toHaveLength(1);
  expect(data.bookings).toHaveLength(2);
  expect(data.bookings[0]).toMatchObject({ name:'Atlas', requested:25, startPeriod:2, endPeriod:4, notes:'Collect from the desk' });
  expect(data.bookings[1]).toMatchObject({ name:'Birch', requested:11, startPeriod:7, endPeriod:7, notes:'Second cart only' });
  for (const row of data.bookings) expect(row).toMatchObject({
    owner:user.email, className:'Test group', subject:'Art', headphones:true, styluses:true,
  });
});

test('LORD dropdowns show only the relevant period boundary and can submit without grid clicks', async ({page}) => {
  const data = await open(page);
  const start = field(page, 'Start'), end = field(page, 'End');
  for (const [control, first, last] of [[start, '07:00', '17:30'], [end, '07:30', '18:00']]) {
    const options = control.locator('option');
    await expect(options).toHaveCount(22);
    await expect(options.first()).toHaveText('P0 · ' + first);
    await expect(options.last()).toHaveText('P21 · ' + last);
  }
  await start.selectOption('08:30');
  await end.selectOption('10:00');
  await details(page);
  await button(page, 'Confirm booking').click();
  await expect(page.locator('.loan-record')).toHaveCount(1);
  expect(data.bookings[0]).toMatchObject({
    name:'Atlas', requested:42, startPeriod:3, endPeriod:5, notes:'Collect from the desk',
  });
});

test('LORD hover and keyboard clear only the intended range', async ({page}) => {
  const data = await open(page);
  for (const cart of ['a','b']) {
    await slot(page, cart, 1).click();
    await slot(page, cart, 3).click();
  }
  await slot(page, 'a', 2).hover();
  await button(page, 'Clear selection').click();
  await expect(page.getByRole('dialog',{ name:'Clear this selection?' })).toBeVisible();
  await button(page, 'Clear selection').click();
  await expect(clearCart(page, 'Atlas')).toHaveCount(0);
  await expect(slot(page, 'a', 2)).toHaveAttribute('aria-pressed','false');
  await expect(slot(page, 'b', 2)).toHaveAttribute('aria-pressed','true');
  await expect(button(page, 'Confirm booking')).toBeVisible();
  await clearCart(page, 'Birch').press('Enter');
  await expect(page.getByRole('dialog', {name:'Clear this selection?'})).toBeVisible();
  await button(page, 'Keep').press('Enter');
  await expect(slot(page, 'b', 2)).toHaveAttribute('aria-pressed','true');
  await clearCart(page, 'Birch').press('Enter');
  await button(page, 'Clear selection').press('Enter');
  await expect(clearCart(page, 'Birch')).toHaveCount(0);
  expect(data.events).toHaveLength(0);
});

test.describe('LORD on a phone', () => {
  test.use({ hasTouch:true, viewport:{width:360,height:760} });
  test('Clear start asks before dropping a pending cell and preserves both completed carts', async ({page}) => {
    const data = await open(page);
    await details(page);
    const clear = button(page,'Clear start');
    const dialog = page.getByRole('dialog',{name:'Clear this start?'});
    const first = slot(page,'a',0);
    await first.evaluate(cell => cell.scrollIntoView({block:'center'}));
    const box = await first.boundingBox();
    await first.tap();
    expect(Math.abs((await first.boundingBox()).y - box.y)).toBeLessThan(2);
    await clear.tap();
    await button(dialog,'Keep').tap();
    await expect(clear).toBeFocused();
    await expect(first).toHaveText('Start');
    await clear.tap();
    await button(dialog,'Clear start').tap();
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('aria-pressed','false');
    await expect(button(page,'Confirm booking')).toBeDisabled();
    await expect(field(page,'Notes')).toHaveValue('Collect from the desk');
    await first.tap();
    await first.tap();
    await slot(page,'b',2).tap();
    await slot(page,'b',3).tap();
    await field(page,'Notes').fill('Birch only');
    const last = slot(page,'c',4);
    await last.tap();
    await expect(button(page,'Confirm batch (2)')).toBeDisabled();
    await last.press('Escape');
    await expect(button(dialog,'Keep')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(last).toBeFocused();
    await expect(last).toHaveText('Start');
    await last.press('Escape');
    await button(dialog,'Clear start').press('Enter');
    await expect(last).toBeFocused();
    await expect(clear).toBeHidden();
    await expect(field(page,'Notes')).toHaveValue('Birch only');
    expect(data.bookings).toHaveLength(0);
    await button(page,'Confirm batch (2)').tap();
    await expect(page.locator('.loan-record')).toHaveCount(2);
    expect(data.bookings).toMatchObject([
      {name:'Atlas', startPeriod:0, endPeriod:0, notes:'Collect from the desk'},
      {name:'Birch', startPeriod:2, endPeriod:3, notes:'Birch only'},
    ]);
  });

  test('Changing date after midnight requires a new range or returning to a staged selection', async ({page}) => {
    const data = await open(page, 'user', '23:59:30');
    await details(page);
    await slot(page,'a',1).tap();
    await slot(page,'a',3).tap();
    await field(page,'Number of devices').fill('15');
    await page.clock.fastForward(61000);
    await field(page,'Date').fill('2027-01-09');
    await field(page,'Number of devices').fill('11');
    await field(page,'Notes').fill('Second day');
    await expect(button(page,'Confirm booking')).toBeDisabled();
    await expect(page.locator('.booking-progress')).toContainText('Choose Start');
    await field(page,'Notes').evaluate(el => el.form.requestSubmit());
    expect(data.bookings).toHaveLength(0);
    await page.locator('.selection-row button[aria-pressed]').tap();
    await expect(field(page,'Date')).toHaveValue(day);
    await expect(field(page,'Number of devices')).toHaveValue('15');
    await expect(button(page,'Confirm booking')).toBeEnabled();
    await field(page,'Date').fill('2027-01-09');
    await field(page,'Number of devices').fill('11');
    await field(page,'Notes').fill('Second day');
    await slot(page,'a',1).tap();
    await slot(page,'a',3).tap();
    await button(page,'Confirm batch (2)').tap();
    await expect(page.locator('.loan-record')).toHaveCount(2);
    expect(data.bookings[0]).toMatchObject({date:day, requested:15, notes:'Collect from the desk'});
    expect(data.bookings[1]).toMatchObject({date:'2027-01-09', requested:11, notes:'Second day'});
  });

  test('Clearing the last range resets its notes and count before a different cart', async ({page}) => {
    const data = await open(page);
    await details(page);
    await slot(page,'a',1).tap();
    await slot(page,'a',3).tap();
    await field(page,'Number of devices').fill('8');
    await slot(page,'a',2).tap();
    await button(page,'Clear selection').tap();
    await expect(button(page,'Confirm booking')).toBeDisabled();
    await slot(page,'b',2).tap();
    await slot(page,'b',3).tap();
    await expect(field(page,'Notes')).toHaveValue('');
    await expect(field(page,'Number of devices')).toHaveValue('14');
    await button(page,'Confirm booking').tap();
    await expect(page.locator('.loan-record')).toHaveCount(1);
    expect(data.bookings[0]).toMatchObject({name:'Birch', requested:14, notes:''});
  });

  test('Passing the start time updates the back timed warning without replacing focused inputs', async ({page}) => {
    await open(page, 'user', '07:59:30');
    await slot(page,'a',2).tap();
    await slot(page,'a',3).tap();
    const notes = field(page,'Notes');
    await notes.fill('Keep this text');
    await expect(page.locator('.booking-card')).not.toContainText('marked as back timed');
    await page.clock.fastForward(62000);
    await expect(page.locator('.booking-card')).toContainText('marked as back timed');
    await expect(notes).toBeFocused();
    await expect(notes).toHaveValue('Keep this text');
  });

  test('Tapping a completed period clears its range without losing the other cart', async ({page}) => {
    const data = await open(page);
    await details(page);
    for (const [cart, quantity] of [['c','42'],['b','14']]) {
      const cell = slot(page,cart,3);
      await cell.tap();
      await cell.tap();
      await expect(field(page, 'Number of devices')).toHaveValue(quantity);
    }
    await expect(button(page, 'Confirm batch (2)')).toBeVisible();
    await slot(page,'b',3).tap();
    await expect(page.getByRole('dialog', {name:'Clear this selection?'})).toBeVisible();
    await button(page,'Keep').tap();
    await expect(button(page,'Confirm batch (2)')).toBeVisible();
    await slot(page,'b',3).tap();
    await button(page,'Clear selection').tap();
    await expect(clearCart(page, 'Cedar')).toBeVisible();
    await expect(clearCart(page, 'Birch')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const name of ['Headphones','Styluses']) {
      const box = field(page,name);
      const label = box.locator('..');
      const size = await label.boundingBox();
      expect(Math.min(size.width,size.height)).toBeGreaterThanOrEqual(44);
      await label.tap();
      await expect(box).toBeChecked();
    }
    await button(page,'Confirm booking').tap();
    await expect(page.locator('.loan-record')).toHaveCount(1);
    expect(data.bookings[0]).toMatchObject({ name:'Cedar', requested:42, startPeriod:3, endPeriod:3,
      headphones:true, styluses:true });
  });
});

test('LORD can submit defaults and edit the existing booking without creating a batch', async ({page}) => {
  const data = await open(page, 'admin');
  await details(page);
  await button(page,'Confirm booking').click();
  await expect(page.locator('.loan-record')).toHaveCount(1);
  expect(data.bookings[0]).toMatchObject({ name:'Atlas', requested:42, from:'08:00', to:'09:00' });
  const id = data.bookings[0].id;
  await button(page,'Edit booking').click();
  await expect(field(page,'Notes')).toHaveValue('Collect from the desk');
  await slot(page,'a',7).click();
  await expect(button(page,'Save booking changes')).toBeDisabled();
  await slot(page,'a',7).press('Escape');
  await button(page.getByRole('dialog'),'Clear start').click();
  await expect(field(page,'Start')).toHaveValue('08:00');
  await expect(field(page,'End')).toHaveValue('09:00');
  await expect(button(page,'Save booking changes')).toBeEnabled();
  await slot(page,'a',7).click();
  await slot(page,'a',6).click();
  await expect(page.getByRole('button',{name:/Confirm batch/})).toHaveCount(0);
  await expect(field(page,'Start')).toHaveValue('10:00');
  await expect(field(page,'End')).toHaveValue('11:00');
  await button(page,'Save booking changes').click();
  await expect(page.locator('.sheet-grid')).toContainText('10:00');
  expect(data.bookings).toHaveLength(1);
  expect(data.bookings[0]).toMatchObject({ id, startPeriod:6, endPeriod:7, notes:'Collect from the desk' });
});

test('A new day starts with fresh notes and quantity while the first selection stays intact', async ({page}) => {
  const data = await open(page);
  await details(page);
  const cell = slot(page,'a',4);
  await cell.click();
  await cell.click();
  const quantity = field(page,'Number of devices');
  const notes = field(page,'Notes');
  await quantity.fill('12');
  await field(page,'Date').fill('2027-01-09');
  await expect(notes).toHaveValue('');
  await expect(quantity).toHaveValue('42');
  await expect(cell).toHaveAttribute('aria-pressed','false');
  await cell.click();
  await cell.click();
  await notes.fill('Second day');
  await button(page,'Confirm batch (2)').click();
  await expect(page.locator('.loan-record')).toHaveCount(2);
  expect(data.bookings[0]).toMatchObject({date:day, notes:'Collect from the desk', requested:12});
  expect(data.bookings[1]).toMatchObject({date:'2027-01-09', notes:'Second day', requested:42});
});

test('Changing an edit date drops an unfinished Start and saves the completed range', async ({page}) => {
  const data = await open(page, 'admin');
  await details(page);
  await button(page,'Confirm booking').click();
  await expect(page.locator('.loan-record')).toHaveCount(1);
  const id = data.bookings[0].id;
  await button(page,'Edit booking').click();
  await slot(page,'a',7).click();
  await expect(button(page,'Save booking changes')).toBeDisabled();
  await field(page,'Date').fill('2027-01-09');
  await expect(button(page,'Clear start')).toBeHidden();
  await expect(field(page,'Start')).toHaveValue('08:00');
  await expect(field(page,'End')).toHaveValue('09:00');
  await button(page,'Save booking changes').click();
  await expect(page.locator('.sheet-grid')).toContainText('P2 to P3 (08:00 to 09:00)');
  expect(data.bookings).toHaveLength(1);
  expect(data.bookings[0]).toMatchObject({
    id, date:'2027-01-09', startPeriod:2, endPeriod:3, requested:42, notes:'Collect from the desk',
  });
});

test('Switching equipment keeps a pending Start until End and rejects a busy start', async ({page}) => {
  const data = await open(page);
  await details(page);
  const equipment = field(page,'Equipment');
  await slot(page,'a',7).click();
  await equipment.selectOption('b');
  await expect(button(page,'Confirm booking')).toBeDisabled();
  await expect(slot(page,'b',7)).toHaveText('Start');
  await slot(page,'b',8).click();
  await slot(page,'a',7).click();
  await equipment.selectOption('b');
  await expect(equipment).toHaveValue('a');
  await expect(slot(page,'a',7)).toHaveText('Start');
  await expect(button(page,'Confirm booking')).toBeDisabled();
  await slot(page,'a',9).click();
  await button(page,'Confirm batch (2)').click();
  await expect(page.locator('.loan-record')).toHaveCount(2);
  expect(data.bookings).toMatchObject([
    {name:'Birch', startPeriod:7, endPeriod:8},
    {name:'Atlas', startPeriod:7, endPeriod:9},
  ]);
});

test('A batch identifies a bad device count on another date and lets staff correct that cart', async ({page}) => {
  const data = await open(page);
  await details(page);
  const first = slot(page, 'b', 4);
  await first.click();
  await first.click();
  const quantity = field(page, 'Number of devices');
  const rows = page.locator('.selection-row button[aria-pressed]');
  await quantity.fill('15');
  await field(page, 'Date').fill('2027-01-09');
  const second = slot(page, 'a', 5);
  await second.click();
  await second.click();
  const confirm = button(page, 'Confirm batch (2)');
  await expect(confirm).toBeDisabled();
  await expect(rows.first()).toContainText('15 devices');
  await expect(rows.last()).toContainText('42 devices');
  await expect(page.getByText(/Birch.*2027-01-08.*whole number from 1 to 14/)).toBeVisible();
  await rows.first().click();
  await expect(quantity).toBeFocused();
  for (const value of ['', '0', '1.5', '15']) {
    await quantity.fill(value);
    await expect(confirm).toBeDisabled();
    await expect(quantity).toBeFocused();
  }
  expect(data.bookings).toHaveLength(0);
  await quantity.fill('1');
  await expect(rows.first()).toContainText('1 device');
  await expect(quantity).toBeFocused();
  await confirm.click();
  await expect(page.locator('.loan-record')).toHaveCount(2);
  expect(data.bookings).toMatchObject([
    { name:'Birch', date:day, requested:1 }, { name:'Atlas', date:'2027-01-09', requested:42 },
  ]);
});
