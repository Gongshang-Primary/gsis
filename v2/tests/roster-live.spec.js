import { test, expect } from '@playwright/test';

// Exercise the built application and local Worker together. This fixture is
// never run against a school hostname. Outbound provider requests are blocked.
test('Two real Roster tabs receive a private update and keep an open form intact',async ({browser,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local Worker only');
  const contexts=await Promise.all([browser.newContext({baseURL}),browser.newContext({baseURL})]);
  const date='2099-08-11';
  const errors=[];
  try {
    const [reader,writer]=await Promise.all(contexts.map(async c=>{
      await c.route('https://**/*',route=>route.abort());
      const page=await c.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      return page;
    }));
    const url='/v2/roster/?date='+date;
    const started=reader.waitForResponse(r=>r.url().endsWith('/roster/api/start'));
    await Promise.all([reader.goto('/v2/roster/'),writer.goto(url+'#Report')]);
    expect((await (await started).json()).brief).toBe(true);
    await reader.getByRole('button',{name:'Manage my absences',exact:true}).click();
    await expect(reader.getByRole('heading',{name:'Manage my absences'})).toBeVisible();
    const tile=(page,n)=>page.locator('[data-period="'+n+'"]');
    await tile(writer,2).click();
    const update=reader.waitForResponse(r=>r.url().endsWith('/roster/api/updates'),{timeout:12000});
    await writer.getByRole('button',{name:"I'm not available during the above selected periods",exact:true}).click();
    await writer.getByRole('button',{name:'Submit absence',exact:true}).click();
    const response=await update;
    expect(response.ok()).toBeTruthy();
    const state=await response.json();
    expect(state.reportRows.some(r=>r.date===date && r.periods.includes(2))).toBe(true);
    expect(state.data).toBeUndefined();
    await expect(reader.locator('tbody').first()).toContainText('P2');
    await reader.goto(url+'#Report');
    await tile(reader,5).click();
    await tile(writer,4).click();
    await writer.getByRole('button',{name:"I'm not available during the above selected periods",exact:true}).click();
    await writer.getByRole('button',{name:'Submit absence',exact:true}).click();
    await expect(reader.locator('#status')).toContainText('Refresh after editing',{timeout:10000});
    await expect(tile(reader,5)).toHaveAttribute('aria-pressed','true');
    await expect(tile(reader,4)).toHaveAttribute('aria-pressed','false');
    // This navigation is within the same document. Dismissing the
    // draft warning must stay on Report. Only an explicit discard leaves.
    const prompts=[];
    reader.on('dialog',async dialog=>{
      prompts.push([dialog.type(),dialog.message()]);
      if (prompts.length===2) await dialog.accept();
      else await dialog.dismiss();
    });
    const warning=['confirm','Discard this unsaved absence report, including instructions and arrangements?'];
    await reader.goto(url+'#systemHealth');
    await expect.poll(()=>prompts).toEqual([warning]);
    await expect(reader).toHaveURL(url+'#Report');
    await expect(tile(reader,5)).toHaveAttribute('aria-pressed','true');
    await reader.goto(url+'#systemHealth');
    await expect.poll(()=>prompts).toEqual([warning,warning]);
    await expect(reader.getByText(/Checked .*SGT .*Revision/)).toBeVisible();
    expect(errors).toEqual([]);
  } finally { await Promise.all(contexts.map(c=>c.close())); }
});

test('A private link has no staff navigation, clears the fragment and rejects an unknown link',async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local Worker only');
  await page.route('https://**/*',route=>route.abort());
  const path='/v2/roster/external';
  const token='t'.repeat(43);
  const traffic=[];
  page.on('request',r=>traffic.push(r.url()));
  const response=await page.goto(path+'#'+token);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  await expect(page.getByLabel('Mobile number')).toBeVisible();
  expect(page.url()).toBe(baseURL+path);
  await page.getByLabel('Mobile number').fill('80000000');
  const result=page.waitForResponse(r=>r.url().endsWith('/roster/api/external'));
  await page.getByRole('button',{name:'View my duties'}).click();
  expect((await result).status()).toBe(403);
  await expect(page.getByRole('status')).toContainText('ask the duty officer');
  await expect(page.locator('li,nav,#users')).toHaveCount(0);
  expect(traffic.some(u=>u.includes(token)||u.includes('80000000')||/api\/(state|start)/.test(u))).toBe(false);
});

test('A lost response can be checked after reload without saving report details on the phone',async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local Worker only');
  await page.route('https://**/*',route=>route.abort());
  await page.setViewportSize({width:390,height:850});
  let requests=0, revision, key;
  await page.route('**/roster/api/report',async route=>{
    const data=route.request().postDataJSON();
    if (!requests++) {
      const result=await (await route.fetch()).json();
      revision=result.applied;
      key=data.requestId;
    }
    await route.abort('failed');
  });
  const path='/v2/roster/?date=2099-08-17#Report';
  await page.goto(path);
  await page.locator('[data-period="2"]').click();
  await page.getByRole('button',{name:"I'm not available during the above selected periods",exact:true}).click();
  await page.getByRole('button',{name:'Submit absence',exact:true}).click();
  await expect(page.getByRole('button',{name:'Retry same report'})).toBeVisible();
  expect(requests).toBe(2);
  expect(revision).toBeTruthy();
  const receipt=()=>page.evaluate(()=>sessionStorage.getItem('gsis.roster.unconfirmed'));
  expect(await receipt()).toBe(key);
  await page.reload();
  await page.getByRole('button',{name:'Check last save'}).click();
  const dialog=page.getByRole('dialog',{name:'My save receipts'});
  await expect(dialog).toContainText('Last save confirmed · receipt '+revision);
  await expect(dialog).toContainText('Report absence · Receipt '+revision);
  await expect(dialog).not.toContainText('@gsps.edu.sg');
  expect(await receipt()).toBeNull();
  expect(requests).toBe(2);
});
