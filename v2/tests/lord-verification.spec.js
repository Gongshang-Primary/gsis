import {test,expect} from '@playwright/test';
import {fixture} from './lord-fixture.mjs';

for (const [label,flags] of [
  ['An unverified close',{unverifiedClosure:true,issue:true,issueNotes:'Private case',closure:'forceClose'}],
  ['A legacy return without an issue',{unverifiedReturn:true}],
]) test(label+' stays visible until an administrator reconciles custody',async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local worker only');
  const f=await fixture({live:1,spare:0});
  try {
    const b=f.existing[0];
    Object.assign(b,{owner:f.email,status:'Returned',...flags,
      headphones:true,accessories:{headphones:{out:2,returned:0}},
      collectedAt:f.date+'T08:00:00+08:00',returnedAt:f.date+'T18:00:00+08:00'});
    b.items[0].out=3;
    f.put(b);
    let actor=f.admin;
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if (url.origin!==baseURL) return route.abort();
      if (url.pathname==='/v2/starlord/api/board') return route.fulfill({json:await f.board()});
      const [,app,op]=/^\/v2\/(lord|overlord)\/api\/(state|save)$/.exec(url.pathname) || [];
      if (!app) return route.continue();
      if (op==='state') return route.fulfill({json:await f.state(actor,app)});
      const {revision,data}=req.postDataJSON();
      return route.fulfill({json:await f.save(revision,data,actor,app)});
    });
    const click=(name,root=page)=>root.getByRole('button',{name,exact:true}).click();
    const metric=label=>page.locator('.metric-card').filter({hasText:label}).locator('strong');
    await page.goto('/v2/starlord/');
    await expect(page.locator('.tile.check .badge')).toHaveText('Check return');
    await expect(page.locator('.tile.check')).toContainText('Headphones');
    await expect(page.locator('body')).not.toContainText('Private case');
    actor=f.email;
    await page.goto('/v2/lord/');
    await click('Manage Bookings View or cancel your own bookings');
    await expect(page.locator('.loan-record')).toContainText('Awaiting physical check');
    await expect(page.locator('.loan-record')).toContainText('Headphones × 2');
    actor='fixture-power@gsps.edu.sg';
    await page.goto('/v2/overlord/');
    await expect(page.locator('.exception')).toContainText('Awaiting physical check');
    await page.locator('.exception').click();
    await expect(page.getByRole('button',{name:'Resolve issue'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'REIGN'})).toHaveCount(0);
    actor=f.admin;
    await page.reload();
    await expect(metric('Returned today')).toHaveText('0');
    await expect(metric('Devices outstanding')).toHaveText('3');
    await page.locator('.exception').click();
    await expect(page.locator('.detail-panel')).toContainText('Awaiting physical check');
    await click('Resolve issue');
    const modal=page.getByRole('dialog');
    const check=modal.getByRole('checkbox');
    await expect(check).toHaveJSProperty('required',true);
    await check.check();
    await modal.getByLabel('Reason and action taken').fill('All equipment counted and checked');
    await click('Resolve issue',modal);
    await expect(modal).toHaveCount(0);
    await expect(metric('Returned today')).toHaveText('1');
    await expect(metric('Devices outstanding')).toHaveText('0');
    await expect(page.locator('.exception')).toHaveCount(0);
    await page.goto('/v2/starlord/');
    await expect(page.locator('.past-card')).toHaveCount(1);
    await expect(page.locator('.tile.check')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {f.db.close();}
});

test('A private ad hoc return link waits for the original mobile and never writes on open',async ({page,baseURL})=>{
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'),'Local worker only');
  const f=await fixture({live:1,spare:0});
  try {
    const b=f.existing[0];
    b.status='Collected';
    b.collectedBy='Ad hoc';
    b.items[0].out=2;
    f.put(b);
    f.sql.exec("INSERT INTO lord_adhoc VALUES(?,?,'collect',?,?)",crypto.randomUUID(),b.id,'Fixture','81234567');
    const calls=[];
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if (url.origin!==baseURL) return route.abort();
      if (url.pathname!=='/v2/lord/api/adhoc') return route.continue();
      const body=request.postDataJSON();
      calls.push(body.action);
      try { return route.fulfill({json:await f.guest(body)}); }
      catch(error) { return route.fulfill({status:error.status,json:{error:error.message}}); }
    });
    await page.setViewportSize({width:360,height:780});
    await page.goto('/v2/lord/adhoc#'+b.id);
    await expect(page.getByLabel('Booking ID',{exact:true})).toHaveValue(b.id);
    expect(page.url()).toBe(baseURL+'/v2/lord/adhoc');
    expect(calls).toEqual([]);
    await page.getByLabel('Your name').fill('Fixture');
    const mobile=page.getByLabel('Singapore mobile number');
    const submit=()=>page.getByRole('button',{name:'Continue'}).click();
    await mobile.fill('91234567');
    await submit();
    await expect(page.getByRole('alert')).toContainText('unavailable');
    await expect(page.locator('#details')).toBeHidden();
    await mobile.fill('81234567');
    await submit();
    await expect(page.getByRole('heading',{name:'Return · '+b.name})).toBeVisible();
    await expect(page.getByRole('button',{name:'Confirm return'})).toBeVisible();
    expect(calls).toEqual(['lookup','lookup']);
    expect(f.sql.exec('SELECT revision FROM equipment_version')[0].revision).toBe(0);
    await page.getByRole('button',{name:'Sign out'}).click();
    await expect(mobile).toHaveValue('');
    await expect(page.locator('#ref')).toHaveValue('');
  } finally {f.db.close();}
});
