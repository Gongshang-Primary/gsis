import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace(/<script[^>]*><\/script>/,'');
async function shell(page) {
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:html});
    if (!/^\/[\w.-]+\.css$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(()=>{
    document.querySelector('#users').hidden=false;
    document.querySelector('#account').textContent='demonstration.longloginname@gsps.edu.sg';
  });
}

test('phone header keeps the whole account visible and the three Roster actions on one line',async({page})=>{
  await shell(page);
  for (const width of [320,360,414,620]) {
    await page.setViewportSize({width,height:720});
    const state=await page.locator('header').evaluate(header=>{
      const buttons=[...header.querySelectorAll('.roster-account-tools button')];
      const account=header.querySelector('#account');
      return {width:header.scrollWidth,top:buttons.map(el=>el.getBoundingClientRect().top),
        heights:buttons.map(el=>el.offsetHeight),readable:account.clientWidth===account.scrollWidth};
    });
    expect(state.width).toBeLessThanOrEqual(width);
    expect(new Set(state.top).size).toBe(1);
    expect(state.heights.every(h=>h>=44)).toBe(true);
    expect(state.readable).toBe(true);
  }
  await page.locator('#users').evaluate(button=>button.textContent='Back to Roster');
  await page.addStyleTag({content:'header :is(button, a, #account) { font-size:26px !important }'});
  await page.setViewportSize({width:320,height:700});
  expect(await page.locator('header').evaluate(header=>header.scrollWidth)).toBeLessThanOrEqual(320);
  for (const id of ['#users','#refresh','#logout'])
    await page.locator(id).click({trial:true});
});
