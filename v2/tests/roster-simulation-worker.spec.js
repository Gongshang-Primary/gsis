import {test,expect} from '@playwright/test';

test('The built simulator checks its own source without a Roster save',async({page,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  const date='2099-09-18',calls=[],errors=[];
  await page.route('**/*',route=>new URL(route.request().url()).origin===baseURL ? route.continue() : route.abort());
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{if (r.method()==='POST') calls.push(new URL(r.url()).pathname);});
  const route='/v2/roster/api/simulate';
  await page.goto('/v2/roster/?date='+date+'#Simulation');
  await expect(page.getByText('Simulation only',{exact:true})).toBeVisible();
  const loaded=page.waitForResponse(r=>r.url().endsWith(route));
  await page.getByRole('button',{name:'Load simulation'}).click();
  const reply=await loaded;
  expect(reply.status()).toBe(409);
  const body=reply.request().postDataJSON();
  expect(body.date).toBe(date);
  expect(body.virtual).toBe(date);
  expect(body.events).toEqual([]);
  await expect(page.locator('.sim-status')).toContainText('Choose a verified school day');
  expect(calls).toEqual([route]);
  expect(errors).toEqual([]);
});
