import { reloadWorkingPlan } from './reload-working-plan.js';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const person = (root, id) => root.locator('button.span-person[data-id="' + id + '"]');
const card = (page, id) => page.locator('.span-card[data-id="' + id + '"]');
const pool = (page) => page.locator('.span-pool');

async function fixture(page, assigned = false) {
  const request = page.request;
  const initial = await request.get('/deploy/api/state');
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(initial.url()).hostname);
  const state = await initial.json();
  const name = 'Reporting ' + randomUUID();
  async function post(action, body) {
    const response = await request.post('/deploy/api/' + action, {
      data: { ...body, expectedActor: state.user.email },
    });
    expect(response.status(), (await response.text()).slice(0, 300)).toBe(200);
    return (await response.json()).plans.find((plan) => plan.name === name);
  }
  const { id } = await post('create', { name });
  const groups = ['SL', 'MK', 'OSO'].map((short) => ({
    id: randomUUID(),
    name: short,
    short,
    employment: false,
    notes: '',
  }));
  const appointments = ['Principal', 'Kindergarten', 'Operations'].map((name, i) => ({
    id: randomUUID(),
    name,
    short: 'Role' + i,
  }));
  await post('appointments', { id, base: [], appointments });
  await post('groups', { id, base: [], groups });
  await post('memberships', {
    id,
    edits: appointments.map((role, i) => ({
      id: role.id,
      values: { [groups[i].id]: true },
    })),
  });
  const staff = [
    ['Ari', 'Active', appointments[0].id],
    ['Bianca', 'Deploy', ''],
    ['Celeste', 'Active', appointments[1].id],
    ['Dara', 'Active', appointments[2].id],
    ['Evan', 'Inactive', ''],
  ];
  const plan = await post('teachers', {
    id,
    edits: staff.map(([basicName, status, appointmentId]) => ({
      id: randomUUID(),
      added: true,
      values: { basicName, status, appointmentId },
    })),
  });
  // Teachers receive permanent IDs from the server, independent of registration order.
  const [leader, supervisor, mk, oso, inactive] = staff.map(
    ([basic]) => plan.teachers.find((teacher) => teacher.basicName === basic).id,
  );
  const span = { [supervisor]: leader, [mk]: supervisor };
  if (assigned) await post('span', { id, revision: plan.revision, span });
  await page.goto('/deploy');
  await button(page.locator('tbody tr').filter({ hasText: name }), 'Load').click();
  await expect(page.locator('#plan')).toHaveText(name);
  await openSpan(page);
  return { id, leader, supervisor, mk, oso, inactive, span };
}

async function openSpan(page) {
  await button(page, 'Menu').click();
  for (const name of ['Settings', 'HR']) {
    const header = page.locator('nav summary').getByText(name, { exact: true });
    if (!(await header.evaluate((e) => e.parentElement.open))) await header.click();
  }
  await button(page, 'Span of Control').click();
  if (!(await pool(page).isVisible())) await button(page, 'Assignment View').click();
  await expect(pool(page)).toBeVisible();
}

async function save(page, id, expected) {
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  const state = await (await page.request.get('/deploy/api/state')).json();
  expect(state.plans.find((plan) => plan.id === id).span).toEqual(expected);
  await reloadWorkingPlan(page);
  await openSpan(page);
}

test('Span includes active MK and OSO, excludes inactive staff and saves two reporting levels', async ({
  page,
}) => {
  const { id, leader, supervisor, mk, oso, inactive, span } = await fixture(page);
  await expect(card(page, leader)).toBeVisible();
  await expect(person(pool(page), supervisor)).toBeVisible();
  await expect(person(pool(page), mk)).toBeVisible();
  await expect(person(pool(page), oso)).toBeVisible();
  await expect(person(page, inactive)).toHaveCount(0);
  await expect(card(page, inactive)).toHaveCount(0);
  const search = page.locator('input[type="search"]:visible');
  await search.fill('ele');
  await expect(person(pool(page), mk)).toBeVisible();
  await expect(person(pool(page), oso)).toBeHidden();
  await search.clear();
  await expect(person(pool(page), oso)).toBeVisible();
  await person(pool(page), supervisor).dragTo(card(page, leader));
  await expect(card(page, supervisor)).toBeVisible();
  await person(pool(page), mk).dragTo(card(page, supervisor));
  await expect(person(card(page, supervisor), mk)).toBeVisible();
  await save(page, id, span);
  await expect(person(card(page, leader), supervisor)).toBeVisible();
  await expect(person(card(page, supervisor), mk)).toBeVisible();
  await expect(person(pool(page), oso)).toBeVisible();
});

test('Span tree expands by level and unassigning a leaf can be discarded or saved', async ({ page }) => {
  const { id, leader, supervisor, mk } = await fixture(page, true);
  await button(page, 'Tree View').click();
  const tree = page.locator('.span-tree');
  const root = tree.locator('details > summary').filter({ hasText: 'Ari' });
  const branch = tree.locator('details > summary').filter({ hasText: 'Bianca' });
  await expect(root).toBeVisible();
  await expect(branch).toBeHidden();
  await root.click();
  await expect(branch).toBeVisible();
  await branch.click();
  await expect(tree.getByText(/Celeste/)).toBeVisible();
  await root.click();
  await expect(branch).toBeHidden();
  await button(page, 'Assignment View').click();
  const report = person(card(page, supervisor), mk);
  await report.dragTo(pool(page));
  await expect(person(pool(page), mk)).toBeVisible();
  await button(page, 'Discard changes').click();
  await expect(report).toBeVisible();
  await report.dragTo(pool(page));
  await save(page, id, { [supervisor]: leader });
  await expect(person(pool(page), mk)).toBeVisible();
  await expect(report).toHaveCount(0);
  await expect(person(card(page, leader), supervisor)).toBeVisible();
});

test('Click assignment, draft restore, cycle protection and branch moves', async ({ page }) => {
  const { id, leader, supervisor, mk, oso, span } = await fixture(page, true);
  await person(pool(page), oso).click();
  await page.getByRole('combobox', { name: 'Reporting officer' }).selectOption(leader);
  await button(page, 'Apply').click();
  await person(card(page, leader), supervisor).dragTo(card(page, mk));
  await expect(page.locator('#notice')).toContainText('cannot report');
  await expect(person(card(page, leader), supervisor)).toBeVisible();
  await person(card(page, leader), supervisor).dragTo(card(page, oso));
  await expect(person(card(page, supervisor), mk)).toBeVisible();
  await reloadWorkingPlan(page);
  page.once('dialog', (dialog) => dialog.accept());
  await openSpan(page);
  await expect(person(card(page, oso), supervisor)).toBeVisible();
  await save(page, id, { ...span, [supervisor]: oso, [oso]: leader });
});
test('A detached team remains editable and a later save preserves another planner’s work', async ({
  page,
}) => {
  const { id, leader, supervisor, mk, oso, span } = await fixture(page, true);
  await person(card(page, leader), supervisor).dragTo(pool(page));
  await expect(person(pool(page), supervisor)).toBeVisible();
  await person(card(page, supervisor), mk).dragTo(card(page, leader));
  const state = await (await page.request.get('/deploy/api/state')).json();
  const revision = state.plans.find((p) => p.id === id).revision;
  const response = await page.request.post('/deploy/api/span', {
    data: { id, revision, span: { ...span, [oso]: leader }, expectedActor: state.user.email },
  });
  expect(response.status()).toBe(200);
  await expect(person(card(page, leader), oso)).toBeVisible();
  await expect(person(card(page, leader), mk)).toBeVisible();
  await save(page, id, { [oso]: leader, [mk]: leader });
});

test('A concurrent change to the same report keeps the private choice until explicit Save', async ({
  page,
}) => {
  const { id, leader, supervisor, mk, oso, span } = await fixture(page, true);
  await person(pool(page), oso).dragTo(card(page, supervisor));
  const state = await (await page.request.get('/deploy/api/state')).json();
  const revision = state.plans.find((p) => p.id === id).revision;
  const response = await page.request.post('/deploy/api/span', {
    data: { id, revision, span: { ...span, [oso]: leader }, expectedActor: state.user.email },
  });
  expect(response.status()).toBe(200);
  await expect(page.locator('#notice')).toContainText('Dara');
  await expect(person(card(page, supervisor), oso)).toBeVisible();
  await save(page, id, { ...span, [oso]: supervisor });
  await expect(person(card(page, supervisor), mk)).toBeVisible();
});
