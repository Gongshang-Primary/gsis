import { reloadWorkingPlan } from './reload-working-plan.js';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const roles = ['hod', 'sh', 'oic', 'second', 'members'];
const button = (root, name) => root.getByRole('button', { name, exact: true });
const person = (page, id) => page.locator('.placement-pool button[data-person="' + id + '"]');
const cell = (page, group, role) =>
  page.locator('.placement-cell[data-group="' + group + '"][data-role="' + role + '"]');

async function open(page, kind) {
  await button(page, 'Menu').click();
  const branch = page.locator('nav summary').getByText('Deploy', { exact: true });
  if (!(await branch.evaluate((summary) => summary.parentElement.open))) await branch.click();
  await page.locator('nav button[data-page="assign-' + kind + '"]').click();
  await expect(page.locator('.placement-pool')).toBeVisible();
}

async function fixture(page, kind, imp = false) {
  const request = page.request;
  const initial = await request.get('/deploy/api/state');
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(initial.url()).hostname);
  const { user } = await initial.json();
  const name = 'Placements ' + randomUUID();
  async function post(action, body) {
    const response = await request.post('/deploy/api/' + action, {
      data: { ...body, expectedActor: user.email },
    });
    expect(response.status(), (await response.text()).slice(0, 300)).toBe(200);
    return (await response.json()).plans.find((plan) => plan.name === name);
  }

  const { id } = await post('create', { name });
  const groups = ['Red', 'Blue'].map((name) => ({ id: randomUUID(), name }));
  if (imp) groups[0].imp = true;
  await post(kind, { id, base: [], [kind]: groups });
  const names = ['Amara', 'Basil', 'Cleo', 'Dinesh', 'Elise'];
  const staff = [...names.map((n) => [n, 'Deploy']), ['Farah', 'Active'], ['Gavin', 'Inactive']];
  const { teachers } = await post('teachers', {
    id,
    edits: staff.map(([basicName, status]) => ({
      id: randomUUID(),
      added: true,
      values: { basicName, status },
    })),
  });
  await page.goto('/deploy');
  await button(page.locator('tbody tr').filter({ hasText: name }), 'Load').click();
  await expect(page.locator('#plan')).toHaveText(name);
  await open(page, kind);
  for (const teacher of teachers) {
    const entry = person(page, teacher.id);
    if (teacher.status === 'Deploy') await expect(entry).toBeVisible();
    else await expect(entry).toHaveCount(0);
  }
  const ids = names.map((name) => teachers.find((teacher) => teacher.basicName === name).id);
  return { red: groups[0].id, blue: groups[1].id, ids, names };
}

async function reload(page, kind) {
  await reloadWorkingPlan(page);
  await open(page, kind);
}

async function save(page, kind) {
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reload(page, kind);
}

async function assignRoles(page, kind) {
  const { red, blue, ids, names } = await fixture(page, kind);
  for (const [index, role] of roles.entries()) {
    await person(page, ids[index]).dragTo(cell(page, red, role));
    await expect(cell(page, red, role)).toContainText(names[index]);
  }
  await save(page, kind);
  for (const [index, role] of roles.entries()) {
    await expect(cell(page, red, role)).toContainText(names[index]);
    await expect(cell(page, blue, role)).not.toContainText(names[index]);
  }
  return {
    source: person(page, ids.at(-1)),
    member: names.at(-1),
    first: cell(page, red, 'members'),
    second: cell(page, blue, 'members'),
  };
}

test('Department cancels without staging, discards a move and saves only the confirmed department', async ({
  page,
}) => {
  const kind = 'departments';
  const { source, first, second, member } = await assignRoles(page, kind);
  async function move(accept) {
    const [type] = await Promise.all([
      page.waitForEvent('dialog', { timeout: 5000 }).then(async (dialog) => {
        if (accept) await dialog.accept();
        else await dialog.dismiss();
        return dialog.type();
      }),
      source.dragTo(second),
    ]);
    expect(type).toBe('confirm');
  }
  async function original() {
    await expect(first).toContainText(member);
    await expect(second).not.toContainText(member);
    await expect(page.locator('#dirty')).toBeHidden();
    await expect(button(page, 'Save changes')).toBeDisabled();
  }

  await move(false);
  await original();
  await reload(page, kind);
  await original();
  await move(true);
  await expect(first).not.toContainText(member);
  await expect(second).toContainText(member);
  await button(page, 'Discard changes').click();
  await original();
  await move(true);
  await save(page, kind);
  await expect(first).not.toContainText(member);
  await expect(second).toContainText(member);
});

for (const kind of ['committees', 'ccas', 'plts', 'events', 'duties']) {
  test(kind + ' keeps all roles and flags multiple assignments without blocking Save', async ({ page }) => {
    const { source, first, second, member } = await assignRoles(page, kind);
    async function multiple() {
      for (const group of [first, second]) {
        await expect(group.locator('.multiple').filter({ hasText: member })).toBeVisible();
      }
    }
    await source.dragTo(second);
    await multiple();
    await expect(button(page, 'Save changes')).toBeEnabled();
    await button(page, 'Discard changes').click();
    await expect(first).toContainText(member);
    await expect(first.locator('.multiple')).toHaveCount(0);
    await expect(second).not.toContainText(member);
    await source.dragTo(second);
    await save(page, kind);
    await multiple();
  });
}

test('Department Excel preserves HODs and deputies and cancelling a move leaves no draft', async ({ page }) => {
  const kind = 'departments';
  const { red, blue, ids, names } = await fixture(page, kind);
  const hod = cell(page, red, 'hod');
  await person(page, ids[0]).dragTo(hod);
  await person(page, ids[1]).click();
  await hod.click();
  await expect(hod.locator('button')).toHaveCount(2);
  await person(page, ids[2]).dragTo(cell(page, red, 'deputy'));
  await save(page, kind);
  await expect(cell(page, red, 'deputy')).toContainText(names[2]);
  await button(page, 'Export Excel').click();
  const event = page.waitForEvent('download');
  await button(page, 'Export All').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await event).path());
  const tab = book.worksheets[0];
  expect(tab.getCell('B2').value).toBe(names.slice(0, 2).join('\n'));
  const deputy = tab.getColumn(1).values.indexOf('Deputy');
  expect(deputy).toBeGreaterThan(1);
  expect(tab.getCell(deputy, 2).value).toBe(names[2]);
  tab.getCell(deputy, 2).value = names.slice(2, 4).join('\n');
  tab.getCell('B2').value = names[0];
  tab.getCell('C2').value = names[1];
  for (const accept of [false, true]) {
    await button(page, 'Import Excel').click();
    await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
      name: 'Updated.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await book.xlsx.writeBuffer()),
    });
    page.once('dialog', (d) => (accept ? d.accept() : d.dismiss()));
    await button(page, 'Apply to draft').click();
    if (!accept) {
      await expect(page.locator('#dirty')).toBeHidden();
      await expect(hod.locator('button')).toHaveCount(2);
    }
  }
  await save(page, kind);
  await expect(cell(page, blue, 'hod')).toContainText(names[1]);
  await expect(hod.locator('button')).toHaveCount(1);
  await expect(cell(page, red, 'deputy').locator('button')).toHaveCount(2);
  await expect(cell(page, red, 'deputy')).toContainText(names[3]);
});

test('PD counts distinct PLTs and follows the saved Plan rate', async ({ page }) => {
  const { red, blue, ids } = await fixture(page, 'plts');
  const teacher = person(page, ids[0]);
  await teacher.dragTo(cell(page, red, 'members'));
  await expect(teacher).toContainText('+2 PD');
  await teacher.dragTo(cell(page, red, 'hod'));
  await expect(teacher).toContainText('+2 PD');
  await teacher.dragTo(cell(page, blue, 'members'));
  await save(page, 'plts');
  await expect(teacher).toContainText('+4 PD');
  await button(page, 'Menu').click();
  for (const label of ['Settings', 'Program']) {
    const header = page.locator('nav summary').getByText(label, { exact: true });
    if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
  }
  await page.locator('nav button[data-page="PLTs"]').click();
  await button(page, 'PD periods per week · 2').click();
  await page.getByLabel('Periods per PLT or IMP').fill('1.5');
  await button(page.getByRole('dialog'), 'Save').click();
  await expect(button(page, 'PD periods per week · 1.5')).toBeVisible();
  await reload(page, 'plts');
  await expect(teacher).toContainText('+3 PD');
});

test('Edit headers opens the matching Program list and returns with assignments intact', async ({ page }) => {
  test.setTimeout(60000);
  const { ids, red } = await fixture(page, 'departments');
  await person(page, ids[0]).dragTo(cell(page, red, 'members'));
  page.once('dialog', (d) => d.dismiss());
  await button(page, 'Edit headers').click();
  await expect(cell(page, red, 'members')).toContainText('Amara');
  await save(page, 'departments');
  for (const title of ['Departments', 'Committees', 'CCAs', 'PLTs', 'Events', 'Duties']) {
    const kind = title.toLowerCase(),
      label = kind === 'departments' ? 'Department' : title;
    if (kind !== 'departments') await open(page, kind);
    await button(page, 'Edit headers').click();
    await expect(page.locator('#path')).toContainText('Settings › Program › ' + title);
    if (kind !== 'departments') await button(page, 'Add row').click();
    await page.getByLabel('Name for row 1', { exact: true }).fill('Changed ' + title);
    await button(page, 'Save changes').click();
    await expect(page.locator('#dirty')).toBeHidden();
    await button(page, 'Back to ' + label).click();
    await expect(page.locator('.placement-grid thead')).toContainText('Changed ' + title);
    if (kind === 'departments') await expect(cell(page, red, 'members')).toContainText('Amara');
  }
});

test('CCA Excel preserves distinct leadership and enrichment without clearing omitted roles', async ({ page }) => {
  const { red, ids, names } = await fixture(page, 'ccas');
  await person(page, ids[0]).click();
  await cell(page, red, 'members').click();
  await save(page, 'ccas');
  await button(page, 'Export Excel').click();
  const event = page.waitForEvent('download');
  await button(page, 'Export Blank').click();
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await event).path());
  const tab = book.worksheets[0];
  tab.addRow(['OIC (Boys)', names[1]]);
  tab.addRow(['OIC (Girls)', names[2]]);
  tab.addRow(['Enrichment', names.slice(3).join('\n')]);
  await button(page, 'Import Excel').click();
  await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
    name: 'Assignments.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await button(page, 'Apply to draft').click();
  await save(page, 'ccas');
  for (const [i, role] of ['members', 'boysOic', 'girlsOic', 'enrichment', 'enrichment'].entries())
    await expect(cell(page, red, role)).toContainText(names[i]);
  await expect(cell(page, red, 'oic').locator('button')).toHaveCount(0);
});

test('IMP disables IC roles and retains more than two members after reload', async ({ page }) => {
  const { red, blue, ids } = await fixture(page, 'plts', true);
  for (const role of roles.slice(0, 4))
    await expect(cell(page, red, role)).toHaveAttribute('aria-disabled', 'true');
  await expect(cell(page, blue, 'hod')).not.toHaveAttribute('aria-disabled', 'true');
  for (const id of ids.slice(0, 3)) await person(page, id).dragTo(cell(page, red, 'members'));
  await save(page, 'plts');
  await reload(page, 'plts');
  for (const id of ids.slice(0, 3)) await expect(person(page, id)).toContainText('+2 PD');
});
