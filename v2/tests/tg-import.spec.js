import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { classRows } from '../public/ip-policy.js';
import { planGroups, tgHeaders } from '../public/tg-import.js';
import { saveIP } from '../server/ip.mjs';

function fixture() {
  const plan = {
    id: randomUUID(), revision: 4, exclusions: [],
    classes: [{ id: randomUUID(), name: 'Amber', short: 'A', levels: ['', '', null, null, null, null] }],
    venues: [{ id: randomUUID(), unit: 'Room 1', name: '', short: '' }],
    teachers: ['Alex', 'Bo', 'Cam'].map((ttbName, i) => ({
      id: randomUUID(), ttbName, status: i === 2 ? 'Active' : 'Deploy',
    })),
    subjects: ['EL', 'Art', 'FT'].map((short) => ({ id: randomUUID(), short })),
    loads: [], types: [],
  };
  plan.types = plan.subjects.map(({ id }) => ({ id, mode: 'both' }));
  const rows = classRows(plan);
  rows[0].teachers[plan.subjects[2].id] = [plan.teachers[0].id];
  plan.ip = { rows, assignments: [] };
  return plan;
}
const group = ['Mixed', '1A, 2A', '', 'EL', 'Room 1', 'Alex\nBo', ''];
const whole = ['All', '', 'P1, P2', 'Art', '', '', ''];

test('151 TGs round trip through IP validation with form rows, stable IDs and explicit removals', () => {
  const plan = fixture(), original = structuredClone(plan.ip.rows);
  const matrix = [group, whole, ...Array.from({ length: 149 }, (_, i) => ['Group ' + i, ...whole.slice(1)])];
  const first = planGroups(plan, plan.ip.rows, matrix);
  expect(first.changes).toHaveLength(151);
  expect(plan.ip.rows).toEqual(original);
  saveIP(plan, first.rows, { role: 'admin' }, () => {});
  expect(plan.ip.rows.slice(0, 2)).toEqual(original);
  expect(plan.ip.rows[2].classKeys).toEqual(original.map((r) => r.id));
  expect(plan.ip.assignments).toHaveLength(3);
  expect(plan.ip.rows[3].allClasses).toBe(true);
  expect(planGroups(plan, plan.ip.rows, matrix).changes.every((c) => c.action === 'Keep')).toBe(true);
  const next = planGroups(plan, plan.ip.rows, [[group[0], '2A', ...group.slice(2)]]);
  expect(next.changes.filter((c) => c.action === 'Remove')).toHaveLength(150);
  expect(next.rows[2].id).toBe(first.rows[2].id);
  expect(next.rows[2].classKeys).toEqual([original[1].id]);
  saveIP(plan, next.rows, { role: 'admin' }, () => {});
  expect(plan.ip.rows).toHaveLength(3);
});

test('rejects incomplete, ambiguous and incompatible mappings without mutation', () => {
  const p = fixture(), base = structuredClone(p.ip);
  const parse = (...rows) => planGroups(p, p.ip.rows, rows);
  expect(() => parse()).toThrow(/at least one/);
  expect(() => parse(group, group)).toThrow(/Duplicate subject/);
  for (const [i, value] of [[0, '1A'], [1, '2B'], [1, '1A, 1A'], [1, ''], [2, 'P2'],
    [3, 'FT'], [3, 'Unknown'], [4, 'Lab'], [5, 'Cam'], [5, 'Alex\nAlex'], [6, 'P3']])
    expect(() => parse(group.with(i, value))).toThrow();
  expect(() => parse(whole, whole.with(3, 'EL'))).toThrow(/Multiple subjects/);
  expect(() => parse(group, group.with(3, 'Art').with(4, ''))).toThrow(/Repeat/);
  p.teachers.push({ ...p.teachers[0], id: randomUUID() });
  expect(() => parse(group)).toThrow(/Ambiguous/);
  expect(p.ip).toEqual(base);
});

test('multiple subjects and differing loads follow the same server rules', () => {
  const p = fixture(), [el] = p.subjects;
  const both = planGroups(p, p.ip.rows, [group, group.with(3, 'Art')]);
  saveIP(p, both.rows, { role: 'admin' }, () => {});
  expect(p.ip.assignments).toHaveLength(5);
  p.loads = [{ level: 'P1', [el.id]: '1' }, { level: 'P2', [el.id]: '2' }];
  expect(() => planGroups(p, p.ip.rows, [group])).toThrow(/reference level/);
  const next = planGroups(p, p.ip.rows, [group.with(6, 'P2')]);
  saveIP(p, next.rows, { role: 'admin' }, () => {});
  expect(p.ip.rows.at(-1).referenceLevel).toBe('P2');
  p.loads[1][el.id] = 'n/a';
  expect(() => planGroups(p, p.ip.rows, [group])).toThrow(/unavailable/);
});

test('admin workbook preview stages only and Discard restores the original TGs', async ({ page }) => {
  const plan = fixture();
  plan.ip.rows = planGroups(plan, plan.ip.rows, [whole]).rows;
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Groups').addRows([tgHeaders, group]);
  const file = { name: 'Groups.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await book.xlsx.writeBuffer()) };
  await page.route('**/deploy/tg-test', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('/deploy/tg-test');
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(page.url()).hostname);
  await page.evaluate(async (plan) => {
    const { ip } = await import('/deploy/ip.js');
    const root = document.createElement('main');
    document.body.replaceChildren(root);
    const ctx = { plan, user: { email: 'admin@example.test', role: 'kp' }, online: true, locks: [],
      refreshPending() {}, unlock() {}, status() {}, alert(message) { root.dataset.error = message || ''; },
      mutate() { root.dataset.saved = 'yes'; } };
    const first = ip(root, ctx);
    if (root.textContent.includes('Import TGs')) throw Error('Restricted import offered to non-admin');
    first.destroy();
    root.replaceChildren();
    ctx.user.role = 'admin';
    ip(root, ctx);
  }, plan);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Import TGs').click();
  await page.getByLabel('Teaching groups workbook').setInputFiles(file);
  const dialog = page.getByRole('dialog', { name: 'Import teaching groups' });
  await expect(dialog).toContainText('Add 1 · Update 0 · Remove 1 · Keep 0');
  await expect(page.locator('tbody')).not.toContainText('Mixed');
  const apply = button('Replace TGs in draft');
  await expect(apply).toBeDisabled();
  await button('Close').click();
  await expect(button('Save changes')).toBeDisabled();
  await button('Import TGs').click();
  await page.getByLabel('Teaching groups workbook').setInputFiles(file);
  await dialog.getByRole('checkbox').check();
  await apply.click();
  await expect(page.locator('tbody')).toContainText('Mixed');
  await expect(button('Save changes')).toBeEnabled();
  await expect(page.locator('main')).not.toHaveAttribute('data-saved', 'yes');
  await button('Discard changes').click();
  await expect(page.locator('tbody')).not.toContainText('Mixed');
  await expect(page.locator('tbody')).toContainText('All');
});
