import {test,expect} from '@playwright/test';

// Use the same local Worker, asset loader and authentication as Roster.
// Count requests, not seconds, so this remains stable under shared CI load.
test('Roster opens the SMC controls from one client script and loads the original editor only on demand',async({page,baseURL})=>{
  test.skip(!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''),'Local Worker only');
  const scripts=[],errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===baseURL ? route.continue() : route.abort());
  page.on('request',r=>{
    if(r.resourceType()==='script') scripts.push(new URL(r.url()).pathname);
  });
  await page.goto('/v2/roster/?date=2098-09-01#smcDuty');
  await expect(page.getByRole('button',{name:'Add duty period',exact:true})).toBeVisible({timeout:20000});
  expect(errors).toEqual([]);
  expect(scripts).toEqual(['/v2/roster/suite.js']);
  await page.getByRole('button',{name:'GSiS Roster home'}).click();
  await page.getByRole('button',{name:'Shared STAPLER',exact:true}).click();
  await expect(page.getByRole('button',{name:'Refresh dates'})).toBeEnabled();
  expect(scripts).toEqual(['/v2/roster/suite.js']);
  expect(errors).toEqual([]);
});
