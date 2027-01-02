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
test('Duty edits share a lock across teacher and class views and save only the final choice',async({browser,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local Worker only');
  const {emptyDay,schedule}=await import('../public/suite-roster-policy.js');
  const contexts=await Promise.all([browser.newContext({baseURL,viewport:{width:390,height:850}}),
    browser.newContext({baseURL})]);
  const date='2099-01-05',url='/v2/roster/?date='+date;
  const api='/v2/roster/api/',headers={origin:baseURL};
  const writes=[],errors=[];
  try {
    const request=contexts[0].request;
    const state=async()=>await (await request.get(api+'state',{headers})).json();
    const initial=await state();
    const {user}=initial;
    async function save(data,revision) {
      const res=await request.post(api+'save',{headers,
        data:{expectedActor:user.email,expectedRole:user.role,data,revision}});
      expect(res.status(),(await res.text()).slice(0,150)).toBe(200);
      return (await res.json()).revision;
    }
    const day={...emptyDay(date),
      staff:['A','B','C','D'].map(id=>({id,name:'Teacher '+id,group:'EO',available:'0-12',quota:id==='B'?'0':'2'})),
      lessons:[{id:'one',subject:'EL',teachers:['A'],periods:'1-2',className:'2A'},
        {id:'two',subject:'Art',teachers:['D'],periods:'1',className:'3B'}],
      absences:[{id:'report',staff:'A',periods:'1-2',note:'Private absence details'}]};
    const [one]=schedule(day).demands.map(d=>d.id);
    const revision=await save({published:{},runs:[],...initial.data,days:{...initial.data.days,[date]:day}},initial.revision);
    const start=await save({onDuty:{...initial.data.onDuty,[date]:['kp@gsps.edu.sg']}},revision);
    await contexts[1].addCookies([{url:baseURL,name:'gsis_local_role',value:'kp'}]);
    const [a,b]=await Promise.all(contexts.map(async (c,i)=>{
      await c.route('https://**/*',route=>route.abort());
      const page=await c.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if (r.url().endsWith(api+'save')) writes.push(r.postDataJSON());});
      await page.goto(url+(i?'#classView':'#assignRelief'));
      return page;
    }));
    const card=b.locator('.roster-class-slot button').first();
    const pick=id=>a.getByRole('button',{name:'Assign Teacher '+id+' for P1'});
    await expect(card).toContainText('EL');
    await expect(a.locator('.ops-top-candidates button').first()).toContainText('Teacher C');
    await expect(a.locator('.ops-top-candidates')).toContainText('R -1 below zero');
    await expect(card).not.toHaveAttribute('data-editor');
    await pick('C').click();
    await expect(card).toHaveAttribute('data-editor','admin');
    await pick('B').click();
    await expect(a.locator('.roster-cell-status')).toContainText('R -1 below zero');
    expect(writes).toEqual([]);
    const next=a.locator('.ops-day-period').filter({hasText:'P2'});
    await next.scrollIntoViewIfNeeded();
    const bounds=await next.boundingBox();
    await a.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await a.mouse.down();
    await expect(next).toBeFocused();
    expect(writes).toHaveLength(0);
    await a.mouse.up();
    await expect(card).toContainText('Teacher B');
    await expect(next).toHaveAttribute('aria-pressed','true');
    await expect(card).not.toHaveAttribute('data-editor');
    await expect(a.locator('.roster-cell-status')).toContainText('Duty saved');
    expect(writes).toHaveLength(1);
    expect(writes[0].data.manualCell).toMatchObject({date,demandId:one,staffId:'B',action:'assign'});
    expect((await state()).revision).toBe(start+1);
    await a.locator('.ops-day-period').filter({hasText:'P1'}).click();
    await pick('C').click();
    await expect(card).toHaveAttribute('data-editor','admin');
    await pick('B').click();
    await a.locator('.ops-day-period').filter({hasText:'P2'}).click();
    await expect(card).not.toHaveAttribute('data-editor');
    expect(writes).toHaveLength(1);
    await a.locator('.ops-day-period').filter({hasText:'P1'}).click();
    await expect(a.locator('.ops-selected-relief')).toContainText('R -1 below zero');
    await expect(a.locator('.ops-absence-fraction')).toHaveText('1');
    await pick('C').click();
    await expect(card).toHaveAttribute('data-editor','admin');
    await a.keyboard.press('Escape');
    await expect(card).not.toHaveAttribute('data-editor');
    expect(writes).toHaveLength(1);
    const action=label=>a.getByRole('button',{name:label,exact:true});
    const leave=()=>a.locator('.ops-relief-anchor h3').click();
    await action('Clear assignment').click();
    await leave();
    await expect(card).toContainText('Manual blank');
    await expect(a.locator('.ops-absence-fraction')).toHaveText('2');
    // Let the real socket deliver the saved cell while the HTTP receipt is
    // still in transit. A fresh control must not silently drop the next edit.
    let deliver;
    const receipt=new Promise(resolve=>{deliver=resolve;});
    await a.route('**/roster/api/save',async route=>{
      const response=await route.fetch();
      await receipt;
      await route.fulfill({response});
    },{times:1});
    try {
      await action('No relief needed').click();
      await leave();
      await expect(card).toContainText('No relief');
      await expect(a.locator('.ops-absence-fraction')).toHaveText('1');
      await expect(action('Return to auto')).toBeDisabled();
      await expect(pick('C')).toBeDisabled();
    } finally { deliver(); }
    await expect(action('Return to auto')).toBeEnabled();
    await action('Return to auto').click();
    await leave();
    await expect(a.locator('.ops-absence-fraction')).toHaveText('2');
    await a.getByRole('button',{name:'Combine Teacher D for P1'}).click();
    await leave();
    await expect(card).toContainText('Teacher D');
    await expect(a.locator('.ops-selected-relief')).toContainText('Combined');
    expect(writes.map(r=>r.data.manualCell.action)).toEqual(['assign','clear','skip','resume','combine']);
    expect((await state()).revision).toBe(start+5);
    await card.click();
    await expect(b.locator('.ops-selected-relief')).toContainText('Teacher D');
    await pick('C').click();
    const other=b.getByRole('button',{name:'Assign Teacher B for P1'});
    await expect(other).toBeDisabled();
    const search=b.getByRole('searchbox',{name:'Find a teacher'});
    await search.fill('Teacher B');
    await expect(b.locator('.ops-top-candidates button')).toBeDisabled();
    await b.locator('.ops-day-period').filter({hasText:'P2'}).click();
    await b.getByRole('button',{name:'Assign Teacher C for P2'}).click();
    await expect(a.locator('.ops-day-period[data-editor=kp]')).toContainText('P2');
    await b.keyboard.press('Enter');
    await expect(a.locator('.ops-day-period').filter({hasText:'P2'})).toContainText('Teacher C');
    await expect(pick('C')).toHaveAttribute('aria-pressed','true');
    await leave();
    await expect(b.locator('.ops-day-period').filter({hasText:'P1'})).toContainText('Teacher C');
    await expect(a.locator('.ops-absence-fraction')).toHaveText('0');
    expect((await state()).revision).toBe(start+7);
    expect(writes).toHaveLength(7);
    expect(await a.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    expect(errors).toEqual([]);
  } finally { await Promise.all(contexts.map(c=>c.close())); }
});
test('A sponsored planner without duty can apply from the built Roster without releasing relief',async({browser,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local Worker only');
  const {emptyDay}=await import('../public/suite-roster-policy.js');
  const date='2099-01-07',api='/v2/roster/api/',headers={origin:baseURL};
  const [manager,planner]=await Promise.all([browser.newContext({baseURL}),browser.newContext({baseURL})]);
  try {
    await planner.addCookies([{url:baseURL,name:'gsis_local_role',value:'kp'}]);
    await planner.route('https://**/*',route=>route.abort());
    const state=async context=>await (await context.request.get(api+'state',{headers})).json();
    const current=await state(manager), author=await state(planner);
    const post=async(context,user,op,body)=>{
      const reply=await context.request.post(api+op,{headers,data:{expectedActor:user.email,...body}});
      expect(reply.status(),(await reply.text()).slice(0,160)).toBe(200);
      return reply.json();
    };
    const draft={...emptyDay(date),staff:[{id:'event-a',name:'Planner fixture',group:'EO',quota:'4',available:'0-12'}],
      lessons:[{id:'class',subject:'Art',teachers:['event-a'],periods:'1',className:'3A'}]};
    const {revision}=await post(manager,current.user,'save',{revision:current.revision,
      data:{runs:[],published:{},...current.data,days:{...current.data.days,[date]:draft}}});
    const plan=(action,fields={})=>post(planner,author.user,'stapler',{date,action,...fields});
    const request=await plan('request',{sponsor:current.user.email});
    await post(manager,current.user,'stapler',{date,action:'decide',id:request.requests[0].id,decision:'approve',allowApply:true});
    const open=await plan('acquire',{version:0,revision,copyLessons:true});
    const guard={revision,token:open.token,reviewedStarts:open.schoolPeriodStarts};
    const saved=await plan('save',{...guard,version:0,lessons:[{...open.lessons[0],subject:'Drama'}]});
    const ready=await plan('confirm',{...guard,version:saved.version});
    expect(ready.canApply).toBe(false);
    expect(ready.canApplyPlan).toBe(true);
    await plan('release',guard);
    const page=await planner.newPage();
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.goto('/v2/roster/?date='+date+'#Stapler');
    const row=page.getByRole('row').filter({has:page.locator('time[datetime="'+date+'"]')});
    await row.getByRole('button',{name:'Open plan',exact:true}).click();
    await click('Start editing');
    await click('Apply to Roster');
    const dialog=page.getByRole('dialog',{name:'Apply to Roster'});
    await expect(dialog).toContainText('only this plan');
    await dialog.getByRole('button',{name:'Apply to Roster',exact:true}).click();
    await expect(row).toContainText('Applied · revision 2');
    const after=await state(manager);
    expect(after.revision).toBe(revision+1);
    expect(after.data.days[date].lessons[0].subject).toBe('Drama');
    expect(after.data.published[date]).toBeUndefined();
    expect(after.data.onDuty?.[date]).toBeUndefined();
  } finally {await Promise.all([manager.close(),planner.close()]);}
});
