import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date = '2027-01-04';
async function open(page, role, suffix) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://roster.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css"><nav id="nav"></nav><main></main><output></output>',
    });
    if (!/^\/[\w.-]+\.(?:js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public' + url.pathname, import.meta.url))});
  });
  await page.goto('https://roster.test/?date=' + date + suffix);
  await page.evaluate(async ({date,role}) => {
    const { mount } = await import('/suite-roster.js');
    const { emptyDay } = await import('/suite-roster-policy.js');
    const day = emptyDay(date);
    day.staff = [{id:'a', name:'Example A', group:'EO',available:'1-12',quota:'4'}];
    const incoming = {id:'one',from:'Example B',to:'Example A',label:'3A P4',incoming:true,status:'pending'};
    window.writes = [];
    const ctx = {
      data:role === 'admin' ? {days:{[date]:day}} : {},
      user:{email:'example@gsps.edu.sg',role},
      exchange:{[date]:{requests:[incoming]}},
      status(text) { document.querySelector('output').textContent = text; },
      async readTimetable(target) {
        return target!==date ? {day:null} : {day:{date,staff:[{id:'teacher',name:'Example A'}],
          lessons:[{subject:'Art',className:'3A',venue:'Studio',teachers:['teacher'],periods:'2-3'}]}};
      },
      async save(data) { window.writes.push(data); ctx.data = data; },
    };
    mount(document.querySelector('main'),ctx);
  },{date,role});
  return errors;
}

test('teacher opens a direct peer request on a phone and can search permitted tasks', async ({page}) => {
  await page.setViewportSize({width:360,height:780});
  const errors = await open(page,'user','&peerRequest=one#myReliefDuties');
  await expect(page.locator('tbody')).toContainText('3A P4');
  await expect(page.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await expect(page.getByRole('button',{name:'Report Absence',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Custom Notifications'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Assign Relief'})).toHaveCount(0);
  const search = page.getByRole('searchbox',{name:'Find a Roster task'});
  await search.fill('my duties');
  await expect(page.locator('.function-tile:visible')).toHaveCount(1);
  await search.press('Enter');
  await expect(page.locator('h2')).toHaveText('My Relief Duties');
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('admin stages old balances and confirms changes for the selected date only', async ({page}) => {
  const errors = await open(page,'admin','#openingBalances');
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('Paste balances');
  await page.getByLabel('Pasted balances').fill('Example A\t9\t5\t2027-01-03');
  await click('Apply to draft');
  await expect(page.getByLabel('Example A · Annual R quota')).toHaveValue('9');
  await expect(page.getByLabel('Example A · Annual R given')).toHaveValue('5');
  await expect(page.getByLabel('Example A · Weekly R left')).toHaveValue('4');
  await click('Save opening balances');
  await expect(page.getByRole('dialog')).toContainText('Review balances · ' + date);
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  await click('Save changes');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const results = await page.evaluate(() => window.writes);
  expect(results).toHaveLength(1);
  expect(Object.keys(results[0].days)).toEqual([date]);
  expect(results[0].days[date].staff[0]).toMatchObject({id:'a',quota:'4',entitlement:'9',given:'5'});
  expect(errors).toEqual([]);
});

test('Staff can search the released timetable and no draft controls or prior results survive a date change', async ({page})=>{
  const errors=await open(page,'user','#timetable');
  const search=page.locator('#nameSearch');
  await search.fill('ample');
  await search.press('Enter');
  await expect(page.locator('.roster-timetable')).toContainText('Studio');
  await expect(page.getByRole('button',{name:'Edit lessons'})).toHaveCount(0);
  await page.locator('input[type=date]').first().fill('2027-01-05');
  await expect(page.getByText('No published timetable for this date.')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Studio');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});
