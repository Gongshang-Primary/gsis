import { reviewDraft } from '../tests/fixtures/deploy.mjs';
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const owner = 'admin@gsps.edu.sg';
const open = async (page, title) => {
  await page.locator('#menu').click();
  await page.locator('nav').getByRole('button', { name: title, exact: true }).click();
  await expect(page.locator('h1')).toHaveText(title);
};
async function personal(page, temporary) {
  await open(page, 'DIY edit');
  const field=temporary ? 'Statutory Name' : 'Preferred Name';
  if (!temporary) await expect(page.getByLabel('Statutory Name',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel(field, { exact: true })).toBeVisible();
  await page.getByLabel(field, { exact: true }).fill('Sam Example');
  const save = page.getByRole('button', { name: temporary ? 'Save to v0.9' : 'Save changes', exact: true });
  await save.click();
  await expect(page.locator('#history')).toHaveText('Up to date');
  await open(page, 'My signature');
  await expect(page.locator('.signature-identity')).toContainText('Sam Example');
  await expect(page.getByRole('button', { name: 'Download PNG' })).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  expect((await download).suggestedFilename()).toEqual('GSiS-signature.png');
  for (const target of ['Microsoft Outlook', 'Gmail']) {
    await page.locator('summary').filter({ hasText: target }).click();
  }
  await expect(page.locator('.contacts-signature img')).toHaveCount(18);
  await expect.poll(() => page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
}
test('latest published Plan, admin email link, own DIY, local guides and PNG', async ({
  page,
  request,
  baseURL,
}) => {
  const post = async (action, body) => {
    const res = await request.post('/deploy/api/' + action, { data: { ...body, expectedActor: owner } });
    expect(res.ok()).toBeTruthy();
    const result = await res.json();
    return action === 'publication-review' ? result : result.plans.at(-1);
  };
  let plan = await post('create', { name: 'Contacts ' + crypto.randomUUID().slice(0, 8) });
  const id = crypto.randomUUID();
  plan = await post('teachers', {
    id: plan.id,
    revision: plan.revision,
    edits: [{ id, added: true, values: { basicName: 'Sam Test', status: 'Active' } }],
  });
  const before = await (await request.get('/contacts/api/bootstrap')).json();
  expect(before.people.some((p) => p.id === id)).toBe(false);
  await post('publish', await reviewDraft(post,plan));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/contacts/');
  await expect(page.locator('#plan')).toHaveText(plan.name);
  await open(page, 'Edit Info');
  await page.getByLabel('Sam Test · GSPS email').fill(owner);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('#history')).toHaveText('Changes saved.');
  await personal(page, false);
  const result = await request.get('/contacts/api/bootstrap');
  const data = await result.json();
  expect(data.people[0].preferredName).toBe('Sam Example');
  expect(data.people[0].statutoryName).toBe('');
  const png=()=>page.locator('.signature-preview canvas').evaluate(c=>c.toDataURL());
  const original=await png();
  const {rows:[self]}=await (await request.get('/contacts/api/diy')).json();
  const saved=await request.post('/contacts/api/save-diy',{headers:{Origin:baseURL},data:{
    expectedActor:owner,requestId:crypto.randomUUID(),
    changes:[{id:self.id,field:'Preferred Name',expected:'Sam Example',value:'New Signature'}],
  }});
  expect(saved.ok(),await saved.text()).toBe(true);
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download PNG'}).click();
  const file=await pending;
  await expect(page.locator('.signature-identity')).toContainText('New Signature');
  const updated=await png();
  expect(updated===original).toBe(false);
  const {readFile}=await import('node:fs/promises');
  const bytes=await readFile(await file.path());
  expect(bytes.toString('base64')===updated.split(',')[1]).toBe(true);
  expect(data.people[0].staffId).toBeUndefined();
  expect(
    (await request.get('/contacts/contacts-guide-gmail-create.png')).headers()['content-type'],
  ).toContain('image/png');
  await open(page, 'Users');
  await expect(page.getByText('2 admins · Minimum 2')).toBeVisible();
});
test('temporary viewer uses legacy same origin session and DIY only, no V2 API', async ({ page }) => {
  const calls = [];
  let statutoryName = '';
  await page.route('https://temp.test/**', (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    if (path.startsWith('/temp/'))
      return route.fulfill({
        path: fileURLToPath(new URL('../public/' + (path.slice(6) || 'contacts.html'), import.meta.url)),
      });
    calls.push(path);
    const respond = (data) => route.fulfill({ json: { ok: true, data } });
    if (path === '/api/session') return respond({ user: { email: owner } });
    if (path === '/api/bootstrap')
      return respond({
        user: { email: owner, roles: ['Teacher'] },
        people: [{ id: 'legacy', name: 'Sam', active: 'Y', emails: { gsps: owner }, statutoryName }],
        groups: [],
      });
    if (path === '/api/deployment')
      return respond({
        available: true,
        assignments: [{ staffId: 'legacy', level: 2, subject: 'EL', groupName: '2B' }],
      });
    if (path === '/api/diy')
      return respond({
        editable: true,
        fields: ['Statutory Name', 'Mobile No'],
        rows: [{ id: 'legacy', values: [statutoryName, ''] }],
      });
    if (path === '/api/save-diy') {
      const body = route.request().postDataJSON();
      expect(body.changes).toEqual([
        { id: 'legacy', field: 'Statutory Name', expected: '', value: 'Sam Example' },
      ]);
      statutoryName = body.changes[0].value;
      return respond({ saved: true });
    }
    return route.abort();
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('https://temp.test/temp/');
  await expect(page.locator('nav button')).toHaveCount(3);
  await personal(page, true);
  await expect(page.locator('.signature-identity')).toContainText('English Language');
  expect(calls.some((path) => path.startsWith('/contacts/'))).toBe(false);
});
