import {test,expect} from '@playwright/test';

for (const convert of [false,true]) test('The local Worker links an inactive contact to only the new STAPLER date · '+(convert?'convert guest':'new'),async({page,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  const date=convert?'2099-10-22':'2099-10-21';
  const name=convert?'Synthetic musician':'Synthetic accompanist';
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
  if (convert) {
    await press('Add teacher');
    await frame.locator('[data-new-teacher]').click();
    await frame.getByLabel('Guest name').fill('Guest musician');
    await press('Add guest teacher');
    await press('Add teacher tile');
    await frame.locator('dialog[open]').getByLabel('Subject',{exact:true}).fill('Music rehearsal');
    await press('Add to Pit');
    const prompt=page.waitForEvent('dialog');
    const saving=press('Save to online');
    const confirmation=await prompt;
    expect(confirmation.message()).toContain('as a new draft?');
    await confirmation.accept();
    await saving;
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft · Revision 1');
  }
  await press('Add teacher');
  await press('Add new teacher…');
  const d=page.getByRole('dialog',{name:'Create inactive teacher'});
  if (convert)
    await d.getByLabel('Planning teacher to link').selectOption({label:'Guest musician'});
  await d.getByLabel('Basic name').fill(name);
  await d.getByLabel('Mobile number').fill(convert?'8912 6054':'8912 6053');
  await d.getByLabel('Employment modifier').fill('Music');
  if (convert) {
    const review=d.getByLabel(/I verified that Guest musician/);
    await review.check();
    await d.getByLabel('Employment modifier').fill('Arts');
    await expect(review).not.toBeChecked();
    await d.getByRole('button',{name:'Create inactive teacher'}).click();
    await expect(d.getByRole('alert')).toContainText('Verify the planning teacher');
    await d.getByLabel('Employment modifier').fill('Music');
    await review.check();
  }
  const saved=page.waitForResponse(res=>res.url().endsWith('/roster/api/stapler') &&
    res.request().postDataJSON().action==='configure');
  await d.getByRole('button',{name:'Create inactive teacher'}).click();
  const response=await saved;
  expect(response.status()).toBe(200);
  expect(await response.text()).not.toMatch(/8912\s*605[34]/);
  await expect(frame.locator('[data-pane=teacher]')).toContainText(name+' (Music)');
  if (convert) {
    await expect(frame.locator('[data-pane=teacher]')).not.toContainText('Guest musician');
    await expect(frame.locator('[data-pit-cards]')).toContainText('Music rehearsal');
    await expect(frame.locator('[data-pit-cards]')).toContainText(name);
  }
  await press('Suspension dates');
  await expect(page.locator('.stapler-dates')).toContainText('Synthetic support review');
});
