import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date = '2099-01-05';
async function open(page, tab, { role = 'admin', applied = false, conflict = false } = {}) {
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
  await page.evaluate(async ({ date, tab, role, applied, conflict }) => {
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
      if (conflict) {
        day.absences = [{ id:'original', staff:'teacher', periods:'3' }];
        day.assignments = [{demandId:'lteacher_3:teacher', staffId:'free', origin:'peer'}];
        ctx.data.published = {[date]:[{id:'lteacher_3:teacher', cover:'Test free', coverStaffId:'free', period:3}]};
      }
      // Old decisions remain available for release, never for fresh assignment.
      if (!conflict && !applied && tab === 'assignRelief') day.manualNoCover = ['lspecial_3:special'];
      if (tab === 'Home') day.lessons = day.lessons.filter(lesson => !lesson.suspended);
      if (tab === 'offline') {
        ctx.offline = true;
        ctx.offlineDate = date;
        ctx.save = async data => { ctx.data = window.saved = data; };
        day.lessons.find(l => l.id === 'lspecial').periods = '1,3';
        day.absences = [{ id:'old', staff:'special', periods:'1,3' }, { id:'current', staff:'teacher', periods:'3' }];
        day.assignments = [
          { demandId:'lspecial_1:special', staffId:'free', origin:'manual' },
          { demandId:'lteacher_3:teacher', staffId:'free', origin:'manual' },
        ];
        day.manualNoCover = ['lspecial_3:special'];
        day.noCoverReasons = { 'lspecial_3:special':'Earlier decision' };
      }
    }
    mount(document.querySelector('main'), ctx);
  }, { date, tab, role, applied, conflict });
}

test('school account without Contacts or a timetable reports its own separate periods', async ({ page }) => {
  await page.setViewportSize({ width:360, height:800 });
  await open(page, 'reportAbsence', { role:'user' });
  await expect(page.getByLabel('School alias or @gsps.edu.sg email')).toHaveAttribute('readonly', '');
  for (const p of [1, 3]) await page.locator('[data-period="' + p + '"]').click();
  await page.getByRole('button', { name:"I'm not available during the above selected periods" }).click();
  await page.getByRole('button', { name:'Submit absence' }).click();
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

test('offline release confirms each stale decision separately before deleting its absence', async ({ page }) => {
  await open(page, 'offline');
  const release = page.getByRole('button', { name:'Release earlier decision', exact:true });
  const dialog = page.getByRole('dialog');
  const click = (root, name) => root.getByRole('button', { name, exact:true }).click();
  await expect(page.locator('tbody')).not.toContainText('Test special');
  await release.click();
  const decision = dialog.getByLabel('Saved decision');
  await expect(decision.locator('option')).toHaveCount(3);
  await expect(decision).not.toContainText('Test teacher');
  await click(dialog, 'Cancel');
  expect(await page.evaluate(() => window.saved)).toBeUndefined();
  const current = { demandId:'lteacher_3:teacher', staffId:'free', origin:'manual' };
  for (const id of ['lspecial_1:special', 'lspecial_3:special']) {
    await release.click();
    await decision.selectOption(id);
    await click(dialog, 'Confirm release');
    await expect(dialog).toHaveCount(0);
    const day = await page.evaluate(date => window.saved.days[date], date);
    expect(day.assignments).toEqual([current]);
    expect(day.absences).toHaveLength(2);
    expect(day.manualNoCover).toEqual(id.includes('_1:') ? ['lspecial_3:special'] : []);
    expect(day.noCoverReasons).toEqual(id.includes('_1:') ? { 'lspecial_3:special':'Earlier decision' } : {});
  }
  await expect(release).toHaveCount(0);
  await click(page, 'Absences');
  await click(page.locator('tbody tr').filter({ hasText:'Test special' }), 'Delete');
  await click(dialog, 'Delete');
  await expect(dialog).toHaveCount(0);
  const day = await page.evaluate(date => window.saved.days[date], date);
  expect(day.absences.map(r => r.staff)).toEqual(['teacher']);
  expect(day.assignments).toEqual([current]);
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

test('a late report flags a peer conflict and releases only the chosen draft period', async ({page}) => {
  await open(page,'assignRelief',{conflict:true});
  await expect(page.getByRole('alert')).toContainText('Review draft cover for Test free P3');
  await expect(page.getByRole('alert')).toContainText('Published cover still lists Test free P3');
  await expect(page.locator('[data-select-absence]')).toHaveCount(1);
  const release = page.getByRole('button',{name:/Release peer cover · Test free/});
  await release.click();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await page.evaluate(() => window.saved)).toBeUndefined();
  await release.click();
  await page.getByRole('button',{name:'Confirm release',exact:true}).click();
  const saved = await page.evaluate(() => window.saved);
  expect(saved.days[date].assignments).toEqual([]);
  expect(saved.days[date].absences).toHaveLength(1);
  expect(saved.days[date]).not.toHaveProperty('reportedAway');
  expect(saved).not.toHaveProperty('absenceCalendar');
  expect(saved.published[date][0].cover).toBe('Test free');
});
