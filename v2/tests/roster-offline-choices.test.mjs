import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('Roster offline can revise a combined duty and restore skipped cover from a saved day', async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test') return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if (!/^\/[\w.-]+\.js$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:'text/javascript',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async () => {
    const {mount} = await import('/suite-roster.js');
    const {emptyDay} = await import('/suite-roster-policy.js');
    const {staplerSnapshot} = await import('/suite-stapler.js');
    const day = emptyDay('2099-01-05');
    day.staff=['A','B'].map(id=>({id,name:'Teacher '+id,group:'EO',available:'1-6',quota:'4'}));
    day.lessons=[
      {id:'one',teachers:['A'],className:'1A',subject:'English',periods:'1-2'},
      {id:'two',teachers:['B'],className:'1B',subject:'English',periods:'1'}
    ];
    day.absences=[{id:'away',staff:'A',periods:'1-2'}];
    day.assignments=[{demandId:'one_1:A',staffId:'B',origin:'smc',charge:0,overrideReason:'Join 1B'}];
    day.manualNoCover=['one_2:A'];
    const {date,data} = staplerSnapshot(day);
    window.ctx = {offline:true,offlineDate:date,user:{role:'admin',email:'offline'},data,
      async save(next) { this.data=structuredClone(next); },status(){}};
    mount(document.querySelector('main'),window.ctx);
  });
  const click = name => page.getByRole('button',{name,exact:true}).click();
  const saved = () => page.evaluate(()=>window.ctx.data.days[window.ctx.offlineDate]);
  const edit = () => page.locator('tbody tr').filter({hasText:'1A'}).first()
    .getByRole('button',{name:'Assign',exact:true}).click();
  const reason = page.getByPlaceholder('No personal or absence details');
  await edit();
  await reason.fill('Keep classes together');
  await click('Save changes');
  await page.locator('dialog[open]').waitFor({state:'detached'});
  const [duty] = (await saved()).assignments;
  assert.equal(duty.origin,'smc');
  assert.equal(duty.charge,0);
  assert.equal(duty.overrideReason,'Keep classes together');
  await click('Resume cover');
  assert.deepEqual((await saved()).manualNoCover,[]);
  assert.equal(await page.getByRole('button',{name:'Assign',exact:true}).count(),2);
  await edit();
  await page.getByLabel('Cover decision').selectOption('skip');
  await reason.fill('');
  await click('Save changes');
  assert.equal(await page.getByRole('dialog').getByText(/Give a reason/).count(),1);
  assert.deepEqual((await saved()).assignments,[duty]);
  await reason.fill('Joint briefing');
  await click('Save changes');
  await page.locator('dialog[open]').waitFor({state:'detached'});
  assert.equal((await saved()).noCoverReasons[duty.demandId],'Joint briefing');
  assert.deepEqual((await saved()).assignments,[]);
  await click('Resume cover');
  assert.deepEqual((await saved()).noCoverReasons,{});
  assert.deepEqual(errors,[]);
});
