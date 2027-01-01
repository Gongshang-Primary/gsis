import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { quotaFixture, monday, tuesday, wednesday, owner, admin } from './roster-quota-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { defaultPolicy } from '../public/suite-roster-engine.js';
import { publicationLabel } from '../public/roster-publication-label.js';

const root='https://roster.test/v2/roster/';
const next='2099-01-12';

async function open(page,user,tab,{failFirst=false,holdFirst}={}) {
  const fixture=quotaFixture();
  const {suite,publish,data,sql}=fixture;
  const hidden=publish(monday,'8',false);
  const visible=publish(monday,'7.5',true,'2');
  publish(tuesday,'0',true,'');
  publish(wednesday,'4',false);
  publish(next,'1');
  data.policy=defaultPolicy();
  data.policy.employmentRestrictedPeriods={EO:[4,6]};
  data.days[monday].policy.employmentRestrictedPeriods={EO:[2]};
  writeRoster(sql,data);
  const attempts=[],errors=[];
  page.on('close',fixture.close);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{ delete window.WebSocket; });
  await page.route('**/*',async route=>{
    const request=route.request(), url=new URL(request.url());
    if (!url.href.startsWith(root)) return route.abort();
    const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
    if (/^[\w.-]+\.(js|css|svg|html)$/.test(name))
      return route.fulfill({path:fileURLToPath(new URL('../public/'+name,import.meta.url))});
    if (name==='api/state') return route.fulfill({json:suite.run('roster','state',user)});
    if (name!=='api/personal-quota') return route.abort();
    const body=request.postDataJSON();
    attempts.push(body);
    if (attempts.length===1 && failFirst) return route.fulfill({status:503,json:{error:'Try again.'}});
    const result=suite.run('roster','personal-quota',user,body);
    if (attempts.length===1 && holdFirst) await holdFirst.promise;
    return route.fulfill({json:result});
  });
  await page.goto(root+'?date='+monday+'#'+encodeURIComponent(tab));
  return {hidden,visible,attempts,errors,suite};
}

test('How relief works uses the school rules and retries an account bound calculation on a phone',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,attempts}=await open(page,owner,'Learn',{failFirst:true});
  const prompt=page.getByLabel('Explanation prompt');
  await expect(prompt).toHaveValue(/Current school rules.*2099-01-05/);
  await expect(prompt).toHaveValue(/EO P4, P6/);
  await page.getByRole('button',{name:'My calculations'}).click();
  await page.getByRole('button',{name:'Retry my calculations'}).click();
  const review=page.locator('details').filter({hasText:'My calculations'});
  await expect(review).toContainText('Current weekly relief quota · 45 R');
  await expect(review.locator('.school-equation math').last()).toHaveAttribute('aria-label',/ = 45$/);
  await expect(review).toContainText('Opening 7.5 R · 1 duty · 1 R charged');
  await expect(review).toContainText('Opening 0 R · 0 duties · 0 R charged');
  await expect(review).toContainText('Completion is unavailable');
  await expect(review).toContainText('3 dates across 2 weeks');
  await expect(review).not.toContainText(/Private marker|contact0|2099-01-07/);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual({expectedActor:owner.email,expectedRole:'user',date:monday,revision:0});
  await expect(page.getByRole('button',{name:'Apply R',exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(errors).toEqual([]);
});

test('A late calculation cannot replace a newly selected week',async({page})=>{
  const pending=Promise.withResolvers();
  const {errors,attempts}=await open(page,owner,'Relief calculations',{holdFirst:pending});
  try {
    await expect.poll(()=>attempts.length).toBe(1);
    await page.getByLabel('Roster date').fill(next);
    await expect(page.getByText('Opening 1 R · 2 duties · 2 R charged')).toBeVisible();
    const done=page.waitForResponse(r=>r.url().endsWith('/api/personal-quota') && r.request().postDataJSON().date===monday);
    pending.resolve();
    await (await done).finished();
    await expect(page.locator('main')).not.toContainText('Opening 7.5 R');
    await expect(page.locator('main')).toContainText('Charges on the dates shown · 2 R');
    expect(errors).toEqual([]);
  } finally { pending.resolve(); }
});

test('Saved day rules and the same publication reference survive an earlier hidden release',async({page})=>{
  const {errors,hidden,visible,suite}=await open(page,admin,'Learn');
  await expect(page.getByLabel('Explanation prompt')).toHaveValue(/Saved day rules.*2099-01-05/);
  await expect(page.getByLabel('Explanation prompt')).toHaveValue(/EO P2/);
  await page.getByRole('button',{name:'Open allocation log'}).click();
  const label=publicationLabel(suite.run('roster','state',admin).allocationLogs.find(r=>r.id===visible));
  await expect(page.locator('main')).toContainText(label);
  await expect(page.locator('main')).not.toContainText(hidden);
  await page.getByRole('button',{name:'View log'}).click();
  await expect(page.getByRole('dialog')).toContainText(label);
  await page.goto(root+'?date='+monday+'#Archive');
  await page.reload();
  await expect(page.getByLabel('Publication',{exact:true}).locator('option:checked')).toHaveText(label);
  expect(errors).toEqual([]);
});
