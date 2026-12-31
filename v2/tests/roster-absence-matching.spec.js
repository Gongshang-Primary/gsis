import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date = '2099-01-05';
async function open(page, tab, { role = 'admin', applied = false } = {}) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://roster.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css"><nav id="nav"></nav><main></main>',
    });
    if (!/^\/[\w.-]+\.(?:js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL('../public' + url.pathname, import.meta.url)) });
  });
  await page.goto('https://roster.test/?date=' + date + '#' + tab);
  await page.evaluate(async ({ date, tab, role, applied }) => {
    const { mount } = await import('/suite-roster.js');
    const { emptyDay } = await import('/suite-roster-policy.js');
    const day = emptyDay(date);
    if (applied) day.staplerDate = day.date;
    const user = { role, email: 'office@gsps.edu.sg' };
    const ctx = {
      user, periodStarts: { 1:'07:30', 2:'08:00', 3:'08:30' },
      data: {}, status() {}, async save(data) { window.saved = data; },
    };
    if (tab !== 'reportAbsence') {
      ctx.data = { days: { [date]: day }, absenceCalendar: [] };
      ctx.absenceContacts = [];
      for (const id of ['teacher', 'free', 'suspended', 'special', 'office']) {
        const email = id + '@gsps.edu.sg';
        const name = 'Test ' + id;
        ctx.data.absenceCalendar.push({ id, date, email, periods:[1,3], by:email, at:'2099-01-04T12:00:00Z' });
        if (id === 'office') continue;
        ctx.absenceContacts.push({ id:id === 'special' ? 'original' : id, name, email });
        day.staff.push({ id, name, baseline:id !== 'special', group:'EO', available:'1-3', quota:'4' });
        day.lessons.push({ id:'l' + id, subject:'Art', className:'3A', teachers:[id],
          periods:id === 'free' ? '2' : '3', suspended:id === 'suspended' });
        if (tab === 'assignRelief') {
          day.absences.push({ id:'a' + id, staff:id, periods:'1' }, { id:'b' + id, staff:id, periods:'3' });
        }
      }
      // Old decisions remain available for release, never for fresh assignment.
      if (!applied && tab === 'assignRelief') day.manualNoCover = ['lspecial_3:special'];
      if (tab === 'Home') day.lessons = day.lessons.filter(lesson => !lesson.suspended);
    }
    mount(document.querySelector('main'), ctx);
  }, { date, tab, role, applied });
}

test('school account without Contacts or a timetable reports its own separate periods', async ({ page }) => {
  await page.setViewportSize({ width:360, height:800 });
  await open(page, 'reportAbsence', { role:'user' });
  await expect(page.getByLabel('School alias or @gsps.edu.sg email')).toHaveAttribute('readonly', '');
  for (const p of [1, 3]) await page.locator('[data-period="' + p + '"]').click();
  await page.getByRole('button', { name:'Save absence' }).click();
  expect(await page.evaluate(() => window.saved)).toEqual({ absenceEntry:{ alias:'office', date, periods:[1,3] } });
});

test('an applied plan is labelled as suspended even if all replacement lessons are active', async ({ page }) => {
  await open(page, 'Home', { applied:true });
  await expect(page.locator('.home-timetable')).toContainText('Suspended timetable');
});

test('Power Users can view reports but cannot confirm cover outside their duty dates', async ({ page }) => {
  await open(page, 'absencesByDate', { role:'power' });
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await expect(page.locator('tbody button').filter({ hasText:'Review timetable relief' })).toHaveCount(0);
});

for (const applied of [false, true]) {
  const plan = applied ? 'applied STAPLER' : 'baseline';
  test(plan + ' keeps every report but offers relief only for a matching lesson', async ({ page }) => {
    await open(page, 'absencesByDate', { applied });
    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(5);
    for (const id of ['teacher', 'free', 'suspended', 'special', 'office']) {
      const row = rows.filter({ hasText:id + '@gsps.edu.sg' });
      const canReview = id === 'teacher' || (applied && id === 'special');
      await expect(row.locator('button').filter({ hasText:'Review timetable relief' })).toHaveCount(canReview ? 1 : 0);
    }
    const id = applied ? 'special' : 'teacher';
    const row = rows.filter({ hasText:id + '@gsps.edu.sg' });
    await row.locator('summary').click();
    await row.getByRole('button', { name:'Review timetable relief' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Test ' + id);
    await expect(dialog).toContainText('P3 · 3A · Art');
    await dialog.getByRole('button', { name:'Confirm relief periods' }).click();
    expect(await page.evaluate(() => window.saved)).toEqual({
      confirmRelief:{ id, date, staffId:id, periods:[1,3], confirmed:true },
    });
  });

  test(plan + ' relief cards combine periods and exclude teachers without an active matching lesson', async ({ page }) => {
    await open(page, 'assignRelief', { applied });
    const cards = page.locator('[data-select-absence]');
    await expect(cards).toHaveCount(applied ? 2 : 1);
    await expect(page.locator('[data-select-absence="teacher"]')).toContainText('P1, P3');
    await expect(page.locator('[data-select-absence="special"]')).toHaveCount(applied ? 1 : 0);
    await page.getByRole('button', { name:'All teachers', exact:true }).click();
    await expect(page.locator('tbody')).toContainText('Test teacher');
    await expect(page.locator('tbody')).not.toContainText(/Test (free|suspended)/);
    if (!applied) {
      await expect(page.locator('tbody')).not.toContainText('Test special');
      await page.getByRole('button', { name:'Class view', exact:true }).click();
      await expect(page.locator('tbody')).toContainText('Test teacher');
      await expect(page.locator('tbody')).not.toContainText('Test special');
    }
  });
}
