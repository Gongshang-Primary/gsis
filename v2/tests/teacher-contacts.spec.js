import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function loadTeachers(page) {
  await page.route('https://deploy.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://deploy.test/');
  await page.evaluate(async () => {
    const { teachers } = await import('./classes.js');
    const { emptyTeacher } = await import('./teacher-policy.js');
    window.calls = [];
    const plan = {
      id: 'plan', revision: 1, groups: [], appointments: [], offloads: [], loads: [],
      classes: [], safety: [], subjects: [], specifics: {}, ip: { rows: [], assignments: [] },
      teachers: ['Alpha', 'Beta'].map((name) => ({ ...emptyTeacher, id: name, basicName: name, ttbName: name })),
    };
    window.ctx = {
      plan, user: { email: 'admin@example.test', role: 'admin' },
      online: true, locks: [], lock: () => true, unlock() {}, refreshPending() {}, status() {},
      alert: (msg) => { throw Error(msg); },
      mutate: (op) => window.calls.push(op),
      request: async (op, body) => {
        window.calls.push([op, body]);
        return { rows: [
          { id: 'Alpha', status: 'Inactive', basicName: 'New name' },
          { id: 'Beta', status: 'Active', basicName: 'Another name' },
        ] };
      },
    };
    window.sheetView = teachers(document.querySelector('main'), window.ctx);
  });
}

test('Teachers refresh stages selected changes with undo, no save and no publication', async ({ page }) => {
  await loadTeachers(page);
  const field = (id, key) => page.locator('td[data-row="' + id + '"][data-field="' + key + '"] :is(textarea,select)').first();
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await field('Alpha', 'basicName').fill('Draft name');
  await field('Alpha', 'notes').fill('Keep this');
  await click('Refresh from Contacts');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await expect(dialog).not.toContainText('New name');
  await click('Clear selection');
  await dialog.getByRole('checkbox', { name: /Beta · Basic Name/ }).check();
  await click('Apply to draft');
  await expect(field('Beta', 'basicName')).toHaveValue('Another name');
  await expect(field('Beta', 'status')).toHaveValue('Deploy');
  await click('Undo');
  await expect(field('Beta', 'basicName')).toHaveValue('Beta');
  await expect(field('Alpha', 'basicName')).toHaveValue('Draft name');
  await expect(field('Alpha', 'notes')).toHaveValue('Keep this');
  expect(await page.evaluate(() => window.calls)).toEqual([
    ['refresh-contacts', { planId: 'plan', expectedActor: 'admin@example.test' }],
  ]);
  await click('Refresh from Contacts');
  await page.evaluate(() => window.ctx.plan.revision++);
  await click('Apply to draft');
  await expect(dialog.getByRole('alert')).toContainText('plan or access changed');
  await click('Cancel');
  await expect(field('Alpha', 'status')).toHaveValue('Deploy');
  await page.evaluate(() => {
    window.ctx.user.role = 'power';
    window.sheetView.update();
  });
  await expect(page.getByRole('button', { name: 'Refresh from Contacts' })).toHaveCount(0);
});
for (const keep of [false,true]) test('Teachers review a simultaneous name change and '+
  (keep ? 'keep the draft' : 'use the saved name'),async ({page})=>{
  await loadTeachers(page);
  const field=key=>page.locator('td[data-row="Alpha"][data-field="'+key+'"] textarea').first();
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await field('basicName').fill('My name');
  await field('notes').fill('My notes');
  await field('notes').blur();
  const save=page.getByRole('button',{name:'Save changes',exact:true});
  await expect(save).toBeEnabled();
  await page.evaluate(()=>{
    window.ctx.mutate=(op,body)=>window.calls.push({op,body});
    const p=window.ctx.plan;
    p.revision++;
    Object.assign(p.teachers[0],{basicName:'Saved name',ttbName:'Saved name'});
    window.sheetView.update();
  });
  const review=page.getByRole('region',{name:'Review teacher changes'});
  await expect(review).toContainText('Saved · Saved name');
  await expect(review).toContainText('Mine · My name');
  await expect(save).toBeDisabled();
  await click(keep?'Keep mine':'Use saved');
  await expect(review).toHaveCount(0);
  await expect(field('basicName')).toHaveValue(keep?'My name':'Saved name');
  await expect(field('notes')).toHaveValue('My notes');
  await save.click();
  const [{op,body}]=await page.evaluate(()=>window.calls);
  expect(op).toBe('teachers');
  expect(body.revision).toBe(2);
  expect(body.edits).toEqual([{
    id:'Alpha',added:false,
    original:{notes:'',...(keep?{basicName:'Saved name'}:{})},
    values:{notes:'My notes',...(keep?{basicName:'My name'}:{})},
  }]);
});
