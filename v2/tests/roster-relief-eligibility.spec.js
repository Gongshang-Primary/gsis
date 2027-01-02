import {whatsapp} from '../server/wa.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {school,date} from './relief-eligibility-fixture.mjs';

async function open(page,category,hash='assignRelief') {
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const fixture=school({after:close=>page.on('close',close)},category);
  const root='https://roster.test/v2/roster/';
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (!url.href.startsWith(root)) return route.abort();
    const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
    if (/^[\w.-]+\.(js|css|html|svg)$/.test(name))
      return route.fulfill({path:fileURLToPath(new URL('../public/'+name,import.meta.url))});
    if (name==='api/state') return route.fulfill({json:{...fixture.state(),user:fixture.admin}});
    if (name==='api/whatsapp' && ['summaryTimes','saveSummaryTimes'].includes(request.postDataJSON().operation)) {
      const school={...fixture,env:{},ctx:{storage:{transactionSync:fn=>fn()}}};
      try {
        const json=await whatsapp(school,fixture.admin,request.postDataJSON(),()=>{throw Error('No provider');});
        return route.fulfill({json});
      } catch (error) {
        return route.fulfill({status:error.status || 500,json:{error:error.message}});
      }
    }
    if (name==='api/save') {
      try {
        const data=request.postDataJSON().data;
        expect(data.days[date].reliefExclusions).toBeUndefined();
        return route.fulfill({json:fixture.save(data)});
      } catch(error) {
        errors.push(error.message);
        return route.fulfill({status:400,json:{error:error.message}});
      }
    }
    return route.fulfill({json:{}});
  });
  const goto=screen=>page.goto(root+'?date='+date+'#'+screen);
  await goto(hash);
  return {...fixture,errors,goto};
}

test('Staff lists retained teaching rows while new assignments and automated relief respect the exclusion',async({page})=>{
  const {read,errors}=await open(page,'MK','Staff');
  await page.getByText('Unavailable for new relief (1)').click();
  await expect(page.locator('details[open]')).toContainText('Teacher B');
  await expect(page.locator('tbody').first()).toContainText('Teacher B');
  await page.evaluate(()=>{location.hash='assignRelief';});
  await page.locator('.ops-absence-card button').first().click();
  await page.locator('.ops-day-period.affected').first().click();
  const list=page.locator('.ops-candidate-scroll');
  await expect(list).toContainText('Teacher C');
  await expect(list).not.toContainText('Teacher B');
  await page.getByRole('button',{name:'Auto relief',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Auto relief',exact:true}).click();
  await expect.poll(()=>read().days[date].assignments[0]?.staffId).toBe('C');
  expect(read().days[date].lessons[1].teachers).toEqual(['B']);
  expect(errors).toEqual([]);
});

test('An eligibility change flags a saved manual duty without removing it',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,read,manual,publish,goto}=await open(page,null,'Staff');
  await expect(page.locator('tbody').first()).toContainText('Teacher B');
  manual();
  publish('OSO');
  await goto('dailyNotify');
  // A hash change keeps the current response. Reload for the new edition.
  await page.reload();
  const alert=page.getByRole('alert').filter({hasText:'Check relief eligibility'});
  await expect(alert).toContainText('Teacher B P2');
  await expect(alert).toContainText('Review future cover');
  expect(read().days[date].assignments[0].staffId).toBe('B');
  expect(await alert.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
test('A family exemption explains the rule and keeps the manual candidate list on a phone',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,read,sql,goto}=await open(page,null,'Staff');
  const data=read();
  data.days[date].lessons[0].subject='TL';
  writeRoster(sql,data);
  await goto('assignRelief');
  await page.reload();
  await page.locator('.ops-absence-card button').first().click();
  const period=page.locator('.ops-day-period.affected').first();
  await expect(period).toContainText('No relief');
  await period.click();
  await expect(page.locator('.ops-period-actions')).toContainText('Tamil · No relief required');
  await expect(page.locator('.ops-candidate-scroll')).toContainText('Teacher C');
  await expect(page.getByRole('button',{name:'Return to auto'})).toHaveCount(0);
  expect(read().days[date].assignments).toEqual([]);
  expect(errors).toEqual([]);
});
for(const width of [360,1280]) test('System rules review and retain the correct teaching group exception at '+width,async({page})=>{
  await page.setViewportSize({width,height:800});
  const {read,sql,errors,goto}=await open(page,null,'Staff');
  const [old]=sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
  const plan={...JSON.parse(old.data),subjects:[{id:'tl',short:'TL',name:'Tamil'}],
    ip:{rows:[{id:'one',level:'P1',subjectId:'tl',name:'Jasmine 1'},{id:'two',level:'P2',subjectId:'tl',name:'Jasmine 2'}]}};
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  const data=read();
  data.days[date].lessons[0].subject='MTL';
  data.days[date].lessons[0].className='1A · Jasmine 1';
  writeRoster(sql,data);
  await goto('assignRelief');
  await page.reload();
  const dialog=page.getByRole('dialog',{name:/System config/});
  async function show() {
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await dialog.getByRole('button',{name:'System rules'}).click();
    const details=dialog.locator('.roster-subject-settings details');
    if(!await details.evaluate(d=>d.open)) await details.locator('summary').click();
    return details;
  }
  const details=await show();
  await expect(dialog.getByText('Teaching group exceptions',{exact:false}).first()).toBeVisible();
  await details.getByRole('button',{name:'Use published teaching groups'}).click();
  const filter=details.getByLabel('Find a teaching group');
  await filter.fill('jasmine 1');
  await expect(details.locator('section')).toHaveCount(1);
  await expect(details.locator('section')).toContainText('Tamil · No relief required');
  await details.getByLabel('Relief for Jasmine 1').selectOption('yes');
  await expect(details.locator('section')).toContainText('Tamil · Relief required');
  await details.getByLabel('Family for Jasmine 1').selectOption('malay');
  await details.getByLabel('Exceptions only').check();
  await filter.fill('');
  await expect(details.locator('section')).toHaveCount(1);
  await expect(dialog.getByRole('button',{name:'Remove family'}).nth(1)).toBeDisabled();
  const codes=dialog.getByLabel('Subject codes').first();
  await codes.fill('CL, TL');
  await expect(dialog.locator('.roster-subject-settings .error')).toContainText('only one family');
  const save=dialog.getByRole('button',{name:'Save changes'});
  await save.click();
  await expect(dialog).toBeVisible();
  await codes.fill('CL, HCL, FCL');
  await expect.poll(()=>dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(read().days[date].policy.teachingGroupOverrides).toEqual([{groupId:'one',reliefRequired:true,familyId:'malay'}]);
  await page.reload();
  await show();
  await expect(details.getByLabel('Relief for Jasmine 1')).toHaveValue('yes');
  await expect(details.getByLabel('Family for Jasmine 1')).toHaveValue('malay');
  await details.getByLabel('Relief for Jasmine 1').selectOption('');
  await details.getByLabel('Family for Jasmine 1').selectOption('');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(read().days[date].policy.teachingGroupOverrides).toEqual([]);
  expect(errors).toEqual([]);
});
test('Subject families persist without a Deploy catalogue and deleting one leaves the rest intact',async({page})=>{
  const {errors,read}=await open(page,null);
  const d=page.getByRole('dialog',{name:/System config/});
  async function edit() {
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await d.getByRole('button',{name:'System rules'}).click();
  }
  await edit();
  await d.getByRole('button',{name:'Add subject family'}).click();
  const family=d.locator('fieldset.roster-subject-row').last();
  await family.getByLabel('Family name').fill('Creative arts');
  await family.getByLabel('Subject codes').fill('art, MUSIC');
  await family.getByLabel('Default relief').selectOption('no');
  const save=d.getByRole('button',{name:'Save changes'});
  await save.click();
  await expect(d).toHaveCount(0);
  expect(read().policy.subjectFamilies.at(-1)).toMatchObject({name:'Creative arts',subjects:['ART','MUSIC'],reliefRequired:false});
  await page.reload();
  await edit();
  await expect(family.getByLabel('Family name')).toHaveValue('Creative arts');
  await family.getByRole('button',{name:'Remove family'}).click();
  await save.click();
  await expect(d).toHaveCount(0);
  expect(read().policy.subjectFamilies.map(f=>f.name)).toEqual(['Chinese','Malay','Tamil']);
  expect(errors).toEqual([]);
});
for(const width of [360,1280]) test('Duty checks are reviewed and saved independently at '+width,async({page})=>{
  await page.setViewportSize({width,height:800});
  const {sql,errors}=await open(page,null,'assignRelief');
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const parent=page.getByRole('dialog',{name:/System config/});
  await parent.getByRole('button',{name:'System rules'}).click();
  const edit=parent.getByRole('button',{name:'Edit summary times'});
  await edit.click();
  const dialog=page.getByRole('dialog',{name:'Duty SMC WhatsApp summaries'});
  const evening=dialog.getByLabel(/Previous evening/), morning=dialog.getByLabel(/^Morning/);
  const review=dialog.getByRole('button',{name:'Review times'});
  await expect(morning).toHaveValue('05:45, 06:00, 06:15');
  await expect(dialog).toContainText('Automatic dispatch is off');
  await dialog.getByText('Restore default summary times').click();
  await expect(morning).toHaveValue('05:30, 05:45, 06:00, 06:15, 06:29');
  await expect(evening).toHaveValue(/21:30$/);
  await dialog.getByText('Cancel changes').click();
  await edit.click();
  await expect(morning).toHaveValue('05:45, 06:00, 06:15');
  await morning.fill('06:30');
  await review.click();
  await expect(morning).toBeFocused();
  await expect(morning).toHaveAttribute('aria-invalid','true');
  await morning.fill('');
  await evening.fill('21:45 16:05, 16:05');
  await review.click();
  await expect(evening).toBeFocused();
  await evening.fill('21:45 16:05');
  await review.click();
  await expect(dialog).toContainText('16:05, 21:45');
  await expect(dialog).toContainText('Morning · Off');
  await dialog.getByText('Back to times').click();
  await expect(evening).toHaveValue('21:45 16:05');
  await review.click();
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
  await dialog.getByText('Save summary times').click();
  await expect(dialog).toHaveCount(0);
  await expect(parent).toContainText('Saved for all dates');
  await edit.click();
  await expect(evening).toHaveValue('16:05, 21:45');
  await expect(morning).toHaveValue('');
  await dialog.getByText('Cancel changes').click();
  await parent.getByText('Cancel',{exact:true}).click();
  expect(sql.exec("SELECT status FROM wa_jobs WHERE name='Duty SMC summary times'").map(r=>r.status)).toEqual(['updated']);
  expect(errors).toEqual([]);
});
