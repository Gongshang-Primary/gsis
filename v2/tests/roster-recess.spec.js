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
async function open(page,activations=[],calendar=days,starts={6:'10:00',7:'10:30'}) {
  const writes = [];
  await page.exposeFunction('savePlan', change=>{ writes.push(change); });
  await page.route('https://roster.test/**', route=>{
    const path = new URL(route.request().url()).pathname;
    if (path==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
    return route.fulfill({path:fileURLToPath(new URL('../public'+path,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({date,days,activations,starts})=>{
    const {rosterRules} = await import('./roster-rules.js');
    rosterRules({ui:document.querySelector('main'),tab:'Recess Regression',admin:true,day:days[date],
      days,starts,save:window.savePlan,
      published:{[date]:[{id:'recess:p4alpha:6',cover:'Teacher A'}]},
      recess:{baseName:'Duty',activations}});
  },{date,days:calendar,activations,starts});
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
  await page.getByRole('button',{name:'Save name'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].recess).toEqual({baseName:'Indoor',activations:[]});
  await expect(preview).toContainText('4Alpha · Indoor Alpha · Room A');
  await page.getByRole('button',{name:'Activate'}).click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1].recess.activations[0]).toMatchObject({from:date,to:'2099-01-06',periodsByLevel:{4:[6]}});
});

test('recess edits survive a cancelled switch, clear and deactivation',async({page})=>{
  const writes=await open(page,[plan]);
  const action=name=>page.getByRole('button',{name,exact:true});
  const changes=page.getByText('Unsaved changes',{exact:true});
  await action('Edit').click();
  await expect(changes).toBeHidden();
  const period=action('P6 10:00');
  await period.click();
  await expect(changes).toBeVisible();
  await period.click();
  await expect(changes).toBeHidden();
  await page.getByLabel('Follow timetable for P4').check();
  await expect(changes).toBeVisible();
  await page.getByLabel('Follow timetable for P4').uncheck();
  await expect(changes).toBeHidden();
  await period.click();
  const prompts=[];
  for (const name of ['Edit','Clear','Deactivate']) {
    page.once('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
    await action(name).click();
    await expect(period).toHaveAttribute('aria-pressed','false');
    await expect(changes).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(prompts).toEqual(Array(3).fill('Discard unsaved changes to this recess plan?'));
  expect(writes).toEqual([]);
  await page.getByLabel('Group name').fill('Rain');
  page.once('dialog',d=>d.accept());
  await action('Clear').click();
  await expect(period).toBeHidden();
  await expect(changes).toBeVisible();
  await action('Deactivate').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Save name');
  expect(writes).toEqual([]);
  await action('Save name').click();
  await expect(changes).toBeHidden();
  expect(writes).toEqual([{recess:{baseName:'Rain',activations:[plan]}}]);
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

const fromPlan = {...plan,periodsByLevel:{},followLevels:[4]};
const followedDays = {
  ...days,
  [date]:{date,staplerDate:date,appliedRecess:{
    version:3,forms:[{name:'4A',level:4},{name:'4B',level:4}],defaults:{4:[6]},
    breaks:[{className:'P4A',periods:[8],defaultPeriods:[6]}],
  }},
  '2099-01-07':{date:'2099-01-07',lessons:[{className:'4A',periods:'2'}],baselineRecess:{4:[7]}},
};
const starts={6:'10:00',7:'10:30',8:'11:00',9:'11:30'};

test('the final review includes new dates, a closure and the source of each moved break',async({page})=>{
  const writes=await open(page,[fromPlan],followedDays,starts);
  await page.getByRole('button',{name:'Edit'}).click();
  await page.getByLabel('To',{exact:true}).fill('2099-01-07');
  await page.getByRole('button',{name:'Save changes'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('2099-01-05 · 4A · P8 · Unfilled · Retained · Applied STAPLER v3');
  await expect(dialog).toContainText('2099-01-06 · School closed. No duties.');
  await expect(dialog).toContainText('2099-01-07 · 4A · P7 · Unfilled · Added · Baseline');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(writes).toEqual([]);
  await expect(page.getByLabel('To',{exact:true})).toHaveValue('2099-01-07');
});

test('the same supervision from a second plan is not an added duty',async({page})=>{
  const overlap={...fromPlan,id:'other',from:'2099-01-07',to:'2099-01-07'};
  const writes=await open(page,[fromPlan,overlap],followedDays,starts);
  await page.getByRole('button',{name:'Edit'}).first().click();
  await page.getByLabel('To',{exact:true}).fill('2099-01-07');
  await page.getByRole('button',{name:'Save changes'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('2099-01-07 · 4A · P7 · Unfilled · Already in another plan');
  await expect(dialog).not.toContainText('Added');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].recess.activations).toEqual([{...fromPlan,to:'2099-01-07'},overlap]);
});

test('follow timetable previews individual moved breaks and dated defaults, and preserves fixed period selections',async({page})=>{
  const writes=await open(page,[],followedDays,starts);
  const preview=page.locator('.ops-recess-groups');
  await page.getByRole('checkbox',{name:'Primary 4',exact:true}).check();
  await page.getByRole('button',{name:'P6 10:00'}).click();
  await page.getByLabel('To',{exact:true}).fill('2099-01-07');
  const follow=page.getByRole('checkbox',{name:'Follow timetable for P4'});
  await follow.check();
  await expect(preview).toContainText('Applied STAPLER v3 · P8 11:00');
  await expect(preview).toContainText('Plan default v3 · P6 10:00');
  await expect(preview).toContainText('Baseline · P7 10:30');
  await expect(preview).toContainText('School closed');
  await follow.uncheck();
  await expect(page.getByRole('button',{name:'P6 10:00'})).toHaveAttribute('aria-pressed','true');
  await expect(preview).not.toContainText('STAPLER');
  await follow.check();
  await page.getByRole('button',{name:'Activate'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].recess.activations[0]).toMatchObject({periodsByLevel:{},followLevels:[4]});
});

test('editing a follow plan can switch to fixed periods and cancel without rewriting supervision',async({page})=>{
  const writes=await open(page,[fromPlan],followedDays,starts);
  await expect(page.locator('.ops-toolbar')).toContainText('Primary 4 · Follow timetable');
  await page.getByRole('button',{name:'Edit'}).click();
  const follow=page.getByRole('checkbox',{name:'Follow timetable for P4'});
  await expect(follow).toBeChecked();
  await follow.uncheck();
  await page.getByRole('button',{name:'P6 10:00'}).click();
  const save=page.getByRole('button',{name:'Save changes'});
  await save.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('4A · P8 · Unfilled · Removed');
  await expect(dialog).toContainText('4A · P6 · Unfilled · Added · Explicit periods');
  await expect(dialog).toContainText('4B · P6 · Unfilled · Retained');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(writes).toEqual([]);
  await save.click();
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].recess.activations).toEqual([{...plan,periodsByLevel:{4:[6]}}]);
});

test('follow cannot save a partial date when a class has no recess timing',async({page})=>{
  const appliedRecess={...followedDays[date].appliedRecess,defaults:{}};
  const writes=await open(page,[],{[date]:{...followedDays[date],appliedRecess}},starts);
  await page.getByRole('checkbox',{name:'Primary 4',exact:true}).check();
  await page.getByRole('checkbox',{name:'Follow timetable for P4'}).check();
  await expect(page.locator('.ops-recess-groups')).toContainText('4B has no verified recess timing');
  await page.getByRole('button',{name:'Activate'}).click();
  await expect(page.getByRole('alert')).toContainText('4B has no verified recess timing');
  expect(writes).toEqual([]);
});

test('follow identifies a clash on a later date before the administrator saves',async({page})=>{
  const later='2099-01-07';
  const calendar={...followedDays,[later]:{...followedDays[later],
    lessons:[{className:'4A, Primary 4B · Green',periods:'6-7'}]}};
  const writes=await open(page,[],calendar,starts);
  await page.getByRole('checkbox',{name:'Primary 4',exact:true}).check();
  await page.getByLabel('To',{exact:true}).fill(later);
  await page.getByRole('checkbox',{name:'Follow timetable for P4'}).check();
  const preview=page.locator('.ops-recess-groups');
  await expect(preview).toContainText('4A has a lesson during recess at P7');
  await expect(preview).toContainText('Primary 4B has a lesson during recess at P7');
  await page.getByRole('button',{name:'Activate'}).click();
  await expect(page.getByRole('alert')).toContainText(/2099-01-07.*4A.*P7/);
  expect(writes).toEqual([]);
});
