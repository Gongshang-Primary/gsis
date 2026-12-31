import { test, expect } from '@playwright/test';

// Exercise the real local Worker. Use two separate browser sessions and a synthetic schedule.
test('SMC duty lineup saves short teams, rejects overlaps and updates only the selected dates',async ({
  page,browser,baseURL,
})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Isolated local Worker only');
  test.setTimeout(120000);
  const api='/v2/roster/api/', date=n=>'2098-09-'+String(n).padStart(2,'0');
  const kp='kp@gsps.edu.sg', first=[kp,'amber.lineup@gsps.edu.sg'];
  const second=['cyan.lineup@gsps.edu.sg','teal.lineup@gsps.edu.sg'];
  const path='/v2/roster/?date='+date(1)+'#smcDuty';
  const viewport={width:390,height:850};
  await page.setViewportSize(viewport);
  const other=await browser.newContext({baseURL,viewport,serviceWorkers:'block'});
  await other.addCookies([{url:baseURL,name:'gsis_local_role',value:'kp'}]);
  const officer=await other.newPage();
  const errors=[];
  for (const tab of [page,officer]) {
    await tab.context().route('**/*',route=>
      new URL(route.request().url()).origin===baseURL ? route.continue() : route.abort());
    await tab.context().routeWebSocket(url=>url.origin!==baseURL.replace('http:','ws:'),
      socket=>socket.close());
    tab.on('pageerror',e=>errors.push(e.message));
  }
  const created=new Set();
  for (const tab of [page,officer]) tab.on('request',request=>{
    if (request.url()===baseURL+api+'save' && request.method()==='POST') {
      const change=request.postDataJSON().data?.dutyPeriod;
      if (change?.before===null) created.add(change.after.id);
    }
  });
  const state=async tab=>{
    const response=await tab.request.get(api+'state',{maxRedirects:0});
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const post=async (tab,action,data)=>tab.request.post(api+action,{data,maxRedirects:0,headers:{Origin:baseURL}});
  const initial=await state(page), original=(await state(officer)).user;
  expect(initial.user.role).toBe('admin');
  expect(original).toMatchObject({role:'power',email:kp});
  for (let i=1;i<=9;i++) expect(initial.data.onDuty?.[date(i)]).toBeUndefined();
  const changeRole=async role=>{
    const current=await state(page);
    const response=await post(page,'members',{expectedActor:current.user.email,
      operation:'change',emails:kp,role,revision:current.access.revision});
    expect(response.ok()).toBeTruthy();
  };
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  const row=(tab,member)=>tab.locator('main tbody tr').filter({hasText:member});
  const open=async tab=>{
    await tab.goto(path);
    await expect(button(tab,'Add duty period')).toBeVisible();
  };
  const fit=async root=>expect(await root.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  const range=async (dialog,a,b)=>{
    await dialog.getByLabel('Start date',{exact:true}).fill(date(a));
    await dialog.getByLabel('End date',{exact:true}).fill(date(b));
  };
  const add=async (tab,a,b,team,defaultStart)=>{
    await button(tab,'Add duty period').click();
    const dialog=tab.getByRole('dialog',{name:'Add duty period'});
    await expect(dialog.getByLabel('Start date',{exact:true})).toHaveValue(date(defaultStart));
    await range(dialog,a,b);
    await dialog.getByLabel('School email addresses',{exact:false}).fill(team.join(', '));
    await fit(dialog);
    return dialog;
  };
  const save=async (dialog,count)=>{
    await dialog.getByRole('checkbox',{name:'Confirm '+count+' dates and the selected team'}).check();
    await button(dialog,'Save changes').click();
    await expect(dialog).toHaveCount(0);
  };
  const verify=async (tab,member,a,b,days=b-a+1)=>{
    const cells=row(tab,member).locator('td');
    await expect(cells.nth(0)).toHaveText(date(a));
    await expect(cells.nth(1)).toHaveText(date(b));
    await expect(cells.nth(3)).toHaveText(String(days));
    await expect(button(row(tab,member),'Edit period')).toBeVisible();
    await fit(tab.locator('body'));
  };
  const preview=async (tab,count)=>{
    const before=(await state(tab)).revision;
    await button(tab,'Review coverage').click();
    const dialog=tab.getByRole('dialog',{name:'SMC duty coverage'});
    await range(dialog,1,9);
    await expect(dialog.locator('.duty-caption')).toHaveText(/1 Sept? 2098 to 9 Sept? 2098/);
    await expect(dialog.getByRole('status')).toHaveText('9 selected · '+count+' covered · '+(9-count)+' uncovered');
    await expect(dialog.locator('tbody')).toContainText('Uncovered');
    await expect(dialog.locator('tbody')).toContainText(second[0]);
    await fit(dialog);
    await fit(dialog.getByRole('region'));
    await button(dialog,'Close').click();
    expect((await state(tab)).revision).toBe(before);
  };
  const remove=async member=>{
    await button(row(page,member),'Remove').click();
    const dialog=page.getByRole('dialog',{name:'Remove duty period'});
    await expect(dialog).toContainText(member);
    await fit(dialog);
    await button(dialog,'Remove period').click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(button(page,'Add duty period')).toBeVisible();
    await expect(row(page,member)).toHaveCount(0);
  };
  const staffView=async days=>{
    await officer.goto(path);
    await expect(officer.locator('#account')).toContainText(kp);
    await expect(officer.locator('main button').first()).toBeVisible();
    const user=await state(officer);
    expect(user.user.role).toBe('user');
    expect(user.data.dutyPeriods).toBeUndefined();
    expect(user.access).toBeUndefined();
    expect(user.data.onDuty || {}).toEqual(Object.fromEntries(days.map(d=>[date(d),[kp]])));
    for (const privateEmail of [first[1],...second]) {
      expect(JSON.stringify(user)).not.toContain(privateEmail);
      await expect(officer.locator('body')).not.toContainText(privateEmail);
    }
    for (const action of ['Edit period','Add duty period','Review coverage','Remove','Edit dates'])
      await expect(button(officer,action)).toHaveCount(0);
    return user;
  };
  let demoted=false;
  try {
    await open(page);
    // 1 September 2098 is a Monday. Leave the Saturday and Sunday uncovered.
    const week=await add(page,1,7,first,1);
    await expect(week.locator('.duty-caption')).toHaveText(/1 Sept? 2098 to 7 Sept? 2098/);
    await week.getByLabel('Weekdays only').check();
    await save(week,5);
    await page.reload();
    await verify(page,first[1],1,7,5);
    await open(officer);
    await verify(officer,first[1],1,7,5);
    const initialTeam=await state(officer);
    // Suggest the next week, even though both weekend dates are unassigned.
    const addSecond=await add(officer,5,9,second,8);
    await expect(addSecond.getByRole('status')).toContainText('already on duty on '+date(5));
    await addSecond.getByRole('checkbox',{name:/Confirm/}).check();
    await button(addSecond,'Save changes').click();
    await expect(addSecond.getByRole('alert')).toContainText('already on duty on '+date(5));
    expect((await state(officer)).revision).toBe(initialTeam.revision);
    const conflict={before:null,after:{id:crypto.randomUUID(),from:date(5),to:date(9),
      emails:second,weekdays:false,exclude:''}};
    const rejected=await post(officer,'save',{expectedActor:kp,revision:initialTeam.revision,
      data:{dutyPeriod:conflict}});
    expect(rejected.ok()).toBe(false);
    expect((await rejected.json()).error).toContain('already on duty on '+date(5));
    expect((await state(page)).revision).toBe(initialTeam.revision);
    await range(addSecond,8,9);
    await expect(addSecond.getByRole('checkbox',{name:/Confirm/})).not.toBeChecked();
    await save(addSecond,2);
    await officer.reload();
    await verify(officer,second[0],8,9);
    await preview(officer,7);
    // A stale removal from the first tab must not erase a concurrent change.
    const before=initialTeam.data.dutyPeriods.find(row=>row.from===date(1));
    const stale=await post(page,'save',{expectedActor:initial.user.email,revision:initialTeam.revision,
      data:{dutyPeriod:{before,after:null}}});
    expect(stale.status()).toBe(409);
    await page.reload();
    await verify(page,first[1],1,7,5);
    await verify(page,second[0],8,9);
    await officer.goto('about:blank');
    await changeRole('user');
    demoted=true;
    const staff=await staffView([1,2,3,4,5]);
    const denied=await post(officer,'save',{expectedActor:kp,revision:staff.revision,
      data:{dutyPeriod:{before:null,after:{...conflict.after,from:date(6),to:date(7)}}}});
    expect(denied.ok()).toBe(false);
    expect((await denied.json()).error).toContain('administrator or power');
    expect((await state(page)).revision).toBe(staff.revision);
    await button(row(page,first[1]),'Edit period').click();
    const edit=page.getByRole('dialog',{name:'Edit duty period'});
    await expect(edit.getByLabel('Weekdays only')).toBeChecked();
    await range(edit,2,4);
    await fit(edit);
    await expect(edit.getByRole('status')).toContainText('Remove duty from 2 previous dates');
    await save(edit,3);
    await page.reload();
    await verify(page,first[1],2,4);
    await verify(page,second[0],8,9);
    await preview(page,5);
    await staffView([2,3,4]);
    await remove(first[1]);
    await verify(page,second[0],8,9);
    await preview(page,2);
    await staffView([]);
    await remove(second[0]);
    const result=await state(page);
    expect(result.data.onDuty || {}).toEqual(initial.data.onDuty || {});
    expect(result.data.dutyPeriods || []).toEqual(initial.data.dutyPeriods || []);
    expect(errors).toEqual([]);
  } finally {
    await other.close();
    if (demoted) await changeRole('power');
    // Even after a failed assertion, remove only rows created in this test.
    const current=await state(page);
    for (const before of current.data.dutyPeriods || []) if (created.has(before.id)) {
      const result=await post(page,'save',{expectedActor:initial.user.email,revision:current.revision,
        data:{dutyPeriod:{before,after:null}}});
      expect(result.ok()).toBeTruthy();
      current.revision=(await result.json()).revision;
    }
  }
});
