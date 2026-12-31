import { test, expect } from '@playwright/test';
import { alias } from '../public/ui.js';

test('capitalise each word in school aliases', () => {
  expect(alias('ngiam.song.wee@gsps.edu.sg')).toBe('Ngiam Song Wee');
  expect(alias('CLEO.TAN@gsps.edu.sg')).toBe('Cleo Tan');
});

test('admin manages users without a selected plan', async ({ page }) => {
  await page.goto('/deploy');
  await expect(page.locator('#account')).toContainText('Admin');
  await expect(page.getByText('Review Contacts')).toHaveCount(0);
  await page.locator('#menu').click();
  await page.locator('nav').getByText('Audit', { exact: true }).click();
  await page.locator('nav').getByText('Users', { exact: true }).click();
  await expect(page.locator('#page')).toContainText('Assigned Users can read all Deploy plans');
  const table = page.locator('table').first();
  await expect(table.getByRole('button', { name: 'Delete', exact: true }).first()).toBeDisabled();
  await page.getByRole('button', { name: 'Add users' }).click();
  await expect(page.locator('dialog[open]')).toContainText('A school email alone does not grant access');
  await page.getByLabel('Email addresses').fill('SAMPLE.Person@gsps.edu.sg;another@gsps.edu.sg');
  await page.locator('dialog[open] select').selectOption('admin');
  await page.locator('dialog[open]').getByRole('button', { name: 'Add users' }).click();
  await expect(table.getByText('Sample Person', { exact: true })).toBeVisible();
  const row = table.locator('tr').filter({ hasText: 'Sample Person' });
  await row.getByText('Delete').click();
  await page.getByText('Confirm removal').click();
  await expect(row).toHaveCount(0);
  await expect(table.getByText('another@gsps.edu.sg')).toBeVisible();
});

test('assigned Deploy User reads the publication without editor tools or live locks', async ({ page }) => {
  const user = { email: 'reader@gsps.edu.sg', role: 'user' };
  const published = { id: 'published', name: 'Term 2', revision: 4 };
  const reports = [
    { title: 'Teachers', headers: ['TTb Name', 'Maths'], rows: [['Alex', '1A']] },
    { title: 'Safety Duties', headers: ['Duty', 'Mon'], rows: [['Gate', 'Kim']] },
  ];
  const plans = [{ ...published, name:'Working draft' }];
  const access = {revision:1, members:[user], history:[]};
  const writes = [];
  const sockets = [];
  page.on('request', (r) => { if (r.method() === 'POST') writes.push(r.url()); });
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await page.route('**/deploy/api/state', (route) =>
    route.fulfill({ json: { user, access, published: plans.length ? published : null, publishedReports:reports, plans } }),
  );
  await page.route('**/v2/api/session*', (route) => route.fulfill({ json: { enabled: true, ...user } }));
  await page.goto('/deploy/');
  await expect(page.locator('h1')).toHaveText('Published plan · Read only');
  await expect(page.locator('#plan')).toHaveText('Term 2');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#page input, #page textarea')).toHaveCount(0);
  await expect(page.locator('tbody')).toContainText('Alex');
  await page.getByLabel('Published report').selectOption('Safety Duties');
  await expect(page.locator('tbody')).toContainText('Kim');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect(page.locator('#connection')).toHaveText('Read only');
  plans.length = 0;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No published plan is available.')).toBeVisible();
  await expect(page.locator('table')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(sockets).toEqual([]);
});

test('Assigned reader opens every Deploy route without write tools or locks', async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Isolated local Worker only');
  const admin='admin@gsps.edu.sg';
  const response=await page.request.post('/deploy/api/create',{data:{
    expectedActor:admin,name:'Reader '+Date.now(),note:'Saved draft note'
  }});
  expect(response.ok()).toBe(true);
  const state=await response.json();
  const plan=state.plans.at(-1);
  state.plans=[plan];
  state.user={email:'reader@gsps.edu.sg',role:'user'};
  state.access.members.push(state.user);
  state.published=null;
  state.publishedReports=[];
  state.palPlans=[{id:'different-plan',name:'Other grant'}];
  const errors=[], writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('websocket',s=>writes.push(s.url()));
  await page.route('**/deploy/api/**',route=>{
    if(route.request().method()==='GET' && route.request().url().endsWith('/state')) return route.fulfill({json:state});
    writes.push(route.request().url());
    return route.abort();
  });
  await page.route('**/v2/api/session*',r=>r.fulfill({json:{enabled:true,...state.user}}));
  await page.goto('/deploy/');
  await expect(page.locator('#connection')).toHaveText('Read only');
  const menu=page.locator('#drawer nav button[data-page]');
  const routes=await menu.evaluateAll(nodes=>nodes.map(n=>n.dataset.page));
  expect(routes).toEqual(expect.arrayContaining(['Plans','Teachers','Users','IP','PAL','Plan history','Safety Duties','Subject Specifics']));
  for(const key of routes) {
    await page.locator('#menu').click();
    await menu.evaluateAll((nodes,key)=>nodes.find(n=>n.dataset.page===key).click(),key);
    await expect(page.locator('#page > *').first(),key).toBeAttached();
    if(key==='Plans') await expect(page.locator('#page')).toContainText('Saved draft note');
    if(key==='Users') await expect(page.locator('#page')).toContainText(state.user.email);
    await expect(page.locator('#page').getByRole('button',{name:/^(Add users|Change role|Delete|Import Excel|Save changes|Publish|New plan|Duplicate|Add row)$/})).toHaveCount(0);
    await expect(page.locator('#page').getByRole('button',{name:'Edit PAL',exact:true})).toHaveCount(key==='Published plan'?1:0);
    expect(errors,key).toEqual([]);
  }
  expect(writes).toEqual([]);
});

test('Power Users can inspect access history without membership actions', async ({page})=>{
  const user={email:'power@gsps.edu.sg',role:'power'};
  const access={revision:1,members:[user],history:[{at:Date.now(),actor:'admin@gsps.edu.sg',email:user.email,after:'power'}]};
  await page.route('**/deploy/api/state',r=>r.fulfill({json:{user,access,plans:[]}}));
  await page.route('**/v2/api/session*',r=>r.fulfill({json:{enabled:true,...user}}));
  await page.goto('/deploy/');
  await page.locator('#menu').click();
  await page.locator('nav').getByText('Audit',{exact:true}).click();
  await page.locator('nav').getByText('Users',{exact:true}).click();
  await expect(page.getByRole('heading',{name:'Access history'})).toBeVisible();
  await expect(page.locator('#page table').last()).toContainText(user.email);
  await expect(page.locator('#page').getByRole('button',{name:/Add users|Change role|Delete|Import Excel/})).toHaveCount(0);
});

test('After a delegated PAL save the reader sees the current switch and plan revision without a reload', async ({page}) => {
  const user = {email:'reader@gsps.edu.sg',role:'user'};
  const draft = {id:'draft',name:'Working draft',revision:1,palFormTeachers:true};
  const state = {user,plans:[draft],palPlans:[{...draft,cells:[],staff:[]}],
    palAccess:{draft:{editors:[user.email],canEdit:true}},published:null,publishedReports:[]};
  const writes=[];
  await page.route('**/deploy/api/**',route=>{
    const request=route.request();
    if (request.method()==='POST') {
      writes.push(new URL(request.url()).pathname);
      for (const p of [draft,state.palPlans[0]]) {
        p.palFormTeachers=request.postDataJSON().enabled;
        p.revision++;
      }
    }
    return route.fulfill({json:state});
  });
  await page.route('**/v2/api/session*',r=>r.fulfill({json:{enabled:true,...user}}));
  await page.goto('/deploy/');
  const open = async key => {
    await page.locator('#menu').click();
    await page.locator('#drawer nav button[data-page="'+key+'"]').evaluate(b=>b.click());
  };
  await open('PAL');
  await expect(page.locator('#page')).toContainText('PAL · Yes');
  await page.getByRole('button',{name:'Edit PAL'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('switch').uncheck();
  await expect(dialog).toContainText('Saved to the draft.');
  await dialog.getByRole('button',{name:'Close'}).click();
  await expect(page.locator('#page')).toContainText('PAL · No');
  await open('Plans');
  await expect(page.locator('td[data-field="revision"]')).toHaveText('2');
  expect(writes).toEqual(['/deploy/api/pal']);
});
