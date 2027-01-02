import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { prepareOpening } from '../server/roster-opening-ledger.mjs';
import { apply, view } from '../server/suite-roster.mjs';
test('Roster config moves groups, preserves disabled priorities and applies defaults to new dates', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  let doc = {};
  const admin = { role: 'admin', email: 'roster@gsps.edu.sg' },
    viewer = { role: 'user', email: 'example@gsps.edu.sg' };
  await page.exposeFunction('store', (data, user) => {
    doc = apply(data.openingBalance ? prepareOpening(doc,user,data.openingBalance).next : data, doc, user);
    return view(doc, user);
  });
  await page.route('https://roster.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css"><main></main><span id="status"></span><script type="module">
   import {mount} from './suite-roster.js';
   const root=document.querySelector('main');
   let mounted;
   window.start=(user,data)=>{
     mounted?.destroy();history.replaceState(null,'',location.pathname);
     const ctx={data,user,staff:[],quotaInputs:{weeklyGivenByDate:{},headcount:1,average:10,demand:10,staff:[{id:'t1',name:'Sensitive teacher',employment:'Full time',offload:0,teaching:10,form:2,pd:2,duties:0,other:0}]},save:async data=>{ctx.data=await window.store(data,user)},status:text=>document.querySelector('#status').textContent=text};
     ctx.rosterPeriodLimits={'2099-09-09':18};
     mounted=mount(root,ctx);
   };
   window.start({email:'roster@gsps.edu.sg',role:'admin'},{});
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
  const confirm = async (name = 'Save changes') => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  await click('Manage ad hoc relief');
  await click('Add row');
  await field('TTb Name').fill('Today Only');
  await field('Available periods').fill('2-6');
  await confirm();
  assert.equal(Object.values(doc.days)[0].staff[0].baseline, false);
  await click('Home');
  await click('Assign Relief');
  await click('Settings');
  const count = field('Number of layers');
  assert.equal(await count.inputValue(), '3');
  assert.equal(await field('Ranking within each layer').inputValue(), 'gap');
  await field('Ranking within each layer').selectOption('capacity');
  await count.selectOption('4');
  await dialog.getByText('HOD', { exact: true }).dragTo(dialog.locator('[data-layer="4"]'));
  assert.match(await dialog.locator('[data-layer="4"]').innerText(), /HOD/);
  await click('UT');
  await click('Move UT to layer 2');
  await click('Layer rules');
  await field('Daily total periods').fill('9');
  assert.equal(await field('Lower annual R utilisation').count(), 0);
  assert.equal(await field('Spiral rounds by duties already assigned').isChecked(), true);
  await field('Spiral rounds by duties already assigned').uncheck();
  await field('Daily capacity').uncheck();
  await click('Move Daily capacity down');
  await click('System rules');
  assert.equal(await field('Reservation cutoff in Singapore').inputValue(),'06:00');
  await field('Reservation cutoff in Singapore').fill('05:45');
  const required=dialog.getByRole('group',{name:'Relief periods'});
  assert.equal(await required.getByRole('checkbox').count(),17);
  assert.equal(await required.getByLabel('P0',{exact:true}).isChecked(),true);
  assert.equal(await required.getByLabel('P12',{exact:true}).isChecked(),true);
  assert.equal(await required.getByLabel('P13',{exact:true}).isChecked(),false);
  assert.equal(await dialog.getByLabel('P39',{exact:true}).count(),0);
  await required.getByLabel('P8',{exact:true}).uncheck();
  await field('Combine cover with a present co-teacher').uncheck();
  await field('Wildcard pattern').fill('CSV*');
  await click('Add exclusion pattern');
  await click('Add employment rule');
  await dialog.locator('.roster-rule').last().getByLabel('P8', { exact: true }).check();
  await confirm();
  const { policy } = doc;
  assert.equal(policy.peerCutoff,'05:45');
  assert.deepEqual(policy.reliefPeriods,[0,1,2,3,4,5,6,7,9,10,11,12]);
  assert.deepEqual(policy.layers[3].groups, ['HOD']);
  assert.ok(policy.layers[1].groups.includes('UT'));
  assert.equal(policy.layers[0].maxTotal, 9);
  assert.equal(policy.ranking, 'capacity');
  assert.equal(policy.layers[0].spiral, false);
  assert.equal(policy.layers[0].preferenceOrder[1], 'dailyCapacity');
  assert.ok(!policy.layers[0].preferences.includes('dailyCapacity'));
  assert.ok(!policy.layers[0].preferenceOrder.includes('annualUtilisation'));
  assert.ok(!policy.layers[0].preferences.includes('annualUtilisation'));
  assert.ok(policy.sharedCoverOff.includes('FORM'));
  assert.ok(policy.noReliefSubjects.includes('CSV*'));
  assert.ok(policy.employmentRestrictedPeriods.EO.includes(8));
  await page.getByLabel('Roster date').fill('2099-09-09');
  await click('Settings');
  assert.equal(await count.inputValue(), '4');
  assert.equal(await field('Ranking within each layer').inputValue(), 'capacity');
  await count.selectOption('1');
  await click('System rules');
  assert.equal(await required.getByRole('checkbox').count(),19);
  await required.getByLabel('P18',{exact:true}).check();
  await dialog.locator('.roster-rule').last().getByLabel('P18',{exact:true}).check();
  await confirm();
  assert.ok(doc.policy.reliefPeriods.includes(18));
  assert.ok(doc.policy.employmentRestrictedPeriods.EO.includes(18));
  assert.equal(doc.days['2099-09-09'].staff.length, 0);
  assert.equal(doc.policy.layers.length, 1);
  assert.equal(doc.policy.layers[0].groups.length, 11);
  await click('Publish');
  await field('WhatsApp for this publication').selectOption('quiet');
  await click('Review publication');
  await confirm('Publish quietly');
  assert.equal(doc.archive.at(-1).noticeMode,'quiet');
  assert.ok(doc.visibility['2099-09-09']);
  await click('Hide roster');
  await confirm('Hide roster');
  assert.deepEqual(view(doc, viewer).published, {});
  await page.getByLabel('Roster date').fill('2099-09-10');
  await click('Settings');
  await click('System rules');
  assert.equal(await required.getByRole('checkbox').count(),17);
  assert.equal(await dialog.getByText('Saved outside this timetable · P18',{exact:true}).count(),2);
  await required.getByLabel('P7',{exact:true}).uncheck();
  await confirm();
  assert.ok(doc.policy.reliefPeriods.includes(18));
  assert.ok(doc.policy.employmentRestrictedPeriods.EO.includes(18));
  await page.evaluate(([user, data]) => window.start(user, data), [viewer, view(doc, viewer)]);
  await click('Relief calculations');
  assert.doesNotMatch(
    await page.locator('main').innerText(),
    /Sensitive teacher|Apply R|Apply settings/,
  );
  assert.ok((await page.getByLabel('Preparation and marking SIUE %').isEditable()) === false);
  await click('Home');
  await click('Daily Updates');
  await click('Request relief');
  await field('Periods').fill('1-3');
  await field('Operational note (optional)').fill('Test');
  await confirm('Submit request');
  assert.equal(doc.requests[0].status, 'pending');
  assert.doesNotMatch(
    await page.locator('main').innerText(),
    /Approve|Decline|Publish|Settings|Today Only/,
  );
  await page.evaluate(([user, data]) => window.start(user, data), [admin, view(doc, admin)]);
  await click('Requests');
  await click('Approve');
  await confirm('Approve');
  assert.equal(doc.requests[0].status, 'approved');
  await click('Home');
  await click('Staff');
  await click('Add row');
  await field('TTb Name').fill('Base teacher');
  await field('Annual R given before today').fill('4');
  await field('Annual R entitlement').fill('60');
  await field('Weekly R left before today').fill('3');
  await confirm();
  const source = await page.getByLabel('Roster date').inputValue();
  const next = new Date(Date.parse(source) + 86400000).toISOString().slice(0, 10);
  await page.getByLabel('Roster date').fill(next);
  await click('Home');
  await click('Assign Relief');
  await click('Copy day');
  assert.match(await dialog.innerText(), /Base teacher/);
  assert.doesNotMatch(await dialog.innerText(), /Today Only/);
  assert.ok(!doc.days[next]);
  if (await field('Carry annual R given and entitlement').isEnabled())
    await field('Carry annual R given and entitlement').check();
  await confirm('Confirm copy');
  assert.equal(doc.days[next].staff.length, 1);
  assert.equal(doc.days[next].staff[0].name, 'Base teacher');
  assert.equal(doc.days[next].staff[0].quota, '');
  await click('Copy day');
  assert.match(await dialog.innerText(), /empty, unpublished/);
  await click('Close');
  await click('On duty SMC');
  const power = { email: 'smc@gsps.edu.sg', role: 'power' };
  await field('School email addresses, separated by commas').fill(power.email);
  await confirm();
  await page.evaluate(([user, data]) => window.start(user, data), [power, view(doc, power)]);
  assert.doesNotMatch(
    await page.locator('main').innerText(),
    /Approve|Decline|Publish|Auto relief|Today Only/,
  );
  await click('System config');
  assert.ok(await field('Number of layers').isDisabled());
  await click('Close');
  await click('My requests');
  await click('Request relief');
  await confirm('Submit request');
  assert.equal(doc.requests.at(-1).by, power.email);
  await page.getByLabel('Roster date').fill(next);
  await click('Home');
  await click('Staff');
  assert.match(await page.locator('tbody').innerText(), /Base teacher/);
  await click('Add row');
  await field('TTb Name').fill('Duty only');
  await confirm();
  await page.getByLabel('Roster date').fill(source);
  assert.doesNotMatch(await page.locator('main').innerText(), /Base teacher|Duty only|Publish/);
  assert.equal(doc.days[next].staff.length, 2);
  await click('SMC Duty Roster');
  await click('On duty SMC');
  await field('School email addresses, separated by commas').fill(viewer.email);
  await confirm();
  await page.evaluate(([user, data]) => window.start(user, data), [viewer, view(doc, viewer)]);
  await click('Relief calculations');
  assert.match(await page.locator('main').innerText(), /Sensitive teacher/);
  assert.doesNotMatch(await page.locator('main').innerText(), /Apply settings/);
  await click('Apply R');
  await field('Add missing teachers').check();
  await confirm('Confirm apply R');
  assert.equal(doc.days[source].staff.find((s) => s.id === 't1').quota, '36');
  assert.deepEqual(errors, []);
});
