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
test('The saved pull protects edits, compares on mobile and retries one receipt after a lost response',async({page})=>{
  await page.setViewportSize({width:390,height:820});
  await loadTeachers(page);
  await page.addStyleTag({url:'https://deploy.test/base.css'});
  await page.evaluate(()=>{
    window.ctx.request=async (op,body)=>{
      window.calls.push([op,body]);
      return {source:{epoch:'source',revision:17},revision:1,draftOnly:0,unlinked:1,rows:[
        {id:'Alpha',name:'Alpha',sourceName:'Alpha',preferred:'Token',incoming:'Other',conflict:true,removes:true,
          fields:[{key:'status',choice:'',saved:'Deploy',incoming:'Inactive'}]},
        {id:'Beta',name:'Beta',sourceName:'Beta',preferred:'',incoming:'',fields:[]}
      ]};
    };
    window.ctx.mutate=async (op,body)=>{
      window.calls.push([op,body]);
      if(window.calls.length===2) throw Error('Reply lost');
      return {pullReceipt:{plan:'plan',matched:2,source:17,revision:2,saved:Date.now()}};
    };
    window.ctx.status=msg=>window.notice=msg;
  });
  const pull=page.getByRole('button',{name:'Pull latest Contacts'});
  await pull.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Latest revision 17');
  await expect(dialog).toContainText('2 matched');
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);
  const save=dialog.getByRole('button',{name:'Save pull to draft'});
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Choose');
  await dialog.getByLabel('Alpha · Status').selectOption('contacts');
  await expect(dialog).toContainText('clear affected assignments');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('preferred name');
  await dialog.getByRole('checkbox').check();
  await dialog.getByLabel('Alpha · Preferred Name').fill('Chosen');
  page.once('dialog',d=>d.dismiss());
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('retained');
  page.once('dialog',d=>d.accept());
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Reply lost');
  await expect(dialog.getByLabel('Alpha · Preferred Name')).toBeDisabled();
  await dialog.getByRole('button',{name:'Retry save'}).click();
  await expect(dialog).toHaveCount(0);
  const [review,first,replay]=await page.evaluate(()=>window.calls);
  expect(review).toEqual(['contact-pull-review',{id:'plan',revision:1}]);
  expect(first).toEqual(replay);
  expect(first[1].decisions[0].preferred).toEqual('Chosen');
  expect(first[1].clearAssignmentsRevision).toEqual(1);
  expect(await page.evaluate(()=>window.notice)).toContain('revision 17');
});

test('Only an administrator with a saved draft can start a complete pull',async({page})=>{
  await loadTeachers(page);
  const pull=page.getByRole('button',{name:'Pull latest Contacts'});
  await expect(pull).toBeEnabled();
  await page.locator('td[data-row="Alpha"][data-field="basicName"] textarea').first().fill('Local edit');
  await expect(pull).toBeDisabled();
  await page.evaluate(()=>{window.ctx.user.role='power'; window.sheetView.update();});
  await expect(pull).toHaveCount(0);
});
test('The admin sees a promotion, preferred name history and the new teacher before saving',async({page})=>{
  await loadTeachers(page);
  await page.evaluate(()=>{
    window.ctx.request=async()=>({source:{epoch:'source',revision:3},revision:1,draftOnly:1,unlinked:0,rows:[
      {id:'Alpha',name:'Alpha',sourceName:'Alpha',preferred:'New',previous:'Earlier',incoming:'New',
        fields:[{key:'appointmentId',saved:'SH',incoming:'HOD',manual:false,choice:''}]},
      {id:'Beta',name:'Beta',sourceName:'Beta',preferred:'',incoming:'',newTeacher:true,fields:[]}
    ]});
    window.ctx.mutate=async(op,body)=>{
      window.calls.push([op,body]);
      return {pullReceipt:{plan:'plan',source:3,revision:2,matched:1,draftOnly:1,saved:Date.now()}};
    };
  });
  await page.getByRole('button',{name:'Pull latest Contacts'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('1 matched');
  await expect(dialog).toContainText('1 only in draft');
  await expect(dialog).toContainText('Previous preferred name · Earlier');
  const select=dialog.getByLabel('Alpha · Appointment');
  await expect(select).toContainText('Keep draft · SH');
  await expect(select).toContainText('Use Contacts · HOD');
  await select.selectOption('contacts');
  await dialog.getByLabel('Beta · Preferred Name').fill('New teacher');
  await dialog.getByRole('button',{name:'Save pull to draft'}).click();
  await expect(dialog).toHaveCount(0);
  const [[op,{decisions}]]=await page.evaluate(()=>window.calls);
  expect(op).toBe('pull-contacts');
  expect(decisions[0].fields).toEqual({appointmentId:'contacts'});
  expect(decisions[1].preferred).toBe('New teacher');
});
