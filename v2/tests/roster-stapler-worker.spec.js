import {test,expect} from '@playwright/test';

// Use only the local school supplied by playwright.config.js. There is no
// mocked timetable, Suite response, editor script or permissions response.
test('The built original STAPLER editor saves through the local Worker and reopens an independent date',async({browser,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  test.setTimeout(90000);
  const date='2099-10-14', errors=[], requests=[];
  async function open() {
    const context=await browser.newContext({baseURL,viewport:{width:1366,height:768}});
    await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',req=>{
      if(req.url().endsWith('/roster/api/stapler')) requests.push(req.postDataJSON().action);
    });
    page.on('dialog',d=>d.accept());
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.goto('/v2/roster/?date='+date);
    await click('Shared STAPLER');
    await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
    const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
    const press=name=>frame.getByRole('button',{name,exact:true}).click();
    return {page,frame,click,press,context};
  }
  const {page,frame,click,press,context}=await open();
  try {
    await page.getByLabel('Suspension date',{exact:true}).fill(date);
    await click('Create blank standalone plan');
    const setup=page.getByRole('dialog',{name:'Create blank standalone plan'});
    const standalone=setup.getByLabel('Start without school teachers');
    if(await standalone.isEnabled()) await standalone.check();
    await setup.getByLabel('Plan name').fill('Synthetic gallery visit');
    await setup.getByRole('button',{name:'Create plan'}).click();
    // The production shell includes a width limit on ordinary Roster
    // dialogs that is absent from the isolated planner fixture.
    await expect(page.locator('dialog.stapler-fullscreen iframe')).toBeVisible();
    for (const width of [1366,1920,1280]) {
      const height=width===1920 ? 1080 : 768;
      await page.setViewportSize({width,height});
      await expect.poll(()=>frame.locator('body').evaluate(()=>[innerWidth,innerHeight])).toEqual([width,height]);
    }
    await page.setViewportSize({width:1366,height:768});
    await press('Add teacher');
    await frame.locator('[data-new-teacher]').click();
    await frame.getByLabel('Guest name').fill('Gallery guide');
    await press('Add guest teacher');
    await frame.locator('[data-add-class]').click();
    const dialog=frame.locator('dialog[open]');
    await dialog.getByLabel('Class name').fill('Gallery group');
    await dialog.locator('button.primary').click();
    await press('Add teacher tile');
    await dialog.getByLabel('Subject',{exact:true}).fill('Art tour');
    await dialog.locator('[data-class-summary]').click();
    await dialog.getByLabel('Gallery group').check();
    await press('Add to Pit');
    await frame.locator('[data-pit-cards] [data-tile]').dragTo(frame.locator('[data-pane=class] tbody [data-period="4"]'));
    await expect(frame.locator('[data-pane=teacher] [data-period="4"]')).toContainText('Art tour');
    await press('Save to online');
    await expect(frame.locator('[data-stapler-message]')).toContainText('Saved draft · Revision 1',{timeout:15000});
    await expect(frame.locator('[data-confirm-hint]')).toContainText('before Apply');
    await press('Suspension dates');
    await expect(page.locator('.stapler-dates')).toContainText('Synthetic gallery visit');
    expect(requests.filter(k=>k==='save')).toHaveLength(1);
    expect(requests).not.toContain('confirm');
  } finally {await context.close();}
  requests.length=0;
  const other=await open();
  try {
    await other.page.getByRole('row').filter({hasText:'Synthetic gallery visit'})
      .getByRole('button',{name:'Preview STAPLER'}).click();
    await expect(other.frame.locator('[data-editing-lock]')).toContainText('No editing lock taken');
    for(const pane of ['teacher','class'])
      await expect(other.frame.locator('[data-pane='+pane+'] tbody [data-period="4"]')).toContainText('Art tour');
    await expect(other.frame.locator('[data-save]')).toBeDisabled();
    expect(requests).toEqual(['dates','read']);
    expect(errors).toEqual([]);
  } finally {await other.context.close();}
});

test('The built My Relief Duties page keeps the Singapore day when another work date is selected',async({page,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  test.setTimeout(60000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  const calls=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    if(r.url().endsWith('/roster/api/timetable')) calls.push(r.postDataJSON());
  });
  const now=Date.now();
  await page.clock.setFixedTime(new Date(now));
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const work='2099-02-03';
  await page.goto('/v2/roster/?date='+work+'#Duties');
  await expect(page.getByRole('heading',{name:'My Relief Duties',exact:true})).toBeVisible();
  const table=page.locator('.ops-daily-overlay');
  await expect(table).toBeVisible({timeout:15000});
  await expect(page.getByLabel('Roster date',{exact:true})).toHaveValue(work);
  await expect(table.locator('caption')).toContainText(today);
  await expect(table.locator('thead th')).toHaveCount(18);
  await expect(table.locator('tbody th')).toHaveText(['Today’s published timetable','Usual baseline']);
  await expect(page.getByText(/Blank cells do not confirm availability/)).toBeVisible();
  await expect(page.getByRole('heading',{name:'Updates to acknowledge'})).toBeVisible();
  expect(calls.filter(c=>c.type==='mine')).toMatchObject([{date:today,daily:true}]);
  expect(errors).toEqual([]);
});
