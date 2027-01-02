import { test, expect } from '@playwright/test';

test('Checks uses the saved revision and the same confirmation and blockers as Plans', async ({ page }) => {
  await page.route('**/deploy/', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('/deploy/');
  await page.evaluate(async () => {
    const { checks } = await import('/deploy/checks.js');
    const plan = {
      id: 'draft', name: 'Test plan', revision: 2, teachers: [], safety: [], classes: [],
      subjects: [], loads: [], groups: [], appointments: [], plts: [], offloads: [],
    };
    window.calls = [];
    window.ctx = {
      plan, user: { role: 'power', email: 'test@gsps.edu.sg' }, online: false,
      state: { published: null },
      request: async () => ({contactsRevision:7,venueReview:{token:crypto.randomUUID(),count:0,added:0,changed:0,retired:0}}),
      mutate: (...args) => window.calls.push(args),
      status() {},
    };
    window.checksView = checks(document.querySelector('main'), window.ctx);
  });
  const publish = page.locator('main').getByRole('button', { name: 'Publish', exact: true });
  await expect(publish).toBeDisabled();
  await page.evaluate(() => {
    window.ctx.online = true;
    window.checksView.update();
  });
  await publish.click();
  const dialog = page.getByRole('dialog', { name: 'Publish · Test plan' });
  await expect(dialog).toContainText('Unsaved edits are excluded');
  await expect(dialog).toContainText('Warnings allow publication');
  await expect(dialog).toContainText('Contacts revision 7 at review');
  await dialog.getByRole('button', { name:'Cancel', exact:true }).click();
  expect(await page.evaluate(() => window.calls)).toEqual([]);
  await publish.click();
  const confirm = dialog.getByRole('button', { name: 'Publish', exact: true });
  await confirm.click();
  expect(await page.evaluate(() => window.calls)).toEqual([
    ['publish', { id: 'draft', revision: 2, operationId: expect.any(String),
      venueReview: expect.objectContaining({count:0, token:expect.any(String)}) }],
  ]);
  await page.evaluate(() => {
    window.ctx.state.published = { id: 'draft', revision: 2 };
    window.checksView.update();
  });
  await expect(publish).toBeDisabled();
  await page.evaluate(() => {
    const safety = ['Gate', 'Hall'].map((id) => ({
      id, name: id, days: [0], teachers: { 0: 'teacher' }, start: '07:00', end: '07:30',
    }));
    window.ctx.plan = { ...window.ctx.plan, revision: 3, safety };
    window.checksView.update();
  });
  await publish.click();
  await expect(dialog).toContainText('Resolve overlapping safety duties before publication');
  await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(() => window.calls.length)).toBe(1);
  await dialog.getByText('Close', { exact: true }).click();
  await page.evaluate(() => {
    window.ctx.user.role = 'user';
    window.ctx.plan = { ...window.ctx.plan, revision: 4, safety: [] };
    window.checksView.update();
  });
  await expect(publish).toHaveCount(0);
});

test('Review checks publishes the selected saved revision through the local Worker', async ({ page }) => {
  const state = () => page.request.get('/deploy/api/state');
  const before = await state();
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(new URL(before.url()).hostname);
  const { user } = await before.json();
  const name = 'Check ' + crypto.randomUUID().slice(0, 8);
  const created = await page.request.post('/deploy/api/create', { data: { name, expectedActor: user.email } });
  expect(created.ok()).toBeTruthy();
  const plan = (await created.json()).plans.find((item) => item.name === name);
  await page.goto('/deploy/');
  const row = page.locator('tbody tr').filter({ hasText: name });
  const publish = (root) => root.getByRole('button', { name: 'Publish', exact: true });
  await publish(row).click();
  const dialog = page.getByRole('dialog', { name: 'Publish · ' + name });
  await dialog.getByRole('button', { name: 'Review checks' }).click();
  await expect(page.getByRole('heading', { name: 'Checks', exact: true })).toBeVisible();
  await publish(page).click();
  await publish(dialog).click();
  await expect(dialog).toBeHidden();
  await expect(publish(page)).toBeDisabled();
  const { published } = await (await state()).json();
  expect(published).toMatchObject({ id: plan.id, name, revision: plan.revision + 1 });
});
for (const label of ['Publish','Republish']) {
  test(label + ' requires an acknowledged room review on a phone and recovers from an unavailable review',async ({page})=>{
    await page.setViewportSize({width:360,height:760});
    await page.route('**/deploy/',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><main></main>'}));
    await page.goto('/deploy/');
    await page.evaluate(async name=>{
      const {confirmPublication}=await import('/deploy/publication.js');
      const {modal}=await import('/deploy/ui.js');
      const m=modal(name);
      let attempt=0;
      window.calls=[];
      const ctx={
        request:async action=>{
          if(action!=='publication-review' || !attempt++) throw Error('Review unavailable');
          return {contactsRevision:14,venueReview:{token:crypto.randomUUID(),count:3,pending:1,removed:2,added:1,retired:2,changed:1}};
        },
        mutate:(...args)=>window.calls.push(args),status(){},
      };
      confirmPublication(m,ctx,name,name==='Publish'?{id:'test',revision:1}:{edition:2},'Published');
      m.show();
    },label);
    const modal=page.getByRole('dialog');
    const submit=modal.getByRole('button',{name:label,exact:true});
    await expect(submit).toBeDisabled();
    await modal.getByRole('button',{name:'Retry review'}).click();
    await expect(modal).toContainText('2 confirmed · 1 pending approval');
    await expect(submit).toBeDisabled();
    const agree=modal.getByRole('checkbox',{name:'Cancel 3 bookings when I publish'});
    await agree.check();
    await expect(submit).toBeEnabled();
    await agree.uncheck();
    await expect(submit).toBeDisabled();
    await agree.check();
    await submit.click();
    await expect(modal).toBeHidden();
    expect(await page.evaluate(()=>window.calls)).toEqual([
      [label.toLowerCase(),expect.objectContaining({venueReview:expect.objectContaining({count:3,acknowledged:true})})],
    ]);
  });
}
