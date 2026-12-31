import { checkEquationLayout, checkLargeEquations } from './equation-layout.mjs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { reloadWorkingPlan } from './reload-working-plan.js';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const field = (root, key) => root.locator('td[data-field="' + key + '"]');
const venue = (root) => field(root, 'venue').locator('select');
const picker = (page) => page.locator('.ip-picker:visible');

async function open(page) {
  await button(page, 'Menu').click();
  const branch = page.locator('nav summary').getByText('Deploy', { exact: true });
  if (!(await branch.evaluate((summary) => summary.parentElement.open))) await branch.click();
  await page.locator('nav button[data-page="IP"]').click();
  await expect(venue(page).first()).toBeVisible();
}

async function fixture(page, { tg = false, tall = false, weekly = [], abilities = false } = {}) {
  const request = page.request;
  const initial = await request.get('/deploy/api/state');
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(initial.url()).hostname);
  const { user } = await initial.json();
  const name = 'IP ' + randomUUID();
  async function post(action, body) {
    const response = await request.post('/deploy/api/' + action, {
      data: { ...body, expectedActor: user.email },
    });
    expect(response.status(), (await response.text()).slice(0, 300)).toBe(200);
    return (await response.json()).plans.find((plan) => plan.name === name);
  }

  const { id, subjects, venues, loads } = await post('create', { name });
  const classes = ['Amber', 'Blue'].map((label, index) => ({
    id: randomUUID(),
    name: label,
    short: label[0],
    levels:
      abilities && index === 0
        ? ['HA', 'MA', 'LA', '', '', '']
        : tall
          ? Array(6).fill('')
          : ['', null, null, null, null, null],
  }));
  await post('classes', { id, base: [], classes });
  const subject = (code) => subjects.find((s) => s.short === code).id;
  const ft = subject('FT'),
    el = subject('EL');
  if (tg) await post('types', { id, edits: [{ id: el, values: { mode: 'both' } }] });
  if (weekly.length)
    await post('loads', {
      id,
      edits: weekly.map((value, i) => ({ id: loads[i].id, values: { [el]: value } })),
    });
  await post('teachers', {
    id,
    edits: ['Alex', 'Bea', 'Chris'].map((basicName) => ({
      id: randomUUID(),
      added: true,
      values: { basicName, status: 'Deploy' },
    })),
  });
  await page.goto('/deploy');
  await button(page.locator('tbody tr').filter({ hasText: name }), 'Load').click();
  await expect(page.locator('#plan')).toHaveText(name);
  await open(page);
  const [first, second] = classes.map((c) => page.locator('tbody tr:has(td[data-row="P1:' + c.id + '"])'));
  const room = venues.find((v) => v.unit).id;
  return { id, post, first, second, room, ft, el, art: subject('Art') };
}

async function assign(page, target, teacher) {
  await button(target, '+ teacher').click();
  await button(picker(page), teacher).click();
  await expect(target).toContainText(teacher);
}

async function save(page) {
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(page);
  await open(page);
}

test('IP flags both duplicate FT cells, permits corrections and merges only the saved venue', async ({
  page,
}) => {
  const { first, second, room, ft } = await fixture(page);
  const a = field(first, ft),
    b = field(second, ft);
  await venue(first).selectOption(room);
  await venue(second).selectOption(room);
  await expect(venue(page)).toHaveCount(2);
  await assign(page, a, 'Alex');
  await assign(page, b, 'Alex');
  for (const target of [a, b]) {
    await expect(target).toContainText('Alex');
    await expect(target).toHaveAttribute('aria-invalid', 'true');
  }
  await expect(button(page, 'Save changes')).toBeDisabled();
  await button(b, 'Remove Alex').click();
  await expect(a).toContainText('Alex');
  await expect(b).not.toContainText('Alex');
  await assign(page, b, 'Bea');
  await expect(page.locator('td[aria-invalid="true"]')).toHaveCount(0);
  await expect(button(page, 'Save changes')).toBeEnabled();
  await save(page);
  await expect(first.locator('td[data-field="venue"][rowspan="2"] select')).toHaveValue(room);
  await expect(venue(second)).toBeHidden();
  await expect(a).toContainText('Alex');
  await expect(b).toContainText('Bea');
  await button(b, 'Remove Bea').click();
  await save(page);
  await expect(a).toContainText('Alex');
  await expect(b).not.toContainText('Bea');
});

test('IP adds a TG in the same room without copying or linking the class teacher', async ({ page }) => {
  const { first, second, room, el } = await fixture(page, { tg: true });
  await venue(first).selectOption(room);
  await assign(page, field(first, el), 'Alex');
  await button(page, '+ TG').first().click();
  await page.getByLabel('TG name', { exact: true }).fill('Reading');
  await button(page, 'Apply').click();
  const group = page.locator('tbody tr').filter({ hasText: 'Reading' });
  await expect(field(group, el)).not.toContainText('Alex');
  await assign(page, field(group, el), 'Chris');
  await save(page);
  await expect(first.locator('td[data-field="venue"][rowspan="2"] select')).toHaveValue(room);
  await expect(field(first, el)).toContainText('Alex');
  await expect(field(group, el)).toContainText('Chris');
  await expect(field(second, el)).not.toContainText(/Alex|Chris/);
  await button(field(group, el), 'Remove Chris').click();
  await save(page);
  await expect(field(group, el)).not.toContainText('Chris');
  await expect(field(first, el)).toContainText('Alex');
});

test('IP opens a teacher picker without shifting a scrolled table or jumping to the page top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 850, height: 430 });
  const { art } = await fixture(page, { tall: true });
  const target = field(page, art).nth(6);
  const trigger = button(target, '+ teacher');
  await trigger.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'center' }));
  await trigger.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'start' }));
  const frozen = await page.locator('tbody tr').nth(6).locator('.sheet-pin').last().boundingBox();
  expect((await trigger.boundingBox()).x).toBeGreaterThanOrEqual(frozen.x + frozen.width - 1);
  const offsets = () =>
    target.evaluate((cell) => {
      let region = cell.parentElement;
      while (region && !['auto', 'scroll'].includes(getComputedStyle(region).overflowX)) {
        region = region.parentElement;
      }
      return { left: region?.scrollLeft || 0, top: window.scrollY };
    });
  const before = await offsets();
  expect(before.left).toBeGreaterThan(0);
  expect(before.top).toBeGreaterThan(0);
  await trigger.click();
  await expect(button(picker(page), 'Alex')).toBeVisible();
  expect(await offsets()).toEqual(before);
  await button(picker(page), 'Alex').click();
  await expect(target).toContainText('Alex');
  expect(await offsets()).toEqual(before);
});

test('IP splits a saved room without moving its other class, matches Layout colours and HR ends at Span', async ({
  page,
}) => {
  const { first, second, room } = await fixture(page);
  await venue(first).selectOption(room);
  await venue(second).selectOption(room);
  await save(page);
  await expect(field(first, 'venue')).toHaveCSS('background-color', 'rgb(255, 255, 226)');
  await button(page, 'Edit venues').click();
  await expect(venue(second)).toHaveValue(room);
  await venue(second).selectOption('');
  await save(page);
  await expect(venue(first)).toHaveValue(room);
  await expect(venue(second)).toHaveValue('');
  await button(page, 'Menu').click();
  await expect(page.locator('nav')).not.toContainText('HR Terms');
  await expect(
    page
      .locator('nav details')
      .filter({ has: page.getByText('Span of Control', { exact: true }) })
      .last()
      .locator('button')
      .last(),
  ).toHaveText('Span of Control');
});

test('IP can repair a newly unavailable subject while preserving the other draft cells', async ({ page }) => {
  const { id, post, first, ft, el } = await fixture(page);
  await assign(page, field(first, ft), 'Alex');
  await assign(page, field(first, el), 'Bea');
  await post('types', { id, edits: [{ id: el, values: { mode: 'tg' } }] });
  await expect(button(page, 'Review changes')).toBeVisible();
  await expect(button(page, 'Save changes')).toBeDisabled();
  page.once('dialog', (d) => d.accept());
  await button(page, 'Review changes').click();
  await save(page);
  await expect(field(first, ft)).toContainText('Alex');
  await expect(field(first, el)).not.toContainText('Bea');
});

test('IP counts a multilevel TG once, keeps its period total and cancels class edits cleanly', async ({
  page,
}) => {
  const { id, room, el } = await fixture(page, { tg: true, tall: true, weekly: ['2', '4'] });
  const dialog = page.getByRole('dialog');
  const input = (name) => dialog.getByLabel(name, { exact: true });
  const check = (name) => dialog.getByRole('checkbox', { name, exact: true });
  const all = dialog.getByRole('radio', { name: 'All classes', exact: true });
  const choose = dialog.getByRole('radio', { name: 'Choose classes', exact: true });
  const periods = input('Reference level');
  const title = 'Reading Lab';
  const group = page.locator('tbody tr').filter({ hasText: title });
  const edit = button(group, 'Edit');

  async function checkSaved(total) {
    await expect(group).toHaveCount(1);
    await expect(field(group, el)).toContainText('Chris');
    const state = await (await page.request.get('/deploy/api/state')).json();
    const plan = state.plans.find((p) => p.id === id);
    const teacher = plan.teachers.find((t) => t.basicName === 'Chris');
    const assigned = plan.ip.assignments.filter((a) => a.teacherId === teacher.id);
    expect(assigned).toHaveLength(1);
    expect(assigned[0].subjectId).toBe(el);
    expect(assigned[0].levels).toEqual(['P1', 'P2']);
    expect(assigned[0].weeklyPeriods).toBe(String(total));
  }

  async function chooseTwo() {
    await choose.check();
    for (const name of ['1A', '1B', '2A', '2B']) {
      await check(name).setChecked(name.endsWith('A'));
    }
    await periods.selectOption('P2');
  }

  await button(page, 'Add TG').click();
  await expect(all).toBeChecked();
  for (let level = 1; level <= 6; level++) await expect(check('P' + level)).not.toBeChecked();
  await input('TG name').fill(title);
  await check('P1').check();
  await check('P2').check();
  await input('Subject').selectOption(el);
  await input('Venue').selectOption(room);
  await expect(dialog).toContainText('P1 2 · P2 4');
  await button(dialog, 'Apply').click();
  await expect(dialog).toContainText('Choose a reference level');
  await periods.selectOption('P1');
  await button(dialog, 'Apply').click();
  await expect(field(group, 'name')).toContainText('P1');
  await expect(field(group, 'name')).toContainText('P2');
  await assign(page, field(group, el), 'Chris');
  await save(page);
  await checkSaved(2);

  await edit.click();
  await expect(all).toBeChecked();
  await expect(check('P1')).toBeChecked();
  await expect(check('P2')).toBeChecked();
  await expect(input('Subject')).toHaveValue(el);
  await expect(input('Venue')).toHaveValue(room);
  await expect(periods).toHaveValue('P1');
  await chooseTwo();
  await button(dialog, 'Cancel').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await expect(button(page, 'Save changes')).toBeDisabled();
  await checkSaved(2);

  await edit.click();
  await expect(all).toBeChecked();
  await expect(periods).toHaveValue('P1');
  await chooseTwo();
  await button(dialog, 'Apply').click();
  await save(page);
  await checkSaved(4);
  await edit.click();
  await expect(choose).toBeChecked();
  await expect(check('1A')).toBeChecked();
  await expect(check('1B')).not.toBeChecked();
  await expect(check('2A')).toBeChecked();
  await expect(check('2B')).not.toBeChecked();
  await expect(input('Subject')).toHaveValue(el);
  await expect(input('Venue')).toHaveValue(room);
  await expect(periods).toHaveValue('P2');
  await button(dialog, 'Cancel').click();
});

test('Info lists form classes in Settings order and repeats a shared TG under each level', async ({
  page,
}) => {
  const { first } = await fixture(page, { tg: true, tall: true, abilities: true });
  await expect(button(first, 'Rename')).toHaveCount(0);
  await button(page, 'Add TG').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('TG name', { exact: true }).fill('Shared EL');
  for (const l of ['P2', 'P1']) await dialog.getByLabel(l, { exact: true }).check();
  await button(dialog, 'Apply').click();
  await save(page);
  await expect(first.locator('.class-ability')).toHaveText('HA');
  await expect(page.locator('.ip-name .class-ability')).toHaveText(['HA', 'MA', 'LA']);
  await button(page, 'Menu').click();
  await page.locator('nav summary').getByText('Info', { exact: true }).click();
  await page.locator('nav button[data-page="Classes & TGs"]').click();
  const sheets = page.locator('.level-sheets section');
  await expect(sheets).toHaveCount(6);
  const one = sheets.first();
  await expect(sheets.locator('.class-ability')).toHaveText(['HA', 'MA', 'LA']);
  await expect(one.locator('tbody td[data-field=name]')).toHaveText(['1A HA', '1B', 'Shared EL']);
  await expect(one.locator('tbody td[data-field=detail]')).toHaveText([
    'Amber',
    'Blue',
    'ELWhole levels · P1, P2',
  ]);
  await expect(sheets.nth(1)).toContainText('Shared EL');
  await expect(sheets.nth(2)).not.toContainText('Shared EL');
  await expect(sheets.last()).toContainText('6B');
  await button(one, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const path = await (await download).path();
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  expect(book.worksheets[0].rowCount).toBe(4);
  await expect(button(sheets, 'Import Excel')).toHaveCount(0);
  await expect(button(sheets, 'Export Excel')).toHaveCount(6);
});

test('TG coverage follows class settings regardless of selection or venue order', async () => {
  const { levelRows } = await import('../public/class-info.js');
  const plan = {
    classes: ['Z', 'A', 'B'].map((short) => ({
      id: short,
      short,
      name: short,
      levels: ['', '', null, null, null, null],
    })),
    subjects: [{ id: 'el', short: 'EL' }],
    ip: {
      rows: [
        {
          id: 'tg',
          levels: ['P1', 'P2'],
          allClasses: false,
          classKeys: ['P2:A', 'P1:B', 'P1:Z'],
          subjectId: 'el',
          name: 'Reading',
        },
        { id: 'legacy', level: 'P2', classIds: ['A', 'Z'], teachers: { el: ['teacher'] }, name: 'English' },
      ],
    },
  };
  const levels = levelRows(plan);
  expect(levels.get('P1').at(-1).coverage).toBe('1Z, 1B, 2A');
  expect(levels.get('P2').at(-2).coverage).toBe('2Z, 2A');
  expect(levels.get('P3')).toHaveLength(0);
});

test('IP exclusions are advisory and remove only the chosen teacher', async ({ page }) => {
  const { id, post, first, ft } = await fixture(page);
  const { emptyExclusion } = await import('../public/exclusions.js');
  const plan = (await (await page.request.get('/deploy/api/state')).json()).plans.find((x) => x.id === id);
  await post('exclusions', {
    id,
    base: [],
    exclusions: [
      {
        ...emptyExclusion,
        id: randomUUID(),
        teacherId: plan.teachers.find((t) => t.basicName === 'Alex').id,
        P1: true,
        P2: true,
      },
    ],
  });
  await reloadWorkingPlan(page);
  await open(page);
  const cell = field(first, ft);
  await assign(page, cell, 'Alex');
  await assign(page, cell, 'Bea');
  await expect(cell.locator('.ip-exclusion')).toHaveText('⚠ P1');
  await save(page);
  await button(cell, 'Remove Alex').click();
  await expect(cell.locator('.ip-exclusion')).toHaveCount(0);
  await expect(cell).toContainText('Bea');
  await save(page);
  await expect(cell).not.toContainText('Alex');
});

test('Safety Duties validates, saves and prints the weekly roster', async ({ page }, info) => {
  await fixture(page);
  async function go() {
    await button(page, 'Menu').click();
    const branch = page.locator('nav summary').getByText('Deploy', { exact: true });
    if (!(await branch.evaluate((e) => e.parentElement.open))) await branch.click();
    await page.locator('nav button[data-page="Safety Duties"]').click();
  }
  await go();
  const slots = page.locator('.safety-grid select');
  await expect(slots).toHaveCount(66);
  const first = page.getByLabel('Mon D/A 0700–0730', { exact: true });
  const second = page.getByLabel('Mon PUDO (AM) 0700–0730', { exact: true });
  await first.selectOption({ label: 'Alex' });
  await second.selectOption({ label: 'Alex' });
  await expect(button(page, 'Save changes')).toBeEnabled();
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await second.selectOption({ label: 'Bea' });
  await page.getByLabel('Mon LATE/C 0730–0800').selectOption({ label: 'Alex' });
  await expect(first).toHaveAttribute('title', '2 duty periods per week');
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(page);
  await go();
  await expect(first.locator('option:checked')).toHaveText('Alex');
  await page.screenshot({ path: info.outputPath('safety.png') });
  await page.pdf({ path: info.outputPath('safety.pdf'), preferCSSPageSize: true, printBackground: true });
  await button(page, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const path = await (await download).path();
  await first.selectOption('');
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)').setInputFiles(path);
  await button(page, 'Apply to draft').click();
  await expect(first.locator('option:checked')).toHaveText('Alex');
  await page.locator('.safety summary').click();
  await button(page, 'Add duty').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Duty name').fill('Car park');
  for (const day of ['Mon', 'Tue', 'Thu', 'Fri']) await dialog.getByLabel(day).uncheck();
  await button(dialog, 'Apply to draft').click();
  await expect(slots).toHaveCount(67);
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(page);
  await go();
  await expect(page.getByLabel('Wed Car park 0700–0730')).toBeVisible();
});

test('Recess groups weekday exceptions and preserves parallel slots', async () => {
  const { recessColumns } = await import('../public/safety-policy.js');
  const duty = { category: 'Recess', name: 'P2', start: '09:00', end: '09:30', days: [0, 1, 2, 3] };
  const fri = { ...duty, days: [4], start: '10:00', end: '10:30' };
  const cols = recessColumns([duty, fri, { ...fri }]);
  expect(cols).toHaveLength(2);
  expect(cols[0].slots[4]).toBe(fri);
  expect(cols[0].times.size).toBe(2);
  expect(cols[1].slots[0]).toBeUndefined();
});

test('IP venue options include descriptors while saved cells show only the unit', async ({ page }) => {
  const { first, room } = await fixture(page);
  const select = venue(first);
  const display = first.locator('.ip-venue span');
  await expect(display).toBeEmpty();
  await expect(select.locator('option').nth(1)).toHaveText('A1-24 · General Office');
  await expect(select.locator('option').filter({ hasText: ' · Classroom' }).first()).toBeAttached();
  const width = (await select.boundingBox()).width;
  await select.selectOption(room);
  await expect(display).toHaveText('A1-24');
  await save(page);
  await expect(display).toHaveText('A1-24');
  expect((await select.boundingBox()).width).toBe(width);
  await select.selectOption('');
  await expect(display).toBeEmpty();
});

test('Duty Cards count saved Safety Duties, grouping recess and ignoring Program Duties', async ({
  page,
}) => {
  await fixture(page);
  await button(page, 'Menu').click();
  await page.locator('nav button[data-page="Safety Duties"]').click();
  for (const [slot, name] of [
    ['Mon D/A 0700–0730', 'Bea'],
    ['Tue D/A 0700–0730', 'Alex'],
    ['Mon P1 0830–0900', 'Alex'],
    ['Mon P2 0900–0930', 'Alex'],
  ]) {
    await page.getByLabel(slot, { exact: true }).selectOption({ label: name });
  }
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await button(page, 'Menu').click();
  await page.locator('nav summary').getByText('Info', { exact: true }).click();
  await page.locator('nav button[data-page="Duty Cards"]').click();
  const cards = page.locator('.duty-cards');
  await expect(button(cards, 'Export Excel')).toHaveCount(2);
  await expect(button(cards, 'Import Excel')).toHaveCount(0);
  await expect(cards.locator('table')).toHaveCount(2);
  const left = cards.locator('section').first(),
    right = cards.locator('section').last();
  await expect(field(left, 'staff').first()).toHaveText('Alex × 1\nBea × 1');
  await expect(left.locator('tbody tr').filter({ hasText: 'RECESS' })).toContainText('Alex × 2');
  await expect(field(right, 'teacher')).toHaveText(['Alex', 'Bea']);
  await expect(field(right, 'total')).toHaveText(['3', '1']);
  await expect(cards.locator('td input, td button, td select, td textarea')).toHaveCount(0);
  await button(right, 'Export Excel').click();
  const file = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await file).path());
  expect(book.worksheets[0].getRow(2).values.slice(1)).toEqual([1, 'Alex', 3]);
});

test('Duty Cards exclude Program roles, blank slots and unassigned teachers', async () => {
  const { cardRows } = await import('../public/duty-cards.js');
  const report = cardRows({
    teachers: [
      { id: 'a', ttbName: 'A' },
      { id: 'b', ttbName: 'B' },
    ],
    safety: [
      { name: 'Gate', teachers: {} },
      { name: 'Hall', teachers: { 0: 'a', 1: 'a' } },
    ],
    duties: [{ name: 'Programme', teachers: { 0: 'b' } }],
  });
  expect(report.duties.map((r) => r.staff)).toEqual(['', 'A × 2']);
  expect(report.totals).toEqual([{ id: 'a', teacher: 'A', total: 2, no: 1 }]);
});

test('School Stats shows five read only reports before IP is saved', async ({ page }) => {
  await fixture(page, { weekly: ['5.5'] });
  await button(page, 'Menu').click();
  await page.locator('nav summary').getByText('Info', { exact: true }).click();
  await page.locator('nav button[data-page="School Stats"]').click();
  const stats = page.locator('.school-stats');
  await expect(button(stats, 'Export Excel')).toHaveCount(5);
  await expect(button(stats, 'Import Excel')).toHaveCount(0);
  await expect(stats.locator('table')).toHaveCount(5);
  await expect(stats.locator('dd')).toHaveText(['77', '0', '77', '3', '25.67']);
  await expect(stats.locator('td input,td button,td select')).toHaveCount(0);
  await stats.getByRole('button', { name: 'Export Excel' }).first().click();
  const download = page.waitForEvent('download');
  await button(page, 'Export All').click();
  expect(await (await download).failure()).toBeNull();
});

test('School Stats counts Form, shared TG and duties once, skips PD and requires manual specialist selection', async () => {
  const { schoolReport } = await import('../public/school-stats.js');
  const subjects = ['FT', 'Art', 'PD', 'EL'].map((id) => ({ id, short: id }));
  const teachers = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    ttbName: id,
    status: 'Deploy',
    appointmentId: i === 0 ? 'hod' : '',
    employmentIds: ['', '', 'f', 'pt'][i],
    subjectIds: i === 1 ? '' : 'Art',
  }));
  const rowId = 'P1:x';
  const plan = {
    teachers,
    subjects,
    appointments: [{ id: 'hod', short: 'HOD EL' }],
    groups: [
      { id: 'f', short: 'FAJT' },
      { id: 'pt', short: '4/5' },
    ],
    offloads: [{ targets: 'a:hod', rate: '30', cap: '' }],
    specifics: { Art: { specialist: true } },
    classes: [{ id: 'x', levels: ['', null, null, null, null, null] }],
    types: subjects.map((s) => ({ id: s.id, mode: s.id === 'EL' ? 'tg' : 'class' })),
    loads: [{ level: 'P1', FT: '2', Art: '4', PD: '5' }],
    safety: [{ days: [0, 1], teachers: { 0: 'b' } }],
    ip: {
      rows: [{ id: 'tg', subjectId: 'EL', levels: ['P1', 'P2'], weeklyPeriods: '2.5' }],
      assignments: [
        ...teachers.map((t) => ({ rowId, teacherId: t.id, subjectId: 'Art' })),
        { rowId, teacherId: 'a', subjectId: 'FT' },
        { rowId, teacherId: 'a', subjectId: 'PD' },
        { rowId: 'tg', teacherId: 'b', subjectId: 'EL' },
      ],
    },
  };
  const r = schoolReport(plan);
  expect([r.planned, r.actual, r.full, r.demand]).toEqual([22.5, 21.5, 3, 7.5]);
  expect(r.reports[0][2].at(-1)).toEqual(['Total', 2, 16, 2.5]);
  expect(r.reports[1][2][0]).toEqual(['Art', 12, 3, 4, '']);
  expect(r.reports[2][2][0].slice(-2)).toEqual([3, 4]);
  expect(r.reports[3][2].map((row) => row[0])).toEqual(['a', 'c', 'd']);
  expect(r.reports[4][2][0][3]).toBe('5.25 – 5.25');
  expect(r.reports[4][2][0].at(-1)).toBe('5.25 – 7.50');
});

test('Teacher Ttb Load uses the current plan, formula headers and read only cells', async ({ page }) => {
  await fixture(page, { weekly: ['5.5'] });
  await button(page, 'Menu').click();
  await page.locator('nav summary').getByText('Info', { exact: true }).click();
  await page.locator('nav button[data-page="Teacher Ttb Load"]').click();
  const grid = page.locator('.teacher-load');
  await expect(button(grid, 'Export Excel')).toHaveCount(1);
  await expect(button(grid, 'Import Excel')).toHaveCount(0);
  await expect(grid.locator('tbody tr')).toHaveCount(3);
  await expect(grid.locator('th[data-field^="subject-"]').first()).toContainText(/FT|Form/);
  expect(
    await grid.locator('th').evaluateAll((h) => h.every((t) => t.querySelector('[aria-description]')?.title)),
  ).toBeTruthy();
  await expect(grid.locator('td input, td:not([data-field="status"]) button, td select, td [contenteditable]')).toHaveCount(0);
  await expect(grid.locator('th').filter({ hasText: /^(Delete|R)$/ })).toHaveCount(0);
  await expect(grid.locator('.load-low')).toHaveCount(3);
  await grid.getByRole('button', { name: 'Export Excel' }).click();
  const download = page.waitForEvent('download');
  await button(page, 'Export All').click();
  expect(await (await download).failure()).toBeNull();
});

test('Teacher Ttb Load rounds out, stacks factors and counts unique PLTs', async () => {
  const { loadBand, teacherReport } = await import('../public/teacher-load.js');
  expect([26, 27, 30, 33, 34].map((a) => loadBand(30, a, 100).status)).toEqual([
    'Underload',
    'At load',
    'At load',
    'At load',
    'Overload',
  ]);
  expect(loadBand(null, 0, 100).status).toBe('');
  const plan = {
    teachers: [
      {
        id: 'a',
        ttbName: 'Alex',
        status: 'Deploy',
        appointmentId: 'r',
        employmentIds: 'g',
        subjectIds: 'Art',
      },
    ],
    groups: [{ id: 'g', short: 'BT' }],
    appointments: [{ id: 'r', short: 'LH' }],
    offloads: [
      { targets: 'a:r', rate: '10', cap: '' },
      { targets: 'g:g', rate: '15', cap: '' },
    ],
    subjects: ['Art', 'FT', 'PD', 'EL'].map((id) => ({ id, short: id })),
    specifics: { Art: { specialist: true } },
    classes: [{ id: 'c', short: 'Gc', levels: ['', null, null, null, null, null] }],
    loads: [{ level: 'P1', FT: '5', Art: '4', PD: '9' }],
    types: [],
    plts: [
      { id: 'x', name: 'X' },
      { id: 'y', name: 'Y' },
    ],
    pdPeriods: 2,
    placements: { plts: { x: { hod: ['a'], members: ['a'] }, y: { members: ['a'] } } },
    safety: [{ days: [0], teachers: { 0: 'a' } }],
    ip: {
      rows: [{ id: 'tg', name: 'Shared', levels: ['P1', 'P2'], subjectId: 'EL', weeklyPeriods: '2.5' }],
      assignments: ['FT', 'PD', 'Art', 'EL'].map((subjectId) => ({
        teacherId: 'a',
        subjectId,
        rowId: subjectId === 'EL' ? 'tg' : 'P1:c',
      })),
    },
  };
  const {
    rows: [r],
    columns,
  } = teacherReport(plan);
  expect(columns.filter((c) => c.key.startsWith('subject-')).map((c) => c.value(r))).toEqual(['1Gc', '1Gc', 'X\nY', 'Shared']);
  expect([r.actual, r.form, r.teaching, r.duties, r.pd, r.range]).toEqual([16.5, 5, 6.5, 1, 4, '8 – 11']);
  expect([r.specialist, r.periods, r.average]).toEqual(['Art', '4', '4']);
  const { schoolReport } = await import('../public/school-stats.js');
  const baseline = schoolReport(plan);
  plan.specifics.EL = { teaching: false, staffDevt: true };
  const devt = schoolReport(plan);
  const [updated] = teacherReport(plan).rows;
  expect([updated.actual, updated.teaching, updated.pd]).toEqual([16.5, 4, 6.5]);
  expect(devt.planned).toBe(baseline.planned - 2.5);
  expect(devt.actual).toBe(baseline.actual - 2.5);
  plan.ip.assignments = plan.ip.assignments.filter((a) => a.subjectId !== 'EL');
  expect(schoolReport(plan).planned).toBe(devt.planned);
  expect(teacherReport(plan).rows[0].actual).toBe(14);
  expect(loadBand(34, 28, 75).range).toBe('22 – 29');
});

test('Teacher Ttb Load separates acting roles from employment and keeps missing demand blank', async () => {
  const { teacherReport } = await import('../public/teacher-load.js');
  const plan = {
    teachers: [
      { id: 'a', status: 'Deploy', ttbName: 'A', acting: true, appointmentId: 'r', employmentIds: 'g' },
      { id: 'b', status: 'Active', ttbName: 'B' },
    ],
    groups: [{ id: 'g', short: 'BT' }],
    appointments: [],
    offloads: [
      { targets: 'a:r', rate: '30', acting: '10', cap: '' },
      { targets: 'g:g', rate: '10', acting: '0', cap: '' },
    ],
    plts: [{ id: 'p', name: 'Team' }],
    pdPeriods: 10,
    placements: { plts: { p: { members: ['a'] } } },
    safety: [],
    subjects: [],
    classes: [],
    ip: { assignments: [] },
  };
  expect(teacherReport(plan).rows.map((r) => r.range)).toEqual(['0 – 0']);
  plan.groups[0].short = 'UT';
  expect(teacherReport(plan).rows[0]).toMatchObject({
    status: '',
    range: '',
    actual: 10,
    specialist: '',
    average: '',
    periods: '',
  });
});

async function openTeacherLoad(page, teachers) {
  await page.route('https://load.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">' +
      '<link rel="stylesheet" href="/classes.css"><main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://load.test/');
  await page.evaluate(async teachers => {
    const { teacherLoad } = await import('./teacher-load.js');
    const plan = {
      id: 'sample', revision: 1, classes: [], subjects: [], groups: [], appointments: [],
      teachers: teachers.map((id) => ({ id, ttbName: id, status: 'Deploy' })),
      safety: [
        { days: [0, 1, 2, 3], teachers: { 0: 'Bea', 1: 'Bea', 2: 'Bea', 3: 'Bea' } },
        { days: [0, 1, 2, 3], teachers: { 0: 'Chris', 1: 'Chris', 2: 'Dana', 3: 'Dana' } },
      ],
      offloads: [{ targets: 'a:capped', cap: '1' }],
    };
    plan.teachers[3].appointmentId = 'capped';
    teacherLoad(document.querySelector('main'), { plan, user: { email: 'editor@example.test' } });
  }, teachers);
}

test.describe('Deploy at high pixel density', () => {
  test.use({ deviceScaleFactor: 2 });
  test('Teacher Ttb Load keeps fractional demand within the dialog at 200% text', async ({ page }) => {
    await openTeacherLoad(page, ['Alex', 'Bea', 'Chris', 'Dana', 'Eva', 'Ali']);
    await button(page, 'Show calculation for Alex').click();
    const dialog = page.getByRole('dialog', { name: 'Load calculation · Alex' });
    await expect(dialog.locator('math').first()).toHaveAttribute('aria-label', '8 ÷ 6 = 1.3333');
    await checkLargeEquations(page, dialog);
  });
});

test('Teacher Ttb Load sorts and filters status separately from names and exports the visible rows', async ({ page }) => {
  await openTeacherLoad(page, ['Alex', 'Bea', 'Chris', 'Dana']);
  const grid = page.locator('.teacher-load');
  await expect(field(grid, 'name').locator('.load-pill')).toHaveCount(0);
  await expect(field(grid, 'status').locator('.load-pill')).toHaveCount(4);
  await button(grid, 'Show calculation for Alex').click();
  const details = page.getByRole('dialog', { name: 'Load calculation · Alex' });
  const metric = (label) => details.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
  await expect(metric('Demand').locator('math')).toHaveAttribute('aria-label','8 ÷ 4 = 2');
  await expect(metric('Target').locator('math')).toHaveAttribute('aria-label','2 × 100% = 2');
  await expect(metric('Compared periods').locator('math')).toHaveAttribute('aria-label','0 − 0 = 0');
  await expect(metric('Offloaded Range')).toContainText('1 – 3 inclusive');
  for (const width of [320,360,1280]) {
    await page.setViewportSize({width,height:800});
    await checkEquationLayout(details.locator('math'));
    expect(await details.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  const filter = button(grid, 'Filter Load status');
  await filter.click();
  await button(page, 'Sort A to Z').click();
  await expect(field(grid, 'status')).toHaveText(['At load', 'Over cap', 'Overload', 'Underload']);
  await expect(field(grid, 'name')).toHaveText(['Chris', 'Dana', 'Bea', 'Alex']);
  await filter.click();
  await button(page, 'Sort Z to A').click();
  await expect(field(grid, 'name')).toHaveText(['Alex', 'Bea', 'Dana', 'Chris']);
  await filter.click();
  await page.getByLabel('At load', { exact: true }).uncheck();
  await page.getByLabel('Over cap', { exact: true }).uncheck();
  await button(page, 'OK').click();
  await expect(field(grid, 'name').filter({ visible: true })).toHaveText(['Alex', 'Bea']);
  await button(grid, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export Visible').click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const sheet = workbook.worksheets[0];
  expect(sheet.rowCount).toBe(3);
  expect([1, 2, 3].map(i => sheet.getRow(i).values.slice(1, 4))).toEqual([
    ['TTb Name', 'Load status', 'TTb Occupancy'],
    ['Alex', 'Underload', 0],
    ['Bea', 'Overload', 4],
  ]);
});
