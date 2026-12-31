import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://pal.test/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://pal.test/');
});

const button = (root, name) => root.getByRole('button', { name, exact: true });

test('Only Admins manage the searchable plan list. Power Users follow live access changes', async ({ page }) => {
  await page.evaluate(async () => {
    const { pal } = await import('./pal.js');
    const access = { editors: [], pending: [{name:'Third',email:'',reason:'Verify the GSPS email in Contacts.'}],
      blocked: [], revision: 2, seeded: true };
    const state = { access: { members: [{ email: 'test.reader@gsps.edu.sg', role: 'user' }], revision: 8 },
      palAccess: { plan: access } };
    const ctx = {
      state, online: true, user: { role: 'admin' }, plan: { id: 'plan', name: 'First', revision: 1 },
      status() {}, alert(message) { throw new Error(message); },
      async mutate(op, data) {
        window.last = { op, ...data };
        access.editors = data.enabled ? [data.email] : [];
        access.revision++;
      },
    };
    const root = document.querySelector('main');
    const view = pal(root, ctx);
    window.power = () => {
      view.destroy();
      ctx.user.role = 'power';
      state.palAccess = {};
      const power = pal(root, ctx);
      window.grant = () => { state.palAccess.plan = {canEdit:true}; power.update(); };
    };
  });
  await expect(page.getByText(/Only Admins and the users listed below/)).toBeVisible();
  await expect(page.getByText('Pending · Third')).toHaveCount(0);
  await expect(page.getByRole('region',{name:'PAL editors'})).toContainText('Only Admins have access.');
  await page.getByLabel('Select a Deploy user').click();
  await page.getByRole('combobox', {name:'Search staff'}).fill('rea');
  await page.getByRole('listbox', {name:'Staff matches'}).getByRole('option', { name: /Test Reader/ }).click();
  await button(page,'Add editor').click();
  expect(await page.evaluate(() => window.last)).toEqual({
    op:'pal-access', id:'plan', revision:1, membersRevision:8, accessRevision:2,
    email:'test.reader@gsps.edu.sg', enabled:true,
  });
  await button(page,'Remove test.reader@gsps.edu.sg').click();
  await expect(button(page,'Remove test.reader@gsps.edu.sg')).toHaveCount(0);
  await page.evaluate(() => window.power());
  await expect(page.getByRole('switch')).toBeDisabled();
  await expect(button(page,'Add editor')).toHaveCount(0);
  await page.evaluate(() => window.grant());
  await expect(page.getByRole('switch')).toBeEnabled();
});

test('A listed User can leave a PAL class empty, assign manually, and restore automatic FTs', async ({page}) => {
  await page.evaluate(async () => {
    const { palReader } = await import('./pal.js');
    const { publishedView } = await import('./published-view.js');
    const root = document.querySelector('main');
    publishedView(root);
    const cell = {rowId:'P1:Red',subjectId:'pal',label:'1R',manual:[],automatic:['one'],canOverride:true,override:false};
    const plan = { id:'draft',revision:1,name:'Draft',palFormTeachers:true,
      staff:[{id:'one',name:'Alex'},{id:'two',name:'Robin'}],cells:[cell] };
    const user = {role:'user',email:'reader@gsps.edu.sg'};
    const state = {user,palPlans:[plan]};
    window.calls = [];
    palReader(root, { user,state,async request(op,data) {
      if (op === 'state') return state;
      window.calls.push({op,...data});
      if (op === 'pal') plan.palFormTeachers = data.enabled;
      else {
        const [change] = data.changes;
        cell.override = change.override;
        cell.manual = change.teachers;
      }
      cell.automatic = !cell.override && plan.palFormTeachers ? ['one'] : [];
      plan.revision++;
      return state;
    }});
  });
  await button(page,'Edit PAL').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Alex (FT)')).toBeVisible();
  await button(dialog,'Override FTs').click();
  await expect(dialog.getByText('Alex (FT)')).toHaveCount(0);
  await dialog.getByLabel('Select a teacher').selectOption('two');
  await button(dialog,'Add teacher').click();
  await expect(button(dialog,'Remove Robin')).toBeVisible();
  await button(dialog,'Reset to auto').click();
  await expect(dialog.getByText('Alex (FT)')).toBeVisible();
  await dialog.getByRole('switch').uncheck();
  const calls = await page.evaluate(() => window.calls);
  expect(calls[0]).toEqual({op:'pal-cells',id:'draft',revision:1,
    changes:[{rowId:'P1:Red',subjectId:'pal',teachers:[],override:true}]});
  expect(calls[1].changes[0].teachers).toEqual(['two']);
  expect(calls[2].changes[0].override).toBe(false);
  expect(calls[3]).toEqual({op:'pal',id:'draft',revision:4,enabled:false});
});

test('A failed PAL save or refresh clears the old draft until a successful fresh read', async ({page}) => {
  await page.evaluate(async () => {
    const {palReader} = await import('./pal.js');
    const {publishedView} = await import('./published-view.js');
    const root = document.querySelector('main');
    publishedView(root);
    const user = {role:'user', email:'reader@gsps.edu.sg'};
    const state = {user, palPlans:[{ id:'draft', revision:1, name:'Draft', palFormTeachers:true,
      staff:[{id:'one',name:'Example teacher'}], cells:[{rowId:'P1:a',subjectId:'pal',label:'1A',
        manual:[],automatic:['one'],canOverride:true,override:false}] }]};
    window.changes = 0;
    window.canRead = true;
    palReader(root, {user, state, async request(op) {
      if (op !== 'state') {
        window.changes++;
        throw Error('Access withdrawn.');
      }
      if (!window.canRead) throw Error('Failed to read.');
      return state;
    }});
  });
  await button(page, 'Edit PAL').click();
  const dialog = page.getByRole('dialog');
  const staff = dialog.getByText('Example teacher (FT)', {exact:true});
  await expect(staff).toBeVisible();
  await dialog.getByRole('switch').click();
  await expect(dialog.getByRole('alert')).toContainText('Access withdrawn.');
  await expect(staff).toHaveCount(0);
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await button(dialog, 'Refresh PAL').click();
  await expect(staff).toBeVisible();
  await page.evaluate(() => { window.canRead = false; });
  await button(dialog, 'Refresh PAL').click();
  await expect(dialog.getByRole('alert')).toContainText('Failed to read.');
  await expect(staff).toHaveCount(0);
  await expect(dialog.locator('select')).toHaveCount(0);
  expect(await page.evaluate(() => window.changes)).toBe(1);
});

test('IP readers see effective PAL teachers, exclusions and teaching group details without edit controls', async ({page}) => {
  await page.evaluate(async () => {
    const {readerPages} = await import('./deploy-reader.js');
    const root = document.querySelector('main');
    const plan = {
      id:'draft', palFormTeachers:true, venues:[],
      teachers:[{id:'first',ttbName:'First'},{id:'second',ttbName:'Second'}],
      subjects:[{id:'ft',short:'FT'},{id:'pal',short:'PAL'},{id:'art',short:'Art'}],
      types:[{id:'ft',mode:'class'},{id:'pal',mode:'class'},{id:'art',mode:'both'}],
      exclusions:[{teacherId:'first',P1:true}],
      classes:[{id:'a',short:'A',levels:['','',null,null,null,null]}],
      loads:[{level:'P1',art:'3'},{level:'P2'}],
      ip:{rows:[
        {id:'P1:a',level:'P1',classId:'a',teachers:{ft:['first','second'],pal:['second']}},
        {id:'P2:a',level:'P2',classId:'a',teachers:{ft:['first']},palOverrides:['pal']},
        {id:'tg',name:'Workshop',subjectId:'art',classKeys:['P1:a'],levels:['P1'],teachers:{art:['first']}},
      ]},
    };
    let view;
    window.showPlan = enabled => {
      view?.destroy();
      root.replaceChildren();
      plan.palFormTeachers = enabled;
      view = readerPages.IP(root, {plan,state:{}});
    };
    window.showPlan(true);
  });
  const pal = page.locator('td[data-row="P1:a"][data-field="pal"]');
  await expect(pal).toContainText('First (FT)');
  await expect(pal).toContainText('P1');
  await expect(pal).toContainText('Second');
  expect((await pal.textContent()).match(/Second/g)).toHaveLength(1);
  await expect(page.locator('td[data-row="P2:a"][data-field="pal"]')).toHaveText('[Manual only]');
  await expect(page.locator('td[data-row="tg"][data-field="name"]')).toContainText('1A · Art · 3 / week');
  await expect(page.locator('td[data-row="tg"][data-field="art"]')).toContainText('P1');
  await page.evaluate(() => window.showPlan(false));
  await expect(pal).toHaveText('Second');
  await expect(page.locator('td button, td input')).toHaveCount(0);
});
