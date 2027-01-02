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
    window.calls=[];
    let session=0;
    const ctx={user,status(){},stapler:async ({action,token})=>{
      window.calls.push({action,token});
      if (action==='renew' && window.holdRenewal) await new Promise((resolve,reject)=>{
        window.resume=status=>status ? reject(Object.assign(Error('Old request failed'),{status})) : resolve();
      });
      const lock={owner:user.email,expiresAt:Date.now()+120000};
      if (action==='acquire') return {...state,token:'synthetic'+(++session),lock};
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

for(const status of [0,503,403]) test('Expiry keeps Pit edits after reauthorisation and a late renewal '+(status || 'success'),async ({page})=>{
  await page.clock.install();
  await open(page);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Open STAPLER');
  const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
  await frame.locator('[data-pane=teacher] [data-tile]').click();
  await frame.locator('[data-pit-selected]').click();
  await expect(frame.locator('[data-pit-cards]')).toContainText('Art');
  await page.evaluate(()=>{window.holdRenewal=true;});
  await page.clock.fastForward(45001);
  await expect.poll(()=>page.evaluate(()=>window.calls.at(-1).action)).toBe('renew');
  await page.clock.fastForward(76000);
  await expect(frame.getByText(/Editing expired/).first()).toBeVisible();
  await expect(frame.getByText(/holds the editing lock/)).not.toBeVisible();
  await expect(frame.locator('[data-export-recovery]')).not.toBeVisible();
  await frame.getByRole('button',{name:'Plan management'}).click();
  await expect(page.locator('main')).not.toContainText('Art');
  await click('Refresh plan');
  await expect(page.getByText('Card Pit (1)',{exact:true})).toBeVisible();
  await click('Start editing');
  await expect(page.getByRole('button',{name:'Finish editing'})).toBeVisible();
  await page.evaluate(code=>window.resume(code),status);
  await click('Open STAPLER');
  await expect(frame.locator('[data-pit-cards]')).toContainText('Art');
  await frame.getByRole('button',{name:'Plan management'}).click();
  await click('Finish editing');
  expect(await page.evaluate(()=>window.calls.filter(row=>row.action==='release').map(row=>row.token)))
    .toEqual(['synthetic1','synthetic2']);
  expect(await page.evaluate(()=>window.calls.filter(row=>row.action==='save'))).toEqual([]);
});

async function originalPanes(page) {
  await page.setViewportSize({width:1366,height:768});
  await open(page);
  await page.getByRole('button',{name:'Open STAPLER',exact:true}).click();
  const frame=page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
  const grid=pane=>frame.locator('[data-scroll='+pane+']');
  const toggle=pane=>frame.locator('[data-view='+pane+']').click();
  const divider=frame.locator('.planner-divider');
  const cell=(pane,n)=>grid(pane).locator('tbody [data-period="'+n+'"]');
  const offsets=()=>frame.locator('[data-scroll]').evaluateAll(panes=>panes.map(p=>p.scrollLeft));
  await expect(cell('teacher',1).locator('[data-tile]')).toContainText('Art');
  await expect(cell('class',1).locator('[data-tile]')).toContainText('Art');
  return {grid,toggle,divider,cell,offsets,frame};
}

for(const hidden of ['class','teacher']) {
  test('Original STAPLER reshowing '+hidden+' POV keeps the currently visible periods',async({page})=>{
    const {grid,toggle,offsets,cell}=await originalPanes(page);
    const shown=hidden==='class'?'teacher':'class';
    await toggle(hidden);
    await expect(grid(hidden)).toBeHidden();
    await grid(shown).hover({position:{x:240,y:50}});
    await page.mouse.wheel(360,0);
    await expect.poll(()=>grid(shown).evaluate(node=>node.scrollLeft)).toBe(360);
    await toggle(hidden);
    await expect(grid(hidden)).toBeVisible();
    await expect.poll(offsets).toEqual([360,360]);
    const left=pane=>cell(pane,9).evaluate(node=>node.getBoundingClientRect().left);
    expect(await left('teacher')).toBeCloseTo(await left('class'),0);
  });
}

test('Original STAPLER a newer pane scroll wins over queued divider events',async({page})=>{
  const {divider,offsets}=await originalPanes(page);
  for (const [pane,position] of [['class',310],['teacher',175]]) {
    // Change the pane in the same frame, before the browser delivers the
    // scroll events from the divider. Do not wait between these actions.
    const initial=await divider.evaluate((bar,{pane,position})=>{
      const doc=bar.ownerDocument;
      for (const key of ['ArrowRight','ArrowLeft'])
        bar.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
      doc.querySelector('[data-scroll="'+pane+'"]').scrollLeft=position;
      return Array.from(doc.querySelectorAll('[data-scroll]'),p=>p.scrollLeft);
    },{pane,position});
    expect(initial).toEqual(pane==='class'?[0,310]:[175,310]);
    await expect.poll(offsets).toEqual([position,position]);
  }
});

test('Original STAPLER keyboard divider and scrolled cross pane moves stay aligned',async({page})=>{
  const {grid,cell,divider,offsets,frame}=await originalPanes(page);
  const card=(pane,n)=>cell(pane,n).locator('[data-tile]');
  await card('teacher',1).click();
  await cell('class',9).click();
  await expect(card('teacher',9)).toContainText('Art');
  await card('teacher',9).click();
  await divider.press('ArrowRight');
  await expect.poll(offsets).toEqual([100,100]);
  await divider.press('ArrowLeft');
  await expect.poll(offsets).toEqual([0,0]);
  await grid('class').evaluate(node=>node.scrollLeft=310);
  await expect.poll(offsets).toEqual([310,310]);
  await card('teacher',9).dragTo(cell('class',12));
  await expect(card('class',12)).toContainText('Art');
  await expect(card('teacher',12)).toContainText('Art');
  await expect.poll(offsets).toEqual([310,310]);
  await card('class',12).press('Enter');
  await cell('teacher',10).press('Space');
  await expect(card('teacher',10)).toBeFocused();
  await expect(card('class',10)).toContainText('Art');
  await expect.poll(offsets).toEqual([310,310]);
  await frame.locator('[data-undo]').click();
  await expect(card('class',12)).toContainText('Art');
  await expect.poll(offsets).toEqual([310,310]);
});

test('Original STAPLER divider keeps lesson targets between the sticky controls',async({page})=>{
  const {grid,divider}=await originalPanes(page);
  for(const [pane,key,count] of [['class','ArrowDown',5],['teacher','ArrowUp',15]]) {
    for(let i=0;i<count;i++) await divider.press(key);
    const room=await grid(pane).evaluate(node=>{
      const top=node.querySelector('thead th').getBoundingClientRect().bottom;
      const bottom=node.querySelector('tfoot th')?.getBoundingClientRect().top ?? node.getBoundingClientRect().bottom;
      return bottom-top;
    });
    expect.soft(room,pane+' lesson space').toBeGreaterThanOrEqual(32);
  }
});

test('A card hidden by filters stays identified until the planner clears it',async({page})=>{
  const {grid,cell,frame}=await originalPanes(page);
  const selection=frame.locator('[data-selected-card]');
  await cell('teacher',1).locator('[data-tile]').click();
  await grid('teacher').locator('[data-filter]').first().fill('Missing');
  await grid('class').locator('[data-filter]').first().fill('Missing');
  await expect(frame.locator('[data-tile].selected:visible')).toHaveCount(0);
  await expect(selection).toContainText('P1 · Example teacher · Art · 4A');
  await selection.getByRole('button',{name:'Clear selection'}).click();
  await expect(selection).not.toBeVisible();
  await grid('class').locator('[data-filter]').first().fill('');
  await cell('class',3).click();
  await expect(cell('class',1)).toContainText('Art');
  await cell('class',1).locator('[data-tile]').click();
  await cell('class',3).click();
  await expect(selection).toContainText('P3 · Example teacher · Art · 4A');
  await cell('class',3).locator('[data-tile]').press('Escape');
  await expect(selection).not.toBeVisible();
  await expect(frame.locator('[data-tile].selected')).toHaveCount(0);
});
