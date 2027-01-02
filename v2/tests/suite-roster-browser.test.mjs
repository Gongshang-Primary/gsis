import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { validate, view } from '../server/suite-roster.mjs';
test('Roster UI creates a baseline, allocates, overrides, fills, publishes and downloads', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  let doc = {};
  // A standalone UI fixture supplies the same dated eligibility response
  // that the Suite service derives from an import and matched contacts.
  const project=day=>({...day,reliefDefaults:day.staff.filter(p=>p.baseline!==false &&
    /^Sample (Alpha|Beta|Gamma)$/.test(p.name)).map(({id,group})=>({id,group}))});
  await page.exposeFunction('store', (data) => {
    validate(data, doc, { role: 'admin' },undefined,project);
    doc = data;
    return Object.fromEntries(Object.entries(data.days).map(([key,d])=>[key,project(d).reliefDefaults]));
  });
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><main></main><span id="status"></span><script type="module">
   import {mount} from './suite-roster.js';
   const ctx={data:{},user:{email:'test@example.org',role:'admin'},staff:[],save:async data=>{ctx.reliefDefaults=await window.store(data);ctx.data=data},status:text=>document.querySelector('#status').textContent=text};
   // This fixture enters working lessons by hand. It does not import a
   // dated staff timetable or apply a suspended timetable.
   ctx.readTimetable=async()=>({day:null});
   const root=document.querySelector('main');
   const mounted=mount(root,ctx);
   window.viewer=(data)=>{
     mounted.destroy();
     const [date]=Object.keys(data.published);
     const allocationLogs=[{id:crypto.randomUUID(), date, at:new Date().toISOString(), file:'example123', text:'Published explanation'}];
     mount(root,{...ctx,data,allocationLogs,allocationFolderId:'schoolFolder',user:{email:'u@example.org',role:'user'}});
   };
   </script>`,
      });
    await route.fulfill({
      contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://roster.test/');
  const dialog = page.locator('dialog[open]');
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const field = (name) => dialog.getByLabel(name, { exact: true });
  const chooseTeacher = async (label, query, name) => {
    await field(label).click();
    await page.getByRole('combobox', { name: 'Search staff' }).fill(query);
    await page.locator('[data-staff-search]').getByRole('option', { name }).click();
  };
  const confirm = async (name = 'Save changes') => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  await click('Staff');
  for (const name of ['Sample Alpha', 'Sample Beta', 'Sample Gamma']) {
    await click('Add row');
    await field('TTb Name').fill(name);
    await field('Weekly R left before today').fill('4');
    await confirm();
  }
  await click('Timetable');
  await click('Edit lessons');
  await click('Add row');
  await field('Periods').fill('2-3');
  await field('Class / TG').fill('4P');
  await field('Subject').fill('PAL');
  await chooseTeacher('Add teacher', 'lph', 'Sample Alpha');
  assert.equal(await field('Add teacher').inputValue(), '');
  await confirm();
  await click('Relief periods');
  await click('Add row');
  await chooseTeacher('Teacher', 'LPH', 'Sample Alpha');
  await field('Operational note').fill('Private reason');
  await confirm();
  await click('Home');
  await click('Workload');
  assert.match(await page.locator('tbody').innerText(), /Sample Beta/);
  await click('Home');
  await click('Check availability');
  await page.getByText('Timetable not yet available for this date.').waitFor();
  await click('Check relief eligibility');
  assert.match(await page.locator('tbody').innerText(), /Sample Beta/);
  await click('Home');
  await click('Assign Relief');
  await click('Settings');
  await confirm();
  await click('Auto relief');
  await confirm('Auto relief');
  assert.equal((await page.locator('tbody').innerText()).match(/automatic/g).length, 2);
  await page.getByRole('button', { name: /P3.*PAL/ }).click();
  await click('Assign');
  await chooseTeacher('Cover', 'amm', 'Sample Gamma');
  await field('Reason visible to staff (optional)').fill('Class continuity');
  await confirm();
  assert.equal(await page.locator('tbody tr').count(), 1);
  assert.equal(await page.getByRole('button', { name: /P3.*PAL/ }).getAttribute('aria-pressed'), 'true');
  await click('All periods');
  await click('Fill gaps');
  await confirm('Fill gaps');
  assert.ok(Object.values(doc.days)[0].assignments.some((a) => a.overrideReason === 'Class continuity'));
  assert.match(await page.locator('tbody').innerText(), /manual/);
  await click('Daily Notify');
  assert.equal(await page.getByRole('button', { name: 'Assign', exact: true }).count(), 0);
  await click('Publish');
  await field('WhatsApp for this publication').selectOption('quiet');
  await click('Review publication');
  await confirm('Publish quietly');
  assert.equal(doc.archive.at(-1).noticeMode,'quiet');
  await click('Home');
  await click('Allocation log');
  assert.equal(await page.locator('tbody tr').count(), 2);
  const download = page.waitForEvent('download');
  await click('Download text');
  const txt = await readFile(await (await download).path(), 'utf8');
  assert.match(txt, /Sample Gamma/);
  assert.doesNotMatch(txt, /Private reason/);
  for (const r of doc.runs) console.log(r.text);
  await page.evaluate((data) => window.viewer(data), view(doc, { role: 'user' }));
  assert.equal(await page.locator('tbody tr').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Connect Drive' }).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Open file' }).getAttribute('href'),
    'https://drive.google.com/file/d/example123/view');
  await click('View log');
  assert.equal(await dialog.locator('pre').innerText(), 'Published explanation');
  await click('Close');
  await click('Daily Updates');
  assert.match(await page.locator('tbody').innerText(), /Sample Gamma/);
  assert.doesNotMatch(
    await page.locator('main').innerText(),
    /Sample Alpha|Private reason|Auto relief|Assign|Import Excel/,
  );
  assert.deepEqual(errors, []);
});
