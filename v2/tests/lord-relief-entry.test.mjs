import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { signIn } from '../server/auth.mjs';
import { readFile } from 'node:fs/promises';

test('LORD shows relief collection to guests and hides it from signed in school accounts', async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const guest = await (await signIn({GOOGLE_CLIENT_ID:'test'},'lord')).text();
  assert.ok(!(await (await signIn({},'roster')).text()).includes('/v2/lord/adhoc'));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='lord.test') return route.abort();
    const path=url.pathname;
    if(path==='/guest') return route.fulfill({contentType:'text/html',body:guest});
    if(path==='/staff') return route.fulfill({contentType:'text/html',body:`<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/suite-equipment.css"><main class="lord"></main>
    <script type="module">import {landing} from '/suite-lord.js';landing(document.querySelector('main'),{user:{email:'teacher@gsps.edu.sg'}},()=>{});</script>`});
    const file=path==='/v2/lord/adhoc'?'lord-adhoc.html':path.split('/').pop();
    if(!/^[a-z.-]+$/.test(file))return route.abort();
    return route.fulfill({contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html',
      body:await readFile(new URL('../public/'+file,import.meta.url))});
  });
  for(const width of [320,1280])for(const path of ['guest','staff']){
    await page.setViewportSize({width,height:780});
    await page.goto('https://lord.test/'+path);
    const link=page.getByRole('link',{name:/Ad hoc relief teachers.*mobile number/});
    if(path==='staff'){
      await page.getByRole('button',{name:/^Book Devices /}).waitFor();
      assert.equal(await page.locator('a[href*="/v2/lord/adhoc"]').count(),0);
      assert.doesNotMatch(await page.locator('main').innerText(),/Ad hoc relief teachers/i);
      continue;
    }
    await link.waitFor();
    const box=await link.boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=width&&box.height>=44);
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('https://lord.test/v2/lord/adhoc');
    await page.locator('#mobile').waitFor();
  }
});
