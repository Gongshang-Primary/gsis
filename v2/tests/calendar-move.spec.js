import { calendarView } from './calendar-navigation.mjs';
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dropLocation, relocatedEvent } from '../public/calendar-move.js';
import { adjacentWeek, calendarDays, updateEventDays } from '../public/suite-calendar-grid.js';

const source = {
  id: 'original',
  start: '2027-01-04',
  end: '2027-01-05',
  title: 'Workshop',
  lane: 'Activities',
  shift: 'PM_I',
  from: '13:00',
  to: '14:00',
  venue: 'Hall',
  notes: 'Bring pens',
  audience: 'Staff',
  parentText: '',
};
const current = {
  terms: [],
  lanes: ['Day', 'Activities'],
  shifts: [
    {
      lane: 'Activities',
      first: 'Early',
      second: 'Late',
      schedule: {
        1: { from: '13:00', to: '14:00' },
        2: { secondFrom: '15:00', secondTo: '17:00' },
      },
    },
  ],
  events: [source],
};

test('Events preserves the grabbed day, duration, and manual times across categories and shifts', () => {
  const origin = { date: source.end, shift: 'PM_I' };
  const destination = { date: '2027-01-06', lane: 'Activities', shift: 'PM_II' };
  const move = dropLocation(source, origin, destination, false);
  const shifted = relocatedEvent(current, source, move);
  expect(shifted).toEqual({
    ...source,
    start: '2027-01-05',
    end: '2027-01-06',
    shift: 'PM_II',
    from: '15:00',
    to: '17:00',
  });
  const custom = { ...source, from: '13:15' };
  expect(relocatedEvent(current, custom, move)).toMatchObject({ from: '13:15', to: '14:00' });
  const day = dropLocation(source, origin, { date: source.end, lane: 'Day', shift: '' }, false);
  expect(relocatedEvent(current, source, day)).toEqual({ ...source, lane: 'Day', shift: '' });
  const both = { ...source, shift: 'BOTH' };
  const same = dropLocation(both, origin, { ...destination, date: origin.date, shift: 'PM_I' }, false);
  expect(relocatedEvent(current, both, same)).toBeNull();
});

test('Weekly moves a single occurrence and copies it as a separate event without changing its category', () => {
  const recurring = { ...source, seriesId: 'series', occurrenceDate: source.start, recurrence: { count: 3 } };
  const origin = { date: source.start };
  const destination = { date: '2027-01-11' };
  const move = relocatedEvent(current, recurring, dropLocation(recurring, origin, destination, false));
  expect(move).toEqual({ ...recurring, start: '2027-01-11', end: '2027-01-12' });
  const copy = relocatedEvent(current, recurring, dropLocation(recurring, origin, destination, true));
  expect(copy.id).not.toBe(recurring.id);
  expect(copy).toEqual({ ...source, start: move.start, end: move.end, id: copy.id });
  expect(recurring.seriesId).toBe('series');
});

test('Invalid destinations and unpublishable copies leave the source unchanged', () => {
  const move = { action: 'Move', date: '2027-01-05', lane: 'Day' };
  const saved = structuredClone(current);
  for (const date of ['', '2027-02-29', '2026-12-31', '2027-12-31'])
    expect(() => relocatedEvent(current, source, { ...move, date })).toThrow();
  expect(() => relocatedEvent(current, source, { ...move, lane: 'Removed' })).toThrow();
  const copy = { ...move, action: 'Copy' };
  expect(() => relocatedEvent(current, { ...source, tag: 'retired' }, copy)).toThrow();
  expect(() => relocatedEvent({ ...current, events: Array(5000) }, source, copy)).toThrow();
  expect(current).toEqual(saved);
});

test('Only changed days are updated and overlapping moves leave one record in every affected cell', () => {
  const days = calendarDays('2027', current);
  const untouched = days.get('2027-01-10').events;
  const moved = { ...source, start: '2027-01-05', end: '2027-01-06' };
  expect([...updateEventDays(days, source, moved)]).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']);
  expect(days.get('2027-01-04').events).toEqual([]);
  expect(days.get('2027-01-05').events).toEqual([moved]);
  expect(days.get('2027-01-06').events).toEqual([moved]);
  const copy = { ...source, id: 'copy' };
  expect([...updateEventDays(days, moved, copy)]).toEqual(['2027-01-04', '2027-01-05']);
  expect(days.get('2027-01-05').events).toEqual([copy, moved]);
  expect(days.get('2027-01-10').events).toBe(untouched);
});

test('Week arrows visit both parts of a split week and move directly to a Monday New Year', () => {
  for (const [before, after] of [
    ['2026-12-21','2026-12-28'],
    ['2026-12-28','2027-01-01'],
    ['2027-01-01','2027-01-04'],
    ['2027-01-04','2027-01-11'],
    ['2023-12-25','2024-01-01'],
    ['2024-01-01','2024-01-08'],
  ]) {
    expect(adjacentWeek(before,1)).toBe(after);
    expect(adjacentWeek(after,-1)).toBe(before);
  }
  expect(adjacentWeek('2026-12-31',1)).toBe('2027-01-01');
  expect(adjacentWeek('2027-01-03',-1)).toBe('2026-12-28');
});

async function openCalendar(page) {
  await page.route('https://calendar.test/v2/calendar/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice('/v2/calendar/'.length);
    if (!name) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="stylesheet" href="base.css"><link rel="stylesheet" href="table.css"><main id="content"></main>'  });
    return route.fulfill({ path: fileURLToPath(new URL('../public/' + name, import.meta.url)) });
  });
  await page.goto('https://calendar.test/v2/calendar/');
  await page.evaluate(async (entry) => {
    const { mount } = await import('./suite-calendar.js');
    const { calendarDraft } = await import('./calendar-draft.js');
    const ctx = {
      user: { email: 'teacher@example.test', role: 'power' },
      data: { years: { 2027: entry } },
      revision: 1,
      saves: 0,
      save() { this.saves++; },
      status() {},
    };
    ctx.calendarDraft = calendarDraft(ctx, () => sessionStorage);
    window.calendar = ctx;
    mount(document.querySelector('main'), ctx);
  }, current);
  await expect(page.locator('main')).toHaveAttribute('data-view', 'weeks');
}

test('Calendar keeps local edits when visiting both sides of a split week at Singapore midnight', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T16:00:01Z'));
  await page.setViewportSize({ width: 390, height: 830 });
  await openCalendar(page);
  const date = page.getByLabel('Week containing');
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await expect(date).toHaveValue('2027-01-01');
  await page.evaluate(() => {
    const ctx = window.calendar;
    ctx.calendarDraft.stage('2027', { ...ctx.data.years[2027], lanes: ['Day','Activities','Draft'] });
  });
  await click('‹ Week');
  await expect(date).toHaveValue('2026-12-28');
  await click('Week ›');
  await expect(date).toHaveValue('2027-01-01');
  const today = page.locator('[aria-current="date"]');
  await expect(today).toHaveAttribute('data-date', '2027-01-01');
  await expect(today).toBeInViewport({ ratio: 0.5 });
  await click('Week ›');
  await expect(date).toHaveValue('2027-01-04');
  await click('‹ Week');
  await expect(date).toHaveValue('2027-01-01');
  expect(await page.evaluate(() => [window.calendar.calendarDraft.dirty,
    window.calendar.data.years[2027].lanes.at(-1), window.calendar.saves])).toEqual([true,'Draft',0]);
});

test('Events and Weekly stage drops without a network save, including the keyboard alternative', async ({ page }) => {
  await openCalendar(page);
  await calendarView(page, 'Events');
  const events = () => page.evaluate(() => window.calendar.data.years[2027].events);
  const cell = (day, lane = '') =>
    '.cal-cell[data-date="2027-01-' + day + '"]' + (lane ? '[data-lane="' + lane + '"]' : '');
  async function drop(from, to, copy) {
    const sourceCard = page.locator(from + ' .cal-event').first();
    const target = page.locator(to).first();
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    const init = { dataTransfer: transfer, ctrlKey: copy };
    await sourceCard.dispatchEvent('dragstart', init);
    await target.dispatchEvent('dragover', init);
    await expect(page.locator('td.cal-target')).toHaveAttribute('data-drop-action', copy ? 'Copy' : 'Move');
    await target.dispatchEvent('drop', init);
    await expect(page.locator('td.cal-target')).toHaveCount(0);
    await transfer.dispose();
  }
  await expect(page.locator(cell('04', 'Activities') + ' .cal-event')).toHaveCount(1);
  await page.locator('.sheet-grid').evaluate((table) => { window.originalTable = table; });
  await drop(cell('04', 'Activities'), cell('06', 'Day'), false);
  expect(await events()).toEqual([{ ...source, start: '2027-01-06', end: '2027-01-07', lane: 'Day', shift: '' }]);
  expect(await page.evaluate(() => window.originalTable.isConnected)).toBe(true);
  await expect(page.locator(cell('04', 'Activities') + ' .cal-event')).toHaveCount(0);
  await expect(page.locator(cell('07', 'Day') + ' .cal-event')).toHaveCount(1);
  await expect(page.locator('[data-field="editorNotes"]')).toHaveCount(0);
  await expect(page.locator('table')).not.toContainText(source.notes);
  await calendarView(page, 'Weekly view');
  await drop(cell('06'), cell('11'), true);
  expect(await events()).toHaveLength(2);
  await expect(page.locator(cell('06') + ' .cal-event')).toHaveCount(1);
  await expect(page.locator(cell('11') + ' .cal-event')).toHaveCount(1);
  await expect(page.locator('.cal-move')).toHaveCount(0);
  await page.locator(cell('11') + ' .cal-event').press('Alt+m');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Action').selectOption('Copy');
  await dialog.getByLabel('Date').fill('2027-01-20');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator(cell('20') + ' .cal-event')).toHaveCount(1);
  expect(await events()).toHaveLength(3);
  expect(await page.evaluate(() => window.calendar.saves)).toBe(0);
});

test('Mouse drag moves and Ctrl drag copies directly from the Events card', async ({page}) => {
  await page.setViewportSize({width: 1920, height: 1080});
  await openCalendar(page);
  await calendarView(page, 'Events');
  const cell = (day, lane) => page.locator('.cal-cell[data-date="2027-01-' + day + '"][data-lane="' + lane + '"]');
  const card = cell('04', 'Activities').locator('.cal-event');
  await expect(page.locator('.cal-move')).toHaveCount(0);
  await card.dragTo(cell('06', 'Day'));
  await expect(card).toHaveCount(0);
  const moved = cell('06', 'Day').locator('.cal-event');
  await expect(moved).toHaveCount(1);
  await page.keyboard.down('Control');
  try {
    await moved.dragTo(cell('08', 'Day'));
  } finally {
    await page.keyboard.up('Control');
  }
  await expect(moved).toHaveCount(1);
  await expect(cell('08', 'Day').locator('.cal-event')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.calendar.saves)).toBe(0);
});
