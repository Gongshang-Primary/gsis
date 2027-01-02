import { checkEquationLayout, checkLargeEquations } from './equation-layout.mjs';
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date = '2027-01-04';
async function open(page, role, suffix, selected = date) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://roster.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/suite-roster.css"><link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css"><nav id="nav"></nav><main></main><output></output>',
    });
    if (!/^\/[\w.-]+\.(?:js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public' + url.pathname, import.meta.url))});
  });
  await page.goto('https://roster.test/?date=' + selected + suffix);
  await page.evaluate(async ({date,role}) => {
    const { mount } = await import('/suite-roster.js');
    const { emptyDay } = await import('/suite-roster-policy.js');
    const day = emptyDay(date);
    day.staff = [{id:'a', name:'Example A', group:'EO',available:'1-12',quota:'4'}];
    const incoming = {id:'one',from:'Example B',to:'Example A',label:'3A P4',incoming:true,status:'pending'};
    window.writes = [];
    const ctx = {
      data:role === 'admin' ? {days:{[date]:day}} : {},
      user:{email:'example@gsps.edu.sg',role},
      exchange:{[date]:{requests:[incoming]}},
      status(text) { document.querySelector('output').textContent = text; },
      async readTimetable(target) {
        return target!==date ? {day:null} : {day:{date,staff:[{id:'teacher',name:'Example A'}],
          lessons:[{subject:'Art',className:'3A',venue:'Studio',teachers:['teacher'],periods:'2-3'}]}};
      },
      async save(data) { window.writes.push(data); ctx.data = data; },
    };
    if (role === 'admin' && location.hash === '#systemHealth') {
      ctx.rosterHealth=async()=>({slots:[],revision:7,records:4,receipts:3,bytes:5000,checked:1});
      ctx.schedulerArchive=async(month,before,kind)=>{
        if (window.denied) throw Error('Access changed.');
        if (kind==='storage') return {kind,records:3,bytes:window.mismatch?1:2700,rows:[
          {key:'stapler',records:2,bytes:1700},{key:'imports',records:1,bytes:1000}]};
        if (!month) return {kind,months:[{month:'2026-10',total:kind==='checks'?2:1}]};
        const slot=Date.parse('2026-10-01T05:45:00+08:00');
        if (window.wrongMonth) return {kind,month:'2026-11',rows:[{slot,revision:101,outcome:'wrong record'}]};
        if (kind==='reports') return {kind,month,rows:[{slot,revision:12,outcome:'Edit report'}]};
        if (kind==='mail') return {kind,month,rows:[{slot,target:'2026-10-01',people:6,outcome:'accepted'}]};
        return {kind,month,rows:[{target:'2026-10-01',slot,outcome:before?'no gaps':'draft'}],next:before?null:3};
      };
    }
    if (role === 'admin' && location.hash === '#dailyNotify') {
      ctx.data.visibility = {[date]:true};
      const external={id:'d',name:'External D',group:'Daily ad hoc',available:'1-12',quota:'4'};
      day.staff.push(external);
      ctx.adHocContacts=[external];
      const rows=[{coverStaffId:'d',period:3,className:'5A',subject:'EL',cover:'External D'}];
      ctx.data.published = {[date]:rows};
      ctx.data.archive = [{id:'release',date,rows}];
      ctx.manageDutyLink=async body=>{
        window.writes.push({op:'private',body});
        return {path:'/v2/roster/external#fixture'};
      };
      ctx.data.absenceCalendar = [{date,email:'example@gsps.edu.sg',leaveSchoolEarly:true}];
      ctx.absenceContacts = [{id:'a',email:'example@gsps.edu.sg',name:'Example A'}];
      const timingHeld = location.search.includes('bells=1');
      const failed = location.search.includes('failed=1');
      const summary = timingHeld ? 'P2 Art 3A · Earlier 08:00 to 08:30 · Now 08:10 to 08:30' : 'Cancelled P2 Art 3A';
      const review = {staff:'b',name:'Example B',recipient:'•••• 9999',template:'relief_updated',summary};
      ctx.whatsapp = async (op,body) => {
        if (op === 'publicationPreview') {
          window.preview = body;
          return {
            release:{id:'review-id',noticeMode:body.mode}, messages:[review],
            skipped:[{name:'Example C',reason:'Earlier notice · uncertain'}],
          };
        }
        if (op === 'dailyNotices') return { enabled:true, publication:'release', knownRelease:true,
          messages:[{id:'b',name:review.name,recipient:review.recipient,summary,review,
            periods:timingHeld?['P2 Art 3A']:[],timingHeld,canSend:true,status:'No send recorded',reviewId:'review-b',
            ...(failed && {status:'failed',previousRecipient:'•••• 4444',review:null})},
          {id:'c',name:'Example C',recipient:'•••• 1111',periods:['P2 Art 3A'],canSend:false,status:'uncertain'},
          {id:'a',name:'Example A',recipient:'•••• 2222',periods:['P4 Art 4A'],acknowledged:true,canSend:false,status:'accepted'},
          {id:'d',name:'External D',recipient:'',periods:['P3 EL 5A'],canSend:false,needsPrivateLink:true,
            problem:'No unique school login. Share Private duties on the duty date.',status:'No send recorded'}]};
        window.writes.push({op,body});
        return {queued:1};
      };
    }
    if (role === 'admin' && location.hash === '#home') {
      ctx.quotaInputs = { average: 30, demand: 30, headcount: 1, staff: [
        {id:'a',name:'Example A',teaching:10,form:2,pd:2,other:0,duties:0,offload:0,cap:14},
      ]};
    }
    if (location.search.includes('unclearVenue')) {
      day.staff.push(...['b','c'].map(id=>({...day.staff[0],id,name:'Example '+id})));
      day.lessons = ['a','b'].map((id,i)=>({id,subject:'PAL',className:i?'5B':'4A',teachers:[id],periods:'2',venue:'TBC'}));
      day.absences = ['a','b'].map(staff=>({id:staff,staff,periods:'2'}));
      day.assignments = [{demandId:'a_2:shared',staffId:'c',origin:'manual'}];
    }
    if (location.search.includes('reviewFixture')) {
      day.staff.push({id:'peer',name:'Example B',available:'0-16',group:'EO',quota:'4'});
      day.absences=[{id:'one',staff:'a',periods:'1-3'}];
      day.lessons=[{id:'math',subject:'Math',className:'2A',teachers:['a'],periods:'1-3'},
        {id:'art',subject:'Art',className:'3B',teachers:['peer'],periods:'2'}];
      ctx.exchange[date].proposals=[{id:'review2',from:'a',demandId:'math_2:a',period:2,combine:true,
        label:'P2 · 2A · Math',fromName:'Example A',toName:'Example B',outcome:'review',
        reason:'SMC must review both classes in Assign Relief.'}];
    }
    if (location.search.includes('peerHolds')) {
      day.peerReservations=[{staffId:'peer',periods:[1],status:'pending',
        holds:[{demandId:'math_1:a',period:1,until:Date.parse(date+'T06:00:00+08:00')}]}];
      ctx.dutyCells={watch:()=>()=>{},uncertain:()=>false};
    }
    if (location.search.includes('ruleFixture')) {
      ctx.data.absenceTypes=['Training','Appointment'].map((label,i)=>({
        id:'reason'+i,label,allowSelectAll:true,todayOnly:false,requiresDetail:false,
        allowedPeriods:null,minStartMinutes:null,afterMinutes:null,
      }));
      ctx.data.recess={baseName:'Indoor',activations:[{
        id:'first',from:date,to:date,levels:[1],periodsByLevel:{1:[3]},
      }]};
      ctx.save=async changes=>{
        if (window.failRuleSave) throw Error('Please retry this save.');
        window.writes.push(changes);
        Object.assign(ctx.data,changes);
      };
    }
    mount(document.querySelector('main'),ctx);
  },{date:selected,role});
  return errors;
}

for (const tab of ['Manage Absence Type','Recess Regression']) test('Rule drafts survive a cancelled date change, Home and save error in '+tab,async({page})=>{
  const errors=await open(page,'admin','&ruleFixture#'+encodeURIComponent(tab),'2099-01-05');
  const types=tab==='Manage Absence Type';
  const field=page.getByLabel(types?'Absence type':'Group name',{exact:true}).first();
  const save=page.getByRole('button',{name:types?'Save absence types':'Save name',exact:true});
  const date=page.getByLabel('Roster date');
  const prompts=[];
  page.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await field.fill('Edited label');
  await date.fill('2099-01-06');
  await expect(date).toHaveValue('2099-01-05');
  await expect(field).toHaveValue('Edited label');
  await page.evaluate(()=>{window.failRuleSave=true;});
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Please retry this save.');
  await page.getByRole('button',{name:'Home',exact:true}).first().click();
  await expect(field).toHaveValue('Edited label');
  expect(prompts).toHaveLength(2);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await page.evaluate(()=>{window.failRuleSave=false;});
  await save.click();
  await expect.poll(()=>page.evaluate(()=>window.writes.length)).toBe(1);
  await date.fill('2099-01-06');
  await expect(date).toHaveValue('2099-01-06');
  await expect(field).toHaveValue('Edited label');
  expect(prompts).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('Absence type changes warn on leaving only while different from saved rules', async({page})=>{
  const errors=await open(page,'admin','&ruleFixture#Manage%20Absence%20Type','2099-01-05');
  const changes=page.getByText('Unsaved changes',{exact:true});
  const first=page.locator('.ops-type-card').first();
  const second=page.locator('.ops-type-card').last();
  const wouldBlock=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  await first.getByText('Move down').click();
  await expect(changes).toBeVisible();
  expect(await wouldBlock()).toBe(true);
  await second.getByText('Move up').click();
  await expect(changes).toBeHidden();
  expect(await wouldBlock()).toBe(false);
  const handle=first.locator('.ops-drag-handle');
  await handle.hover();
  await page.mouse.down();
  const target=await second.locator('.ops-drag-handle').boundingBox();
  await page.mouse.move(target.x+4,target.y+4,{steps:12});
  await page.mouse.up();
  await expect(first.getByLabel('Absence type')).toHaveValue('Appointment');
  await expect(changes).toBeVisible();
  await second.getByText('Move up').click();
  await first.getByText('Timing and selection rules').click();
  const period=first.locator('.ops-period').first();
  await period.click();
  await expect(changes).toBeVisible();
  await period.click();
  await expect(changes).toBeHidden();
  const active=first.getByLabel('Available for new reports');
  await active.uncheck();
  await expect(changes).toBeVisible();
  await active.check();
  await expect(changes).toBeHidden();
  await page.getByText('Add absence type',{exact:true}).click();
  await expect(changes).toBeVisible();
  page.once('dialog',d=>d.accept());
  await page.getByLabel('Roster date').fill('2099-01-06');
  await expect(page.locator('.ops-type-card')).toHaveCount(2);
  expect(await wouldBlock()).toBe(false);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('A partly typed absence time cannot silently remove a restriction',async({page})=>{
  const errors=await open(page,'admin','&ruleFixture#Manage%20Absence%20Type','2099-01-05');
  const card=page.locator('.ops-type-card').first();
  await card.locator('summary').click();
  const field=card.getByLabel('Submit from');
  await field.focus();
  await page.keyboard.press('0');
  await page.keyboard.press('9');
  expect(await field.evaluate(f=>f.validity.badInput)).toBe(true);
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))).toBe(true);
  page.once('dialog',d=>d.dismiss());
  await page.getByRole('button',{name:'Home',exact:true}).first().click();
  expect(await field.evaluate(f=>f.validity.badInput)).toBe(true);
  await page.getByText('Save absence types',{exact:true}).click();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await expect(page.getByRole('alert')).toContainText('Complete or clear');
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeVisible();
  await card.getByText('Move down').click();
  await expect(card.getByLabel('Absence type')).toHaveValue('Training');
  await field.fill('09:30');
  await page.getByText('Save absence types',{exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.writes[0]?.absenceTypes[0].afterMinutes)).toBe(570);
  await card.locator('summary').click();
  await field.focus();
  await page.keyboard.press('Backspace');
  expect(await field.evaluate(f=>f.validity.badInput)).toBe(true);
  await page.getByText('Save absence types',{exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Complete or clear');
  expect(await page.evaluate(()=>window.writes.length)).toBe(1);
  await field.fill('09:30');
  await expect(page.getByText('Unsaved changes',{exact:true})).toBeHidden();
  expect(errors).toEqual([]);
});

test('teacher opens a direct peer request on a phone and can search permitted tasks', async ({page}) => {
  await page.setViewportSize({width:360,height:780});
  const errors = await open(page,'user','&peerRequest=one#myReliefDuties');
  await expect(page.locator('tbody')).toContainText('3A P4');
  await expect(page.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Home',exact:true}).click();
  const report = page.getByRole('button',{name:'Report Absence',exact:true});
  await expect(report).toBeVisible();
  await expect(report).toHaveAccessibleDescription('Choose dates and periods');
  await expect(page.getByRole('button',{name:'Custom Notifications'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Assign Relief'})).toHaveCount(0);
  const search = page.getByRole('searchbox',{name:'Find a Roster task'});
  await search.fill('missingtaskzzz');
  await expect(page.getByText('No matching tasks.')).toBeVisible();
  await expect(page.locator('.function-divider')).toBeHidden();
  await search.fill('my duties');
  await expect(page.locator('.function-tile:visible')).toHaveCount(1);
  await search.press('Enter');
  await expect(page.locator('h2')).toHaveText('My Relief Duties');
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('admin stages old balances and confirms changes for the selected date only', async ({page}) => {
  const errors = await open(page,'admin','#openingBalances');
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('Paste balances');
  await page.getByLabel('Pasted balances').fill('Example A\t9\t5\t2027-01-03');
  await click('Apply to draft');
  await expect(page.getByLabel('Example A · Annual R quota')).toHaveValue('9');
  await expect(page.getByLabel('Example A · Annual R given')).toHaveValue('5');
  await expect(page.getByLabel('Example A · Weekly R left')).toHaveValue('4');
  await click('Save opening balances');
  await expect(page.getByRole('dialog')).toContainText('Review balances · ' + date);
  await click('Save changes');
  await page.getByLabel('Reason for this change').fill('Reconciled with original');
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  await click('Save changes');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const results = await page.evaluate(() => window.writes);
  expect(results).toHaveLength(1);
  expect(Object.keys(results[0])).toEqual(['openingBalance']);
  const {requestId,...saved}=results[0].openingBalance;
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  const edit={id:'a',before:'',source:'paste',dated:true,reference:''};
  expect(saved).toEqual({date,through:'2027-01-03',confirmed:true,reason:'Reconciled with original',edits:[
    {...edit,field:'given',after:'5'},{...edit,field:'entitlement',after:'9'},
  ]});
  expect(errors).toEqual([]);
});

test('Staff can search the released timetable and no draft controls or prior results survive a date change', async ({page})=>{
  const errors=await open(page,'user','#timetable');
  const search=page.locator('#nameSearch');
  await search.fill('ample');
  await search.press('Enter');
  await expect(page.locator('.roster-timetable')).toContainText('Studio');
  await expect(page.getByRole('button',{name:'Edit lessons'})).toHaveCount(0);
  await page.locator('input[type=date]').first().fill('2027-01-05');
  await expect(page.getByText('Timetable not yet available for this date.')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Studio');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Daily Notify distinguishes a failed destination from the proposed number',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  const errors=await open(page,'admin','&failed=1#dailyNotify');
  await page.getByRole('button',{name:'WhatsApp status'}).click();
  const report=page.getByRole('dialog',{name:'WhatsApp · '+date});
  await expect(report).toContainText('failed at •••• 4444');
  await report.getByRole('button',{name:'Review message'}).click();
  const review=page.getByRole('dialog',{name:'Send published relief?'});
  await expect(review).toContainText('Example B · •••• 9999');
  await expect(review).toContainText('Previous status · failed at •••• 4444');
  expect(await review.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Daily Notify identifies a held bell change and requires review before releasing reminders', async ({page}) => {
  await page.setViewportSize({width:360,height:780});
  const errors = await open(page,'admin','&bells=1#dailyNotify');
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('WhatsApp status');
  const status = page.getByRole('dialog',{name:'WhatsApp · '+date});
  await expect(status).toContainText('Bell change · Reminders paused');
  await expect(status).toContainText('ask the teacher to acknowledge');
  await click('Review unsent changes (1)');
  const review = page.getByRole('dialog',{name:'Review WhatsApp changes'});
  await expect(review).toContainText('Earlier 08:00 to 08:30 · Now 08:10 to 08:30');
  await expect(review).toContainText('resumes scheduled reminders');
  await review.getByRole('button',{name:'Cancel'}).click();
  await click('Review message');
  const single = page.getByRole('dialog',{name:'Send published relief?'});
  await expect(single).toContainText('resumes scheduled reminders');
  await expect(single).toContainText('Example B · •••• 9999');
  expect(await single.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await single.getByRole('button',{name:'Send WhatsApp'}).click();
  expect(await page.evaluate(()=>window.writes)).toEqual([{
    op:'dailySend',body:{date,publication:'release',staff:'b',reviewId:'review-b',recipient:'•••• 9999',
      status:'No send recorded',requestId:expect.any(String)},
  }]);
  expect(errors).toEqual([]);
});

test('Daily Notify reviews only unsent changes, including the last cancelled duty', async ({page}) => {
  await page.setViewportSize({width:375,height:780});
  const errors = await open(page,'admin','#dailyNotify');
  await expect(page.locator('[data-lse-notices]')).toContainText('Example A');
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('WhatsApp status');
  await click('Review unsent changes (1)');
  const review = page.getByRole('dialog',{name:'Review WhatsApp changes'});
  await expect(review).toContainText('Cancelled P2 Art 3A');
  await expect(review).not.toContainText('Example C');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await click('Queue 1 WhatsApp message');
  await expect(page.locator('output')).toContainText('Queued 1');
  expect(await page.evaluate(()=>window.writes)).toEqual([{
    op:'dailyBatch',body:{date,publication:'release',requestId:expect.any(String),
      reviews:[{staff:'b',name:'Example B',recipient:'•••• 9999',template:'relief_updated',summary:'Cancelled P2 Art 3A'}]},
  }]);
  expect(errors).toEqual([]);
});

for (const mode of ['changed','all','quiet']) {
  test('Publish relief reviews ' + mode + ' on a phone before making anything visible', async ({page}) => {
    await page.setViewportSize({width:360,height:780});
    const errors = await open(page,'admin','#dailyNotify');
    await page.getByRole('button',{name:'Publish',exact:true}).click();
    const choose=page.getByRole('dialog',{name:'Publish relief'});
    const audience=choose.getByLabel('WhatsApp for this publication');
    await expect(audience).toHaveValue('changed');
    await audience.selectOption(mode);
    await choose.getByRole('button',{name:'Review publication'}).click();
    const review=page.getByRole('dialog',{name:'Review publication'});
    await expect(review).toContainText(date);
    await expect(review).toContainText('editor names');
    expect(await page.evaluate(()=>window.writes)).toEqual([]);
    if (mode === 'quiet') {
      await expect(review).toContainText('No WhatsApp');
      await expect(review).toContainText('review the affected teachers in Daily Notify');
      expect(await page.evaluate(()=>window.preview)).toBeUndefined();
    } else {
      await expect(review).toContainText('Example B · •••• 9999');
      await expect(review).toContainText('Cancelled P2 Art 3A');
      await expect(review).toContainText('Earlier notice · uncertain');
      expect(await page.evaluate(()=>window.preview)).toEqual({date,mode});
    }
    expect(await review.evaluate(d=>d.scrollWidth <= d.clientWidth+1)).toBe(true);
    await review.getByRole('button',{name:mode==='quiet'?'Publish quietly':'Publish and queue 1'}).click();
    await expect(review).toHaveCount(0);
    const [saved]=await page.evaluate(()=>window.writes);
    expect(saved.archive).toHaveLength(2);
    expect(saved.archive[1]).toMatchObject({noticeMode:mode,date,id:mode==='quiet'?expect.any(String):'review-id'});
    expect(JSON.stringify(saved)).not.toContain('9999');
    expect(errors).toEqual([]);
  });
}

test('Acknowledgement totals exclude cancellations and do not change under search. Private duties stay manual.', async ({page})=>{
  await page.clock.setFixedTime(new Date(date+'T08:00:00+08:00'));
  await page.setViewportSize({width:375,height:780});
  const errors=await open(page,'admin','#dailyNotify');
  await page.getByRole('button',{name:'WhatsApp status'}).click();
  const dialog=page.getByRole('dialog',{name:'WhatsApp · '+date});
  await expect(dialog).toContainText('1 of 3 acknowledged · 2 pending');
  const search=dialog.getByRole('searchbox',{name:'Find a relief teacher'});
  await search.fill('tern');
  await expect(dialog).not.toContainText('Example B');
  await expect(dialog).toContainText('1 of 3 acknowledged · 2 pending');
  await expect(dialog).toContainText('Review unsent changes (1)');
  await expect(dialog).toContainText('No unique school login');
  await search.fill('');
  await dialog.getByLabel('Show teachers').selectOption('pending');
  await expect(dialog).not.toContainText('Example A');
  await expect(dialog).not.toContainText('Example B');
  await expect(dialog).toContainText('Example C');
  await dialog.getByRole('button',{name:'Private duties'}).click();
  const link=page.getByRole('dialog',{name:'Private duties · External D'});
  await expect(link).toContainText('registered mobile number');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await link.getByRole('button',{name:'Create new link'}).click();
  await expect(link.getByLabel('Private link')).toHaveValue('https://roster.test/v2/roster/external#fixture');
  expect(await page.evaluate(()=>window.writes)).toEqual([
    {op:'private',body:{action:'issue',date,staff:'d',publication:'release'}},
  ]);
  expect(errors).toEqual([]);
});

test.describe('Roster at high pixel density', () => {
  test.use({ deviceScaleFactor: 2 });
  test('Relief formulas and labels stay inside the guide and worked example at 200% text', async ({ page }) => {
    await open(page, 'admin', '#home');
    await page.getByRole('button', {name: 'Relief calculations', exact: true}).click();
    await checkLargeEquations(page, page.locator('.quota-guide, .quota-worked, .school-equation'));
    await page.setViewportSize({width: 320, height: 640});
    const formula = page.locator('.quota-worked .school-math').last();
    await page.locator('.quota-guide summary').focus();
    for (let i = 0; i < 80 && !await formula.evaluate(n => n === document.activeElement); i++)
      await page.keyboard.press('Tab');
    await expect(formula).toBeFocused();
    const edges = () => formula.evaluate(node => {
      const sheet = node.closest('.sheet-scroll');
      const {left, right, top, height} = node.getBoundingClientRect();
      const visible = [left + 3, right - 3].every(x => node.contains(document.elementFromPoint(x, top + height / 2)));
      return {visible, sheet: sheet.scrollLeft, position: node.scrollLeft, max: node.scrollWidth - node.clientWidth};
    });
    const initial = await edges();
    expect(initial.visible).toBe(true);
    expect(initial.max).toBeGreaterThan(0);
    // Extra arrow presses at either edge must not scroll the teacher table.
    for (const [key, position] of [['ArrowRight', initial.max], ['ArrowLeft', 0]]) {
      for (let count = 0; count < 30; count++) await page.keyboard.press(key);
      // The two integer widths round independently at fractional CSS pixels.
      // Check the actual end glyph, the pinned sheet and the scroll position.
      await expect.poll(async () => {
        const edge = await edges();
        const exposed = await formula.evaluate((node, right) => {
          const tokens = node.querySelectorAll('mi,mn,mo,mtext');
          const glyph = tokens[right ? tokens.length - 1 : 0].getBoundingClientRect();
          const box = node.getBoundingClientRect();
          return glyph.left >= box.left - 1 && glyph.right <= box.right + 1;
        }, key === 'ArrowRight');
        return { ...edge, position: Math.abs(edge.position - position) <= 1, exposed };
      }).toEqual({...initial, position: true, exposed: true});
    }
    // Keep the existing focus through rotation. No new Tab should be needed.
    for (const [width,height] of [[700,320],[320,640],[320,320],[320,640]]) {
      await page.setViewportSize({width,height});
      await expect.poll(async () => (await edges()).visible).toBe(true);
      await expect(formula).toBeFocused();
    }
    // Let the final rotation resize observer run before starting an independent scroll.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // Moving the outer sheet by hand must not trigger a scroll back.
    await formula.evaluate(node => { node.closest('.sheet-scroll').scrollLeft = 0; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect((await edges()).sheet).toBe(0);
    // After focus leaves, resizing cannot pull the sheet to the old equation.
    const summary = page.locator('.quota-guide summary');
    await summary.focus();
    await page.setViewportSize({width:390,height:740});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(summary).toBeFocused();
    expect((await edges()).sheet).toBe(0);
  });
});

test('Shared STAPLER comes first and weekly relief explains each variable before use', async ({page}) => {
  const errors = await open(page,'admin','#home');
  await expect(page.locator('.priority-functions')).toContainText('Shared STAPLER');
  await expect(page.locator('.priority-functions')).not.toContainText('Download STAPLER');
  await page.getByRole('button',{name:'Relief calculations',exact:true}).click();
  const guide = page.locator('.quota-guide');
  await expect(guide.locator('dl')).toContainText('Teaching periods for teacher i');
  await expect(guide.locator('dl ~ .school-equation math')).toHaveCount(4);
  await expect(page.locator('.quota-worked math').last()).toHaveAttribute('aria-label',/ = 2$/);
  for (const width of [320,360,1280]) {
    await page.setViewportSize({width,height:800});
    await checkEquationLayout(page.locator('.school-equation math'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.locator('.quota-worked').evaluate(box =>
      box.getBoundingClientRect().right <= box.closest('td').getBoundingClientRect().right)).toBe(true);
  }
  expect(errors).toEqual([]);
});


for (const hidden of [false,true]) test('Roster keeps the chosen date over Singapore midnight ' +
  (hidden ? 'when a background tab regains focus' : 'in a visible tab'), async ({page}) => {
  await page.setViewportSize({width:390,height:810});
  await page.clock.install({time:new Date('2026-12-31T15:59:00Z')});
  const errors = await open(page,'user','#home','2026-12-31');
  await page.clock.pauseAt(new Date('2026-12-31T15:59:55Z'));
  const search = page.getByRole('searchbox',{name:'Find a Roster task'});
  await search.fill('my duties');
  const notice = page.locator('.roster-date-notice');
  await expect(notice).toBeHidden();
  await expect(page.locator('.roster-duty-date')).toHaveText('today');
  if (hidden) await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(6000);
  if (hidden) await page.evaluate(() => {
    delete document.hidden;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('2027-01-01');
  await expect(notice).toContainText('2026-12-31');
  await expect(page.locator('.roster-duty-date')).toHaveText('on this date');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('my duties');
  await expect(page.getByLabel('Roster date')).toHaveValue('2026-12-31');
  await search.press('Enter');
  await expect(notice).toBeVisible();
  await page.getByLabel('Roster date').fill('2027-01-01');
  await expect(notice).toBeHidden();
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('A midnight reminder leaves the selected day and an unfinished balance edit intact', async ({page}) => {
  await page.clock.install({time:new Date('2027-01-04T15:59:00Z')});
  const errors = await open(page,'admin','#openingBalances');
  await page.clock.pauseAt(new Date('2027-01-04T15:59:55Z'));
  const original = page.url();
  const quota = page.getByLabel('Example A · Annual R quota');
  await quota.fill('17');
  await page.clock.runFor(6000);
  await expect(page.locator('.roster-date-notice')).toContainText('2027-01-05');
  await expect(quota).toBeFocused();
  await expect(quota).toHaveValue('17');
  await expect(page).toHaveURL(original);
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Daily Notify can review working groups by either teacher without selecting recipients',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const errors=await open(page,'admin','&reviewFixture#dailyNotify','2099-01-05');
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Review by teacher');
  const panel=page.getByRole('dialog');
  await expect(panel.getByRole('heading',{name:'Unfilled'})).toBeVisible();
  await click('By absent teacher');
  await expect(panel.getByRole('heading',{name:'Example A'})).toBeVisible();
  await expect(panel).toContainText('P2 · 2A · Math');
  await panel.getByRole('searchbox').fill('3C');
  await expect(panel).toContainText('No matches');
  await panel.getByRole('searchbox').fill('2A');
  await expect(panel.locator('article')).toHaveCount(1);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await click('Close');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('The full Assign Relief route selects the proposed class and leaves the decision to SMC',async({page})=>{
  const errors=await open(page,'admin','&reviewFixture&proposal=review2#assignRelief','2099-01-05');
  await page.getByText(/Scheduled drafts ·/).click();
  await expect(page.getByText(/Saved manual choices stay in place/)).toBeVisible();
  await expect(page.getByRole('heading',{name:'Example A',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Assign Teacher · P2'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Combine Example B for P2'})).toBeVisible();
  await expect(page).not.toHaveURL(/proposal=/);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('review a local CSV on a phone, cancel, apply only a match and download a private draft',async({page})=>{
  await page.setViewportSize({width:375,height:740});
  const errors=await open(page,'admin','#openingBalances');
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const csv=Buffer.from('Example A,9,5,2027-01-03\nUnknown,0,2,2027-01-03');
  const dialog=page.getByRole('dialog');
  for (const choice of ['Cancel','Apply 1 matched only']) {
    await click('Paste balances');
    await page.getByLabel('Open a CSV or tab separated file').setInputFiles({name:'sample.csv',mimeType:'text/csv',buffer:csv});
    await expect(dialog).toContainText('Unknown · No matching teacher');
    await expect(dialog).toContainText('Blank → 9');
    expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
    await click(choice);
    await expect(page.getByLabel('Example A · Annual R quota')).toHaveValue(choice==='Cancel'?'':'9');
  }
  await expect(page.getByLabel('Example A · Weekly R left')).toHaveValue('4');
  await click('Export opening CSV');
  const pending=page.waitForEvent('download');
  await click('Download CSV');
  const file=await pending;
  expect(file.suggestedFilename()).toBe('GSiS-opening-balances-2027-01-04.csv');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Storage separates corrected reports from relay acceptance and verifies monthly results',async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  const errors=await open(page,'admin','#systemHealth');
  await page.getByRole('button',{name:'Storage and monthly checks'}).click();
  const dialog=page.getByRole('dialog');
  const kind=dialog.getByLabel('Record type');
  const month=dialog.getByRole('button',{name:'2026-10 · 1'});
  await kind.selectOption('reports');
  await month.click();
  await expect(dialog.getByRole('listitem')).toContainText('Revision 12 · Edit report');
  await kind.selectOption('mail');
  await month.click();
  await expect(dialog.getByRole('listitem')).toContainText('accepted · 6 recipients');
  await expect(dialog).not.toContainText('Revision 12');
  await expect(dialog).toContainText('does not confirm delivery');
  await page.evaluate(()=>{window.wrongMonth=true;});
  await month.click();
  await expect(dialog.getByRole('alert')).toContainText('could not be verified');
  await expect(dialog.getByRole('listitem')).toHaveCount(0);
  await expect(dialog).not.toContainText('wrong record');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Storage opens monthly receipts on a phone and clears results if access changes',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  const errors=await open(page,'admin','#systemHealth');
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Storage and monthly checks');
  await click('2026-10 · 2');
  await click('More records');
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog).toContainText('no gaps');
  await page.evaluate(()=>{window.denied=true;});
  await click('2026-10 · 2');
  await expect(dialog.getByRole('alert')).toHaveText('Access changed.');
  await expect(dialog.getByRole('listitem')).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Assign Relief reviews earlier shared decisions with placeholder venues before releasing them',async({page})=>{
  const errors = await open(page,'admin','&unclearVenue#assignRelief','2099-01-05');
  await expect(page.getByRole('alert').filter({hasText:'4A + 5B'})).toContainText('TBC');
  await page.getByRole('button',{name:'Release earlier decision'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await page.getByRole('button',{name:'Release earlier decision'}).click();
  await dialog.getByRole('combobox').selectOption('a_2:shared');
  await dialog.getByRole('button',{name:'Confirm release'}).click();
  await expect(page.getByText('Review shared cover before publishing')).toHaveCount(0);
  const [save] = await page.evaluate(()=>window.writes);
  expect(save.days['2099-01-05'].assignments).toEqual([]);
  expect(save.days['2099-01-05'].absences).toHaveLength(2);
  expect(save.overrideClear.demandId).toBe('a_2:shared');
  expect(errors).toEqual([]);
});

test('Storage breakdown separates retained plans and uploads and clears stale totals on a phone',async({page})=>{
  await page.setViewportSize({width:360,height:760});
  const errors=await open(page,'admin','#systemHealth');
  await page.getByRole('button',{name:'Storage and monthly checks'}).click();
  const dialog=page.getByRole('dialog');
  const kind=dialog.getByLabel('Record type');
  await expect(kind.locator('option[value=storage]')).toHaveCount(1);
  await kind.selectOption('storage');
  const table=dialog.getByRole('table',{name:'Stored Roster data'});
  await expect(table.getByRole('row',{name:/STAPLER revisions/})).toContainText('1,700');
  await expect(table.getByRole('row',{name:/Baseline imports/})).toContainText('1,000');
  await expect(table.getByRole('row',{name:/Total/})).toContainText('2,700');
  await expect(dialog.getByText(/older than 30 days/)).toBeHidden();
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await kind.selectOption('checks');
  await expect(table).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'2026-10 · 2'})).toBeVisible();
  await page.evaluate(()=>{window.mismatch=true;});
  await kind.selectOption('storage');
  await expect(dialog.getByRole('alert')).toContainText('could not be verified');
  await expect(table).toHaveCount(0);
  await page.evaluate(()=>{window.mismatch=false;});
  await dialog.getByRole('button',{name:'Retry'}).click();
  await expect(table).toBeVisible();
  await page.evaluate(()=>{window.denied=true;});
  await kind.selectOption('mail');
  await expect(dialog.getByRole('alert')).toHaveText('Access changed.');
  await expect(table).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});
for (const view of ['assignRelief','classView']) test('Duty view releases pending cover on the school clock · '+view,async({page})=>{
  await page.clock.install({time:new Date(date+'T05:59:00+08:00')});
  const errors=await open(page,'admin','&reviewFixture&peerHolds#'+view);
  const planning=view==='assignRelief';
  const first=page.locator(planning?'.ops-day-period':'.roster-class-slot button').first();
  await expect(first).toContainText(planning?'Pending · 06:00 SGT':'Pending colleague');
  if (planning) {
    await expect(page.locator('.ops-absence-bank')).toContainText('1 awaiting colleague');
    await expect(page.locator('.ops-absence-fraction')).toHaveText('3');
    await expect(page.locator('.ops-assign-panel')).toHaveCount(0);
  }
  await page.clock.fastForward(60000);
  await expect(first).not.toContainText('Pending');
  if (planning) {
    await expect(page.locator('.ops-assign-panel')).toBeVisible();
    await expect(page.locator('.ops-absence-fraction')).toHaveText('3');
    await expect(page.locator('.ops-absence-bank')).not.toContainText('awaiting colleague');
  }
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  expect(errors).toEqual([]);
});
