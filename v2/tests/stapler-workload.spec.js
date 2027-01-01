import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

async function open(page,canApply=true) {
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://stapler.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css">'+
      '<link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://stapler.test/');
  await page.evaluate(async canApply=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const {schoolStarts}=await import('/stapler-timing-editor.js');
    const date='2099-01-05',user={role:canApply?'admin':'user',email:'example@example.org'};
    const lessons=[{id:'art',periods:'1',subject:'Art',teachers:['alias'],className:'4A',venue:'Room'}];
    const state={date,schoolPeriodStarts:schoolStarts({}),canApply,canEdit:true,canConfirm:true,requests:[],sponsors:[],revision:1,version:1,
      initialised:true,history:[],lessons,startLessons:lessons,operational:lessons,
      staff:[{id:'alias',name:'Example teacher'}],weeklyLoad:{date,week:'odd',categories:[],
        staff:[{alias:'alias',cap:10,basis:'teaching',otherDays:10,baseline:11}]}};
    const ctx={user,status(){},stapler:async ({action})=>{
      const lock={owner:user.email,expiresAt:Date.now()+120000};
      if (action==='acquire') return {...state,token:'synthetic',lock};
      if (action==='renew') return {...state,lock,weeklyLoad:window.renewedLoad};
      return state;
    }};
    sharedStapler({tools:document.querySelector('main div')},ctx,date,()=>{});
  },canApply);
}

test('STAPLER updates the selected week warning on unsaved Pit moves and undo',async ({page})=>{
  await open(page);
  const panel=page.locator('[data-weekly-load]');
  await expect(panel).toContainText('Odd week · Weekly workload · 1 above cap');
  await expect(panel.getByText(/11 periods · cap 10/)).toBeVisible();
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Start editing');
  await click('Art · 4A · Room');
  await click('Edit selected');
  await click('Move to Card Pit');
  await expect(panel).toContainText('10 periods · cap 10');
  await expect(panel).toContainText('baseline 11 · within cap');
  await click('Undo');
  await expect(panel).toContainText('11 periods · cap 10');
});

test('A sponsored editor sees no cap controls even with stale manager data',async ({page})=>{
  await open(page,false);
  await expect(page.getByRole('button',{name:'Start editing'})).toBeVisible();
  await expect(page.locator('[data-weekly-load]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Weekly workload');
});

test('Renewal removes restricted figures and recalculates regained access against the unsaved draft',async ({page})=>{
  await page.clock.install();
  await open(page);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Start editing');
  await click('Art · 4A · Room');
  await click('Edit selected');
  await click('Move to Card Pit');
  const panel=page.locator('[data-weekly-load]');
  await expect(panel).toContainText('10 periods · cap 10');
  await page.evaluate(()=>{window.renewedLoad={date:'2099-01-05',reason:'Access required for all five dates.'};});
  await page.clock.fastForward(45001);
  await expect(page.locator('main')).toContainText('Access required for all five dates.');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('cap 10');
  await expect(page.getByText('Card Pit (1)',{exact:true})).toBeVisible();
  await page.evaluate(()=>{window.renewedLoad={date:'2099-01-05',week:'odd',categories:[],
    staff:[{alias:'alias',cap:9,basis:'teaching',otherDays:10,baseline:11}]};});
  await page.clock.fastForward(45001);
  await expect(panel).toContainText('10 periods · cap 9');
  await click('Undo');
  await expect(panel).toContainText('11 periods · cap 9');
  await page.evaluate(()=>{delete window.renewedLoad;});
  await page.clock.fastForward(45001);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Weekly workload unavailable');
});

test('Original workspace updates the cap on Pit moves and removes unverified week totals on renewal',async ({page})=>{
  await page.clock.install();
  await open(page);
  await page.getByRole('button',{name:'Open STAPLER',exact:true}).click();
  const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
  const notes=frame.locator('[data-plan-warnings]');
  await expect(notes).toContainText('Weekly workload is 11 periods against a cap of 10.');
  await frame.locator('[data-pane=teacher] [data-tile]').click();
  await frame.locator('[data-pit-selected]').click();
  await expect(notes).toContainText('0 above cap');
  await expect(notes).not.toContainText('11 periods');
  await frame.locator('[data-undo]').click();
  await expect(notes).toContainText('11 periods');
  await page.evaluate(()=>{window.renewedLoad={date:'2099-01-05',reason:'Access required for all five dates.'};});
  await page.clock.fastForward(45001);
  await expect(notes).toContainText('Access required for all five dates.');
  await expect(notes).not.toContainText('11 periods');
  await expect(frame.locator('[data-pane=teacher]')).toContainText('Art');
});
