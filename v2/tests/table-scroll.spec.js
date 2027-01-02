import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Run the actual modules, styles and page shells against synthetic rows only.
async function open(page, shell, width = 920) {
  await page.setViewportSize({ width, height: 610 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://sheet.test') return route.abort();
    const name = url.pathname.split('/').pop() || shell + '.html';
    if (['app.js', 'contacts.js', 'suite.js'].includes(name))
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (!/^[\w.-]+\.(css|js|html)$/.test(name)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL('../public/' + name, import.meta.url)) });
  });
  await page.goto('https://sheet.test/' + (shell === 'index' ? 'deploy' : shell) + '/');
}

const rail = box => box.getByRole('scrollbar', { name: 'Scroll table horizontally' });
const left = box => box.evaluate(e => e.scrollLeft);
const limit = box => box.evaluate(e => e.scrollWidth - e.clientWidth);

async function checkHeader(box, expectedTop) {
  const bar = rail(box);
  await expect(bar).toBeInViewport({ ratio: 0.98 });
  await expect.poll(() => box.evaluate((box, top) => {
    const bar = box.querySelector('[role=scrollbar]').getBoundingClientRect();
    const head = box.querySelector('thead th').getBoundingClientRect();
    const x = bar.left + bar.width / 2;
    const hit = document.elementFromPoint(x, bar.top + bar.height / 2);
    return Math.abs(bar.top - top) <= 2 && Math.abs(head.top - bar.bottom) <= 2 &&
      Math.abs(bar.left - box.getBoundingClientRect().left) <= 2 &&
      Math.abs(bar.width - box.clientWidth) <= 2 && !!hit?.closest('[role=scrollbar]');
  }, expectedTop)).toBe(true);
}

test('Teacher TTb Load scrolls horizontally in the middle of the report with names and headings fixed', async ({ page }) => {
  await open(page, 'index');
  await page.evaluate(async () => {
    const { teacherLoad } = await import('./teacher-load.js');
    const plan = {
      id: 'scroll', revision: 1, classes: [], groups: [], appointments: [], safety: [],
      subjects: Array.from({ length: 20 }, (_, i) => ({ id: 's' + i, short: 'Subject ' + i })),
      teachers: Array.from({ length: 90 }, (_, i) => ({ id: 't' + i, ttbName: 'Teacher ' + i, status: 'Deploy' })),
    };
    const root = document.getElementById('page');
    root.replaceChildren();
    const report = teacherLoad(root, { plan, user: { email: 'reader@example.test' } });
    window.redraw = () => { plan.revision++; report.update(); };
  });
  const box = page.locator('.teacher-load .sheet-scroll');
  const bar = rail(box);
  await expect(box.locator('tbody tr')).toHaveCount(90);
  await box.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top + 950));
  await checkHeader(box, 0);
  await expect(bar).toHaveAttribute('aria-orientation', 'horizontal');
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(900);
  const first = box.locator('tbody tr').nth(32).locator('td').first();
  const nameX = (await first.boundingBox()).x;
  const end = await limit(box);
  expect(end).toBeGreaterThan(500);
  await bar.press('End');
  await expect.poll(() => left(box)).toBe(end);
  await checkHeader(box, 0);
  expect((await first.boundingBox()).x).toBeCloseTo(nameX);
  expect((await box.locator('thead th').first().boundingBox()).x).toBeCloseTo(nameX);
  await expect(box.locator('thead th').last()).toBeInViewport();
  await bar.press('Home');
  await expect.poll(() => left(box)).toBe(0);
  await bar.press('ArrowRight');
  await expect.poll(() => left(box)).toBeGreaterThan(0);
  await box.evaluate(e => { e.scrollLeft = 275; });
  await expect.poll(() => left(bar)).toBe(275);
  await expect(bar).toHaveAttribute('aria-valuenow', '275');
  expect(await page.evaluate(() => scrollY)).toBe(y);
  const thumb = await bar.locator('.sheet-scroll-thumb').boundingBox();
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumb.x + thumb.width / 2 + 80, thumb.y + thumb.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => left(box)).toBeGreaterThan(275);
  const saved = await left(box);
  await page.evaluate(() => window.redraw());
  await expect(bar).toHaveCount(1);
  await expect.poll(() => left(bar)).toBe(saved);
  await checkHeader(box, 0);
  await bar.press('Home');
  await box.locator('th[data-field=status] button').click();
  await page.getByRole('button', { name: 'Hide column' }).click();
  await expect.poll(() => limit(box)).toBeLessThan(end);
  await expect.poll(() => limit(bar)).toBe(await limit(box));
  await page.emulateMedia({ media: 'print' });
  await expect(bar).toBeHidden();
});

test('Contacts on a phone keeps the horizontal control below search and above column filters', async ({ page }) => {
  await open(page, 'contacts', 390);
  await page.evaluate(async () => {
    const { renderDirectory } = await import('./contacts-directory.js');
    renderDirectory(document.getElementById('page'), {
      user: { email: 'reader@example.test', role: 'user' },
      people: Array.from({ length: 72 }, (_, i) => ({ id: 't' + i, name: 'Contact ' + i, active: 'Y' })),
    }, { status() {} });
  });
  for (const name of ['Tools', 'Columns', 'All', 'Apply', 'Tools'])
    await page.getByRole('button', { name, exact: true }).click();
  const box = page.locator('.directory .sheet-scroll');
  await box.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top + 700));
  await checkHeader(box, 50);
  await rail(box).press('End');
  await expect.poll(() => left(box)).toBe(await limit(box));
  await page.setViewportSize({ width: 860, height: 590 });
  await checkHeader(box, 0);
  await expect.poll(() => left(rail(box))).toBe(await left(box));
});

test('Venues keeps the bar and room headings inside the vertically scrolling availability panel', async ({ page }) => {
  await open(page, 'suite', 760);
  await page.evaluate(async () => {
    const { mount } = await import('./suite-venues.js');
    const rooms = Array.from({ length: 38 }, (_, i) => ({
      id: 'r' + i, unit: 'Z' + i, name: 'Classroom ' + i, capacity: 10, buffer: 0, enabled: true, link: '',
    }));
    mount(document.getElementById('content'), {
      user: { email: 'reader@example.test', role: 'user' }, data: { rooms, bookings: [] },
      deployedIds: rooms.map(room=>room.id),
    });
  });
  const box = page.locator('.venue-board .grid-scroll');
  await expect(box.locator('tbody tr')).toHaveCount(38);
  await box.evaluate(e => { e.scrollIntoView({ block: 'center' }); e.scrollTop = 600; });
  const y = await box.evaluate(e => e.scrollTop);
  expect(y).toBeGreaterThan(500);
  const top = (await box.boundingBox()).y + 1;
  await checkHeader(box, top);
  await rail(box).press('End');
  await expect.poll(() => left(box)).toBe(await limit(box));
  await expect(box.locator('thead th').last()).toBeInViewport({ ratio: 0.95 });
  expect(await box.evaluate(e => e.scrollTop)).toBe(y);
  await checkHeader(box, top);
  await expect(box.locator('thead th.venue-col')).toBeInViewport();
});

test('A fitting table gains one horizontal bar only while it overflows', async ({ page }) => {
  await open(page, 'index', 980);
  await page.evaluate(async () => {
    const { sheet } = await import('./table.js');
    sheet(document.getElementById('page'), { key: 'fit', rows: [{ id: 1 }], columns:
      ['Name', 'Class allocation', 'Current teaching group', 'Teacher timetable status'].map(label =>
        ({ key: label, label, value: () => 'Example' })) });
  });
  const box = page.locator('.sheet-scroll');
  expect(await limit(box)).toBe(0);
  await expect(rail(box)).toHaveCount(0);
  await page.setViewportSize({ width: 370, height: 610 });
  await expect(rail(box)).toBeVisible();
  await rail(box).press('End');
  await expect.poll(() => left(box)).toBe(await limit(box));
  await page.setViewportSize({ width: 980, height: 610 });
  await expect(rail(box)).toHaveCount(0);
  expect(await left(box)).toBe(0);
});

test('Roster timetable shows one control and retains the Day column after changing the last period', async ({ page }) => {
  await open(page, 'roster', 390);
  await page.evaluate(async () => {
    const { timetable } = await import('./roster-timetable.js');
    const tools = document.getElementById('content').appendChild(document.createElement('div'));
    timetable({ ui: { tools }, readOnly: true, ctx: {}, day: {
      date: '2027-01-08', staff: [{ id: 'one', name: 'Example' }],
      lessons: [{ teachers: ['one'], subject: 'Math', periods: '1,16', className: 'P1' }],
    } });
  });
  await page.getByLabel('Teacher', { exact: true }).fill('Example');
  const box = page.locator('.roster-timetable .table-scroll');
  await expect(rail(box)).toBeVisible();
  const day = box.locator('thead th[scope=col]').first();
  const x = (await day.boundingBox()).x;
  await rail(box).press('End');
  await expect.poll(() => left(box)).toBe(await limit(box));
  expect(Math.abs((await day.boundingBox()).x - x)).toBeLessThanOrEqual(1);
  await expect(box.getByText('P16', { exact: true })).toBeInViewport();
  await page.getByLabel('Last period to show').selectOption('8');
  await expect(rail(box)).toHaveCount(1);
  await rail(box).press('End');
  await expect(box.getByText('P8', { exact: true })).toBeInViewport();
  await expect(box.getByText('P16', { exact: true })).toHaveCount(0);
});

test('Calendar split shifts scroll independently in a small dialog', async ({ page }) => {
  await open(page, 'suite', 390);
  await page.addStyleTag({ url: './suite-calendar.css' });
  await page.evaluate(async () => {
    const { editShifts } = await import('./calendar-days.js');
    editShifts({ lanes: ['After School'], shifts: [{ lane: 'After School', first: 'A', second: 'B' }] });
  });
  const dialog = page.getByRole('dialog', { name: 'Split shifts' });
  const box = dialog.locator('.cal-shift-scroll');
  await expect(rail(box)).toBeVisible();
  const day = dialog.getByText('Mon', { exact: true });
  const x = (await day.boundingBox()).x;
  await rail(box).press('End');
  await expect.poll(() => left(box)).toBe(await limit(box));
  await expect(dialog.getByLabel('Mon shift B end')).toBeInViewport();
  expect(Math.abs((await day.boundingBox()).x - x)).toBeLessThanOrEqual(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('Classes and TGs uses one scrollbar above all six level toolbars and headings', async ({ page }) => {
  await open(page, 'index', 390);
  await page.evaluate(async () => {
    const { classInfo } = await import('./class-info.js');
    const root = document.getElementById('page');
    root.replaceChildren();
    const plan = {
      revision: 1, id: 'levels', subjects: [], ip: { rows: [] },
      classes: Array.from({ length: 40 }, (_, i) => ({
        id: String(i), short: 'X' + i, name: 'Test ' + i, levels: Array(6).fill(''),
      })),
    };
    const view = classInfo(root, { plan, user: { email: 'reader@example.test' } });
    window.redraw = () => { plan.revision++; view.update(); };
  });
  const board = page.locator('.level-sheets');
  await expect(board.locator('table')).toHaveCount(6);
  await expect(rail(board)).toHaveCount(1);
  await board.evaluate(e => { e.scrollIntoView({ block: 'center' }); e.scrollTop = 490; });
  const y = await board.evaluate(e => e.scrollTop);
  expect(y).toBeGreaterThan(450);
  await rail(board).press('End');
  await expect.poll(() => left(board)).toBe(await limit(board));
  expect(await board.evaluate(e => e.scrollTop)).toBe(y);
  const last = board.getByRole('region', { name: 'P6' });
  await expect(last.getByRole('heading', { name: 'P6' })).toBeInViewport();
  await expect(last.locator('thead')).toBeInViewport();
  await expect.poll(() => last.evaluate(panel => {
    const bar = panel.closest('.level-sheets').querySelector('[role=scrollbar]').getBoundingClientRect();
    const tools = panel.querySelector('.toolbar').getBoundingClientRect();
    const head = panel.querySelector('thead').getBoundingClientRect();
    return Math.abs(bar.bottom - tools.top) <= 1 && Math.abs(tools.bottom - head.top) <= 1;
  })).toBe(true);
  await page.evaluate(() => window.redraw());
  await expect(rail(board)).toHaveCount(1);
  await expect(last.getByRole('heading', { name: 'P6' })).toBeInViewport();
  expect(await board.evaluate(e => e.scrollTop)).toBe(y);
});
