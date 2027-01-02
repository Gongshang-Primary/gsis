import {test,expect} from '@playwright/test';

test('The local Worker links an inactive contact to only the new STAPLER date',async({page,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  const date='2099-10-21';
  await page.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await page.goto('/v2/roster/?date='+date);
  await click('Shared STAPLER');
  await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
  await page.getByLabel('Suspension date',{exact:true}).fill(date);
  await click('Create blank standalone plan');
  const setup=page.getByRole('dialog',{name:'Create blank standalone plan'});
  const blank=setup.getByLabel('Start without school teachers');
  if(await blank.isEnabled()) await blank.check();
  await setup.getByLabel('Plan name').fill('Synthetic support review');
  await setup.getByRole('button',{name:'Create plan'}).click();
  const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
  const press=name=>frame.getByRole('button',{name,exact:true}).click();
  await press('Add teacher');
  await press('Add new teacher…');
  const d=page.getByRole('dialog',{name:'Create inactive teacher'});
  await d.getByLabel('Basic name').fill('Synthetic accompanist');
  await d.getByLabel('Mobile number').fill('8912 6053');
  await d.getByLabel('Employment modifier').fill('Music');
  const saved=page.waitForResponse(res=>res.url().endsWith('/roster/api/stapler') &&
    res.request().postDataJSON().action==='configure');
  await d.getByRole('button',{name:'Create inactive teacher'}).click();
  const response=await saved;
  expect(response.status()).toBe(200);
  expect(await response.text()).not.toMatch(/8912\s*6053/);
  await expect(frame.locator('[data-pane=teacher]')).toContainText('Synthetic accompanist (Music)');
  await press('Suspension dates');
  await expect(page.locator('.stapler-dates')).toContainText('Synthetic support review');
});
