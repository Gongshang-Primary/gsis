import {writeRoster} from '../server/suite-roster-storage.mjs';
import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {school,date} from './relief-eligibility-fixture.mjs';

async function open(page,category,hash='assignRelief') {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const fixture=school({after:close=>page.on('close',close)},category);
  const root='https://roster.test/v2/roster/';
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (!url.href.startsWith(root)) return route.abort();
    const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
    if (/^[\w.-]+\.(js|css|html|svg)$/.test(name))
      return route.fulfill({path:fileURLToPath(new URL('../public/'+name,import.meta.url))});
    if (name==='api/state') return route.fulfill({json:{...fixture.state(),user:fixture.admin}});
    if (name==='api/save') {
      try {
        const data=request.postDataJSON().data;
        expect(data.days[date].reliefExclusions).toBeUndefined();
        return route.fulfill({json:fixture.save(data)});
      } catch(error) {
        errors.push(error.message);
        return route.fulfill({status:400,json:{error:error.message}});
      }
    }
    return route.fulfill({json:{}});
  });
  const goto=screen=>page.goto(root+'?date='+date+'#'+screen);
  await goto(hash);
  return {...fixture,errors,goto};
}

test('Staff lists retained teaching rows while new assignments and automated relief respect the exclusion',async({page})=>{
  const {read,errors}=await open(page,'MK','Staff');
  await page.getByText('Unavailable for new relief (1)').click();
  await expect(page.locator('details[open]')).toContainText('Teacher B');
  await expect(page.locator('tbody').first()).toContainText('Teacher B');
  await page.evaluate(()=>{location.hash='assignRelief';});
  await page.locator('.ops-absence-card button').first().click();
  await page.locator('.ops-day-period.affected').first().click();
  const list=page.locator('.ops-candidate-scroll');
  await expect(list).toContainText('Teacher C');
  await expect(list).not.toContainText('Teacher B');
  await page.getByRole('button',{name:'Auto relief',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Auto relief',exact:true}).click();
  await expect.poll(()=>read().days[date].assignments[0]?.staffId).toBe('C');
  expect(read().days[date].lessons[1].teachers).toEqual(['B']);
  expect(errors).toEqual([]);
});

test('An eligibility change flags a saved manual duty without removing it',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,read,manual,publish,goto}=await open(page,null,'Staff');
  await expect(page.locator('tbody').first()).toContainText('Teacher B');
  manual();
  publish('OSO');
  await goto('dailyNotify');
  // A hash change keeps the current response. Reload for the new edition.
  await page.reload();
  const alert=page.getByRole('alert').filter({hasText:'Check relief eligibility'});
  await expect(alert).toContainText('Teacher B P2');
  await expect(alert).toContainText('Review future cover');
  expect(read().days[date].assignments[0].staffId).toBe('B');
  expect(await alert.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
test('A family exemption explains the rule and keeps the manual candidate list on a phone',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,read,sql,goto}=await open(page,null,'Staff');
  const data=read();
  data.days[date].lessons[0].subject='TL';
  writeRoster(sql,data);
  await goto('assignRelief');
  await page.reload();
  await page.locator('.ops-absence-card button').first().click();
  const period=page.locator('.ops-day-period.affected').first();
  await expect(period).toContainText('No relief');
  await period.click();
  await expect(page.locator('.ops-period-actions')).toContainText('Tamil · No relief required');
  await expect(page.locator('.ops-candidate-scroll')).toContainText('Teacher C');
  await expect(page.getByRole('button',{name:'Return to auto'})).toHaveCount(0);
  expect(read().days[date].assignments).toEqual([]);
  expect(errors).toEqual([]);
});
