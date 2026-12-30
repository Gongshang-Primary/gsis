import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function boot(page, sheet) {
  await page.route('https://deploy.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<link rel="stylesheet" href="/base.css"><main></main>',
    });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://deploy.test/');
  await page.evaluate(async (sheet) => {
    const { emptyTeacher } = await import('./teacher-policy.js');
    const teachers = ['Amanda', 'Brendan', 'Clara'].map((name, i) => ({
      ...emptyTeacher, id: 'teacher' + i, basicName: name, ttbName: name,
    }));
    teachers[2].status = 'Inactive';
    const plan = {
      id: 'plan', name: 'Test', revision: 1, teachers, groups: [], appointments: [],
      subjects: [], classes: [], exclusions: [], span: {},
      spanContacts: [{ id: 'leader', name: 'Daphne', leader: true, role: 'Principal' }],
      safety: [{
        id: 'gate', name: 'Gate', category: 'Before School', start: '07:00',
        end: '07:30', days: [0], teachers: {}, description: '',
      }],
    };
    const ctx = {
      plan, online: true, locks: [], user: { email: 'planner@example.test', role: 'admin' },
      lock(row, field) { window.held = [row, field]; return true; },
      unlock() { window.held = null; },
      status() {}, refreshPending() {}, alert(message) { if (message) throw Error(message); },
    };
    const root = document.querySelector('main');
    if (sheet === 'contacts') {
      const { chooseContact } = await import('./teacher-contacts.js');
      chooseContact(teachers.map((t) => ({ ...t, name: t.ttbName })), (result) => { window.link = result; });
    } else {
      const module = await import('./' + (sheet === 'exclusions' ? 'classes' : sheet) + '.js');
      module[sheet](root, ctx);
    }
  }, sheet);
}

async function search(page, label, text) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('combobox', { name: 'Search staff' }).fill(text);
}

test('Safety keeps the slot lock while searching, filters eligibility and records the chosen ID', async ({ page }) => {
  await boot(page, 'safety');
  const label = 'Mon Gate 0700–0730';
  await search(page, label, 'lar');
  await expect(page.getByRole('listbox').getByRole('option', { name: 'Clara' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Search staff' }).fill('END');
  expect(await page.evaluate(() => window.held)).toEqual(['gate', 'safety0']);
  await page.getByRole('listbox').getByRole('option', { name: 'Brendan' }).click();
  await expect(page.getByLabel(label)).toHaveValue('teacher1');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  expect(await page.evaluate(() => window.held)).toBeNull();
});

test('Exclusions stages only the chosen teacher, never the search text', async ({ page }) => {
  await boot(page, 'exclusions');
  await page.getByRole('button', { name: 'Add row' }).click();
  const label = 'Teacher for row 1';
  await search(page, label, 'man');
  await expect(page.getByLabel(label)).toHaveValue('');
  expect(await page.evaluate(() => window.held?.[1])).toBe('teacherId');
  await page.getByRole('listbox').getByRole('option', { name: 'Amanda' }).click();
  await expect(page.getByLabel(label)).toHaveValue('teacher0');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
});

test('Reporting officer search is limited to eligible officers', async ({ page }) => {
  await boot(page, 'span');
  await page.locator('.span-pool .span-person').filter({ hasText: 'Amanda' }).click();
  await search(page, 'Reporting officer', 'aph');
  await page.getByRole('listbox').getByRole('option', { name: 'Daphne' }).click();
  await expect(page.getByLabel('Reporting officer')).toHaveValue('leader');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('.span-card[data-id="leader"] .span-person[data-id="teacher0"]')).toBeVisible();
});

test('Contacts search fills the linked Basic Name without submitting the dialog', async ({ page }) => {
  await boot(page, 'contacts');
  await search(page, 'Existing contact', 'end');
  await page.getByRole('listbox').getByRole('option', { name: /Brendan/ }).click();
  await expect(page.getByLabel('Basic Name')).toHaveValue('Brendan');
  expect(await page.evaluate(() => window.link)).toBeUndefined();
  await page.getByRole('button', { name: 'Add to saved draft' }).click();
  expect(await page.evaluate(() => window.link.contactId)).toBe('teacher1');
});
