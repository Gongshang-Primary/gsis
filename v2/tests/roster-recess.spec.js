import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date = '2099-01-05';
const plan = {id:'first',from:date,to:date,levels:[4],periodsByLevel:{4:[6,7]}};
const days = {
  [date]:{date,formClasses:[{name:'4Alpha',level:4,venue:'Room A'}],
    lessons:[{className:'4Apple, P4Alpha · Blue'},{className:'4X',groupOnly:true}],
    staff:[{id:'T',name:'Teacher A'}], assignments:[{demandId:'recess:p4alpha:6',staffId:'T'}],
    manualNoCover:['recess:4apple:7']},
  '2099-01-06':{date:'2099-01-06',schoolDay:false},
  '2099-01-07':{date:'2099-01-07',lessons:[{className:'5B'}]},
};
async function open(page,activations=[]) {
  const writes = [];
  await page.exposeFunction('savePlan', change=>{ writes.push(change); });
  await page.route('https://roster.test/**', route=>{
    const path = new URL(route.request().url()).pathname;
    if (path==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
    return route.fulfill({path:fileURLToPath(new URL('../public'+path,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({date,days,activations})=>{
    const {rosterRules} = await import('./roster-rules.js');
    rosterRules({ui:document.querySelector('main'),tab:'Recess Regression',admin:true,day:days[date],
      days,starts:{6:'10:00',7:'10:30'},save:window.savePlan,
      published:{[date]:[{id:'recess:p4alpha:6',cover:'Teacher A'}]},
      recess:{baseName:'Duty',activations}});
  },{date,days,activations});
  return writes;
}

test('recess preview follows the full date range, periods, classes and group name before save',async({page})=>{
  const writes = await open(page);
  const preview = page.locator('.ops-recess-groups');
  await page.getByLabel('Primary 4').check();
  await page.getByRole('button',{name:'P6 10:00'}).click();
  await page.getByLabel('Group name').fill('Indoor');
  await expect(preview).toContainText('4Alpha · Indoor Alpha · Room A');
  await expect(preview).toContainText('4Apple · Indoor Apple');
  await expect(preview).not.toContainText('4X');
  await page.getByLabel('To',{exact:true}).fill('2099-01-07');
  await expect(preview).toContainText('School closed');
  await expect(preview).toContainText('Primary 4 has no form classes');
  await page.getByRole('button',{name:'Activate'}).click();
  await expect(page.getByRole('alert')).toContainText('2099-01-07');
  expect(writes).toEqual([]);
  await page.getByLabel('To',{exact:true}).fill('2099-01-06');
  const untimed=page.getByRole('button',{name:'P8',exact:true});
  await untimed.click();
  await expect(preview).toContainText('P8 needs a start time');
  await untimed.click();
  await page.getByRole('button',{name:'Activate'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].recess.activations[0]).toMatchObject({from:date,to:'2099-01-06',periodsByLevel:{4:[6]}});
});

test('deactivation reviews affected assignments, overlapping plans and publication without silently clearing',async({page})=>{
  const overlap={...plan,id:'second',periodsByLevel:{4:[6]}};
  const writes=await open(page,[plan,overlap]);
  await page.getByRole('button',{name:'Deactivate'}).first().click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('4Alpha · P6 · Teacher A · Retained · Published Teacher A');
  await expect(dialog).toContainText('4Apple · P7 · No relief · Clear in Assign Relief first');
  await expect(dialog.getByRole('button',{name:'Deactivate'})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'Deactivate'}).last().click();
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(writes).toEqual([]);
  await page.getByRole('button',{name:'Deactivate'}).last().click();
  await dialog.getByRole('button',{name:'Deactivate'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes).toEqual([{recess:{baseName:'Duty',activations:[plan]}}]);
});
