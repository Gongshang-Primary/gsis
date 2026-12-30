import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('Add from Contacts only submits a reviewed, current administrator draft', async ({ page }) => {
  await page.route('https://deploy.test/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://deploy.test/');
  await page.evaluate(async () => {
    const { teachers } = await import('./classes.js');
    const { emptyTeacher } = await import('./teacher-policy.js');
    window.calls = [];
    window.ctx = {
      plan: {id:'draft',revision:1,groups:[],appointments:[],offloads:[],loads:[],classes:[],
        safety:[],subjects:[],specifics:{},ip:{rows:[],assignments:[]},
        teachers:[{...emptyTeacher,id:'one',basicName:'One',ttbName:'One'}]},
      user: {email:'admin@example.test', role:'admin'},
      online:true, locks:[], lock:()=>true, unlock(){}, refreshPending(){}, status(){},
      alert(msg){ throw Error(msg); },
      request: async () => ({contacts:[{id:'two',name:'Two (Art)', basicName:'Two', status:'Active'}]}),
      mutate: (action,body) => window.calls.push({action,body}),
    };
    window.sheet = teachers(document.querySelector('main'), window.ctx);
  });
  const add = page.getByRole('button',{name:'Add from Contacts',exact:true});
  const confirm = page.getByRole('button',{name:'Add to saved draft'});
  const open = async () => {
    await add.click();
    await page.getByLabel('Existing contact').selectOption('two');
    await expect(page.getByRole('dialog').getByLabel('Basic Name')).toHaveValue('Two');
  };
  await open();
  await page.evaluate(()=>window.ctx.plan.revision++);
  await confirm.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('plan or access changed');
  await page.getByRole('button',{name:'Cancel'}).click();
  await open();
  await confirm.click();
  expect(await page.evaluate(()=>window.calls)).toEqual([{
    action:'link-teacher',body:{id:'draft',revision:2,contactId:'two',expectedName:'Two (Art)',
      expectedBasicName:'Two',expectedStatus:'Active',basicName:'Two'},
  }]);
  await page.locator('td[data-row="one"][data-field="notes"] textarea').first().fill('Local change');
  await expect(add).toBeDisabled();
  await page.evaluate(()=>{window.ctx.user.role='power';window.sheet.update();});
  await expect(add).toHaveCount(0);
});
