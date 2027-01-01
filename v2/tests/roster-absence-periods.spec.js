import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { apply, view } from '../server/suite-roster.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

const day = '2083-01-08';
const periodStarts = { ...defaultPeriodStarts, 1: '07:45' };
async function open(page, tab = 'Report', initial, savedDetails = {}, settings = {}, officer = false, absenceContacts = []) {
  const user = { email: 'tan@gsps.edu.sg', role: tab === 'Report' && !officer ? 'user' : 'admin' };
  const writes = [];
  let data = initial ? apply({ absenceEntry: initial }, settings, user, periodStarts) : settings;
  if (initial) Object.assign(data.absenceCalendar[0], savedDetails);
  await page.exposeFunction('saveRoster', (change) => {
    if (change.absenceEntry.aliases) {
      const {aliases,...base}=change.absenceEntry;
      for (const alias of aliases) data=apply({absenceEntry:{...base,alias}},data,user,periodStarts);
    } else data = apply(change, data, user, periodStarts);
    writes.push(change.absenceEntry);
    return view(data, user);
  });
  await page.route('https://roster.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-operations.css"><link rel="stylesheet" href="/roster-absence.css"><main></main>',
      });
    return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ({ day, tab, user, data, periodStarts, absenceContacts }) => {
    const { absenceCalendar } = await import('./suite-absence-calendar.js');
    const ctx = {
      user, data, periodStarts, absenceContacts,
      status() {},
      async save(change) { ctx.data = await window.saveRoster(change); },
    };
    const ui = { tools: document.querySelector('main') };
    const select = (date, draft) => absenceCalendar(ctx, ui, date, select, tab, date, draft);
    select(day);
  }, { day, tab, user, data: view(data, user), periodStarts, absenceContacts });
  return writes;
}

const reportRows = page => page.getByRole('table',{name:'Absence calendar'}).locator('tbody');
const click = (root, name) => root.getByRole('button', { name, exact: true }).click();
const selected = (root) => root.locator('[data-period][aria-pressed="true"]');
const tile = (root, p) => root.locator('[data-period="' + p + '"]');

test('report keeps separate periods across dates, checks conflicts and edits a single day', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const writes = await open(page);
  await expect(tile(page, 0)).toHaveAccessibleName('Period 0, 07:00 to 07:45');
  await expect(tile(page, 16)).toHaveAccessibleName('Period 16, 15:00 to 15:30');
  await click(page, 'Select All');
  await expect(selected(page)).toHaveCount(17);
  await click(page, 'Clear periods');
  await click(page, "I'm not available during the above selected periods");
  await expect(page.getByRole('alert')).toHaveText('Select at least one period.');
  expect(writes).toHaveLength(0);
  for (const p of [16, 2, 0]) await tile(page, p).click();
  await expect(page.locator('.absence-month')).toHaveCount(0);
  await page.getByLabel('Start date', { exact: true }).fill('2083-01-09');
  await expect(selected(page)).toHaveCount(3);
  await page.getByLabel('End date', { exact: true }).fill('2083-01-10');
  page.once('dialog', (dialog) => dialog.accept());
  await click(page, "I'm not available during the above selected periods");
  expect(writes).toHaveLength(0);
  await click(page, 'Submit absence');
  await expect(reportRows(page)).toContainText('P0, P2, P16');
  expect(writes).toEqual([{ alias: 'tan', date: '2083-01-09', until: '2083-01-10', periods: [0, 2, 16] }]);
  await tile(page, 2).click();
  await click(page, "I'm not available during the above selected periods");
  await expect(page.getByRole('alert')).toContainText('An absence already covers');
  expect(writes).toHaveLength(1);
  await click(page, 'Edit');
  const dialog = page.getByRole('dialog');
  await expect(selected(dialog)).toHaveCount(3);
  await tile(dialog, 2).click();
  page.once('dialog', async prompt => {
    expect(prompt.message()).toContain('Periods removed from the original report · P2.');
    await prompt.accept();
  });
  await click(dialog, 'Save absence');
  await expect(dialog).toHaveCount(0);
  await expect(reportRows(page)).toContainText('P0, P16');
  expect(writes[1]).toEqual({ id: expect.any(String), alias: 'tan', date: '2083-01-09', periods: [0, 16] });
});

test('school entry uses period tiles and preserves historical clock entries', async ({ page }) => {
  const writes = await open(page, 'School', { date: day, alias: 'tan', start: '07:05', end: '07:20' });
  const dialog = page.getByRole('dialog');
  await page.locator('summary').click();
  await click(page, 'Edit');
  await expect(dialog.getByLabel(/Start time/)).toHaveValue('07:05');
  await expect(dialog.locator('[data-period]')).toHaveCount(0);
  await click(dialog, 'Save absence');
  await expect(dialog).toHaveCount(0);
  expect(writes[0]).toMatchObject({ start: '07:05', end: '07:20' });
  await click(page, 'Record absence');
  await dialog.getByLabel(/School alias/).fill('lim');
  await click(dialog, 'Select All');
  await click(dialog, 'Save absence');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('table',{name:'Manage school-wide absences'}).locator('tbody')).toContainText('lim@gsps.edu.sg');
  expect(writes[1]).toEqual({ alias: 'lim', date: day, periods: Array.from({ length: 17 }, (_, p) => p) });
});

test('Report card shows the full school day and wraps the same periods on phones', async ({ page }) => {
  await page.setViewportSize({width:1600,height:900});
  const writes = await open(page);
  const entry = page.locator('[data-absence-form]');
  await expect(entry.getByText('8 Jan 2083 (Fri)',{exact:true})).toHaveCount(2);
  await expect(entry.getByLabel('Is relief required?')).toHaveValue('Yes');
  await expect(entry.getByLabel('Please specify')).toBeVisible();
  const positions = () => entry.locator('[data-period]').evaluateAll(items =>
    new Set(items.map(item=>item.offsetTop)).size);
  expect(await positions()).toBe(1);
  await tile(page,0).click();
  await tile(page,16).click();
  await expect(selected(page)).toHaveCount(2);
  await page.setViewportSize({width:360,height:760});
  expect(await positions()).toBeGreaterThan(1);
  await expect(selected(page)).toHaveCount(2);
  await expect(entry).toContainText('Unselected periods may be assigned for relief.');
  expect(writes).toHaveLength(0);
});

test('overlap compares relief and reason before offering a merge or claiming a duplicate', async ({page}) => {
  const writes = await open(page, 'Report', {date:day, alias:'tan', periods:[1]},
    {reliefRequired:false, otherReason:'Workshop'});
  const review = () => click(page, "I'm not available during the above selected periods");
  const merge = page.getByRole('button', {name:'Merge into existing'});
  await tile(page,1).click();
  await page.getByLabel('Please specify').fill('Meeting');
  await review();
  await expect(page.getByRole('alert')).not.toContainText('already saved');
  await tile(page,2).click();
  await review();
  await expect(merge).toHaveCount(0);
  await expect(page.getByText('Existing report · No relief required · Workshop')).toBeVisible();
  await expect(page.getByText('New report · Relief required · Meeting')).toBeVisible();
  await click(page, 'Edit existing');
  await expect(page.getByRole('dialog')).toBeVisible();
  await click(page.getByRole('dialog'), 'Cancel');
  await click(page, 'Edit new report');
  await page.getByLabel('Is relief required?').selectOption('No');
  await review();
  await expect(merge).toHaveCount(0);
  await page.getByLabel('Please specify').fill('  Workshop ');
  await page.getByLabel('Is relief required?').selectOption('Yes');
  await review();
  await expect(merge).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await page.getByLabel('Is relief required?').selectOption('No');
  await review();
  await merge.click();
  const preview=page.getByRole('dialog',{name:'Review absence merge'});
  await expect(preview).toContainText('After merge · P1, P2');
  await expect(preview).not.toContainText('Workshop');
  expect(writes).toHaveLength(0);
  await click(preview,'Save merged absence');
  await expect(preview).toHaveCount(0);
  await expect(reportRows(page)).toContainText('P1, P2');
  expect(writes).toEqual([{date:day,alias:'tan@gsps.edu.sg',id:expect.any(String),periods:[1,2]}]);
});

const detailType={id:'training',label:'Staff development',requiresDetail:true,allowSelectAll:true,
  todayOnly:false,allowedPeriods:null,afterMinutes:null,minStartMinutes:null};
const settings={absenceTypes:[detailType,{...detailType,id:'retired',label:'Old reason',active:false}]};

test('required reason details survive a renamed type, whitespace check and period merge',async({page})=>{
  const writes=await open(page,'Report',{date:day,alias:'tan',typeId:'training',periods:[1],otherReason:'Workshop'},{},settings);
  const type=page.getByLabel('Reason',{exact:true});
  await expect(type.locator('option')).toHaveCount(2);
  await type.selectOption('training');
  const detail=page.getByLabel('Please specify');
  await expect(detail).toBeVisible();
  await expect(detail).toHaveAttribute('maxlength','250');
  await detail.fill('    ');
  for(const p of [1,2]) await tile(page,p).click();
  await click(page,"I'm not available during the above selected periods");
  await expect(page.getByRole('alert')).toContainText('Enter reason details');
  await detail.fill(' Workshop ');
  await click(page,"I'm not available during the above selected periods");
  await click(page,'Merge into existing');
  const preview=page.getByRole('dialog',{name:'Review absence merge'});
  await expect(preview).toContainText('After merge · P1, P2');
  await expect(preview).not.toContainText('Workshop');
  expect(writes).toHaveLength(0);
  await click(preview,'Save merged absence');
  await expect(preview).toHaveCount(0);
  await expect(reportRows(page)).toContainText('P1, P2');
  await click(page,'Edit');
  await expect(page.getByRole('dialog').getByLabel('Please specify')).toHaveValue('Workshop');
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toHaveProperty('otherReason');
});

test('school record and edit prompts clear private details when the target changes',async({page})=>{
  const writes=await open(page,'School',undefined,{},settings);
  const dialog=page.getByRole('dialog');
  await click(page,'Record absence');
  await dialog.getByLabel(/School alias/).fill('teacher');
  await dialog.getByLabel('Absence type').selectOption('training');
  await tile(dialog,2).click();
  const detail=dialog.getByLabel('Please specify');
  await detail.fill('     ');
  await click(dialog,'Save absence');
  await expect(dialog).toContainText('Enter reason details');
  await detail.fill('Private detail');
  await click(dialog,'Save absence');
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);
  await page.locator('summary').click();
  await click(page,'Edit');
  await expect(detail).toHaveValue('Private detail');
  await dialog.getByLabel(/School alias/).fill('someone');
  await expect(detail).toHaveValue('');
  await click(dialog,'Save absence');
  expect(writes).toHaveLength(1);
});

test('administrator can rename legacy Others and deactivate it without losing its detail setting',async({page})=>{
  await open(page);
  await page.evaluate(async rule=>{
    const {rosterRules}=await import('./roster-rules.js');
    const {requiresDetail,...legacy}=rule;
    rosterRules({ui:document.querySelector('main'),tab:'Manage Absence Type',admin:true,
      absenceTypes:[{...legacy,label:'Others'}],save:change=>{window.saved=change;}});
  },detailType);
  await expect(page.getByLabel('Require reason details')).toBeChecked();
  await page.getByLabel('Absence type',{exact:true}).fill('Updated reason');
  await page.getByLabel('Available for new reports').uncheck();
  await click(page,'Save absence types');
  expect(await page.evaluate(()=>window.saved.absenceTypes[0])).toMatchObject({label:'Updated reason',requiresDetail:true,active:false});
});

test('report keeps private details while adding teachers and clears them on replacement or date change',async({page})=>{
  const writes=await open(page,'Report',undefined,{},settings,true);
  const input=page.getByPlaceholder('Search and add teachers');
  await input.fill('first@gsps.edu.sg');
  await click(page,'first@gsps.edu.sg');
  await page.getByLabel('Reason',{exact:true}).selectOption('training');
  const detail=page.getByLabel('Please specify');
  await detail.fill('Private');
  await input.fill('second@gsps.edu.sg');
  await click(page,'second@gsps.edu.sg');
  await expect(detail).toHaveValue('Private');
  await click(page,'Remove first@gsps.edu.sg · first@gsps.edu.sg');
  await expect(detail).toHaveValue('');
  await detail.fill('Second only');
  await page.getByLabel('Start date',{exact:true}).fill('2083-01-11');
  await expect(detail.last()).toHaveValue('');
  expect(writes).toHaveLength(0);
});

const contacts=['One','Two','Three'].map(name=>({name,email:name.toLowerCase()+'@gsps.edu.sg'}));
async function expandReason(page) {
  const writes=await open(page,'Report',undefined,{},settings,true,contacts);
  const input=page.getByPlaceholder('Search and add teachers');
  const add=async name=>{await input.fill(name);await input.press('Enter');};
  await add('one');
  await page.getByLabel('Reason',{exact:true}).selectOption('training');
  const detail=page.getByLabel('Please specify');
  await detail.fill('Private to One');
  await add('two');
  await tile(page,1).click();
  const review=()=>click(page,"I'm not available during the above selected periods");
  return {input,detail,review,writes};
}

test('adding a teacher retains the reason draft but requires confirmation before sharing it',async({page})=>{
  const {detail,review,writes}=await expandReason(page);
  const prompts=[];
  page.once('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await review();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('two@gsps.edu.sg');
  expect(prompts[0]).not.toContain('Private to One');
  await expect(detail).toHaveValue('Private to One');
  await expect(page.getByRole('button',{name:'Submit absence'})).toHaveCount(0);
  expect(writes).toHaveLength(0);
  page.once('dialog',async d=>{prompts.push(d.message());await d.accept();});
  await review();
  expect(prompts).toHaveLength(2);
  expect(writes).toHaveLength(0);
  await click(page,'Submit absence');
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({aliases:contacts.slice(0,2).map(p=>p.email),otherReason:'Private to One'});
});

test('typed addresses require review even after a small edit, while fresh details cover the current selection',async({page})=>{
  const {input,detail,review,writes}=await expandReason(page);
  await input.fill('three');
  await detail.press('End');
  await detail.press('!');
  const prompts=[];
  page.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await review();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('three@gsps.edu.sg');
  await detail.clear();
  await detail.fill('Whole team training');
  await review();
  await click(page,'Submit absence');
  await expect.poll(()=>writes.length).toBe(1);
  expect(prompts).toHaveLength(1);
  expect(writes[0]).toMatchObject({aliases:contacts.map(p=>p.email),otherReason:'Whole team training'});
});

for (const transfer of [false,true])
test('review a saved No relief report before changing '+(transfer?'teacher':'date'),async({page})=>{
  const writes=await open(page,'School',{date:day,alias:'one',periods:[2]},
    {generalNote:'Private to One',reliefRequired:false,otherReason:'Original reason'});
  await page.locator('summary').click();
  await click(page,'Edit');
  const dialog=page.getByRole('dialog');
  if (transfer) await dialog.getByLabel(/School alias/).fill('two');
  else await dialog.getByLabel('Absence date').fill('2083-01-11');
  const prompts=[];
  page.on('dialog',async d=>{
    prompts.push(d.message());
    if (prompts.length===1) await d.dismiss();
    else await d.accept();
  });
  await click(dialog,'Save absence');
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(transfer?'new teacher will require relief':'No relief stays selected');
  expect(prompts[0]).toContain(transfer?'general note will be removed':'general note moves');
  expect(prompts[0]).not.toMatch(/Private to One|Original reason/);
  await expect(dialog.getByRole('alert')).toContainText('Nothing saved');
  expect(writes).toEqual([]);
  await click(dialog,'Save absence');
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{id:expect.any(String),alias:transfer?'two':'one',date:transfer?day:'2083-01-11',periods:[2]}]);
});

test('Saving ordered absence rules updates the staff picker, hidden reasons and allowed times',async({page,context})=>{
  await open(page);
  await page.evaluate(async ({types,starts})=>{
    const {rosterRules}=await import('./roster-rules.js');
    rosterRules({ui:document.querySelector('main'),tab:'Manage Absence Type',admin:true,starts,
      absenceTypes:types,save:change=>{window.saved=change;}});
  },{types:settings.absenceTypes,starts:periodStarts});
  await click(page,'Add absence type');
  const cards=page.locator('.ops-type-card');
  const rule=cards.last();
  await rule.getByLabel('Absence type',{exact:true}).fill('School appointment');
  await rule.getByText('Timing and selection rules').click();
  await rule.getByLabel('Allow Select All').uncheck();
  await rule.getByLabel('Today only').check();
  await rule.getByLabel('Submit from').fill('06:45');
  await rule.getByLabel('Earliest period start').fill('23:59');
  await click(page,'Save absence types');
  await expect(page.getByRole('alert')).toContainText('at least one period');
  await rule.getByLabel('Earliest period start').fill('07:45');
  await rule.getByRole('button',{name:/^P2 /}).click();
  await click(rule,'Move up');
  await click(cards.nth(1),'Move up');
  await click(page,'Save absence types');
  const change=await page.evaluate(()=>window.saved);
  const saved=apply(change,settings,{role:'admin'},periodStarts);
  const staff=await context.newPage();
  await open(staff,'Report',undefined,{},saved);
  const reasons=staff.getByLabel('Reason',{exact:true});
  await expect(reasons.locator('option')).toHaveCount(3);
  await expect(reasons.locator('option').nth(1)).toHaveText('School appointment');
  await reasons.selectOption({label:'School appointment'});
  await expect(staff.getByText(/Today only.*06:45 Singapore time/)).toBeVisible();
  await expect(staff.getByRole('button',{name:'Select All',exact:true})).toHaveCount(0);
  await expect(tile(staff,0)).toBeDisabled();
  await expect(tile(staff,1)).toBeEnabled();
  await expect(tile(staff,2)).toBeDisabled();
  await reasons.selectOption('training');
  await expect(tile(staff,2)).toBeEnabled();
  await expect(staff.getByLabel('Please specify')).toBeVisible();
  await staff.close();
});

test('a narrower rule keeps saved free periods marked until removal is explicitly reviewed',async ({page})=>{
  const restricted={...detailType,requiresDetail:false,allowedPeriods:[3]};
  const unrestricted={...restricted,id:'other',label:'Other duty',allowedPeriods:null};
  const writes=await open(page,'School',{date:day,alias:'tan',typeId:restricted.id,periods:[3]},
    {periods:[3,4],generalNote:'Private duty note'},{absenceTypes:[restricted,unrestricted]});
  await page.locator('summary').click();
  await click(page,'Edit');
  const dialog=page.getByRole('dialog');
  const type=dialog.getByLabel('Absence type');
  await expect(dialog).toContainText('This reason no longer allows P4');
  await expect(tile(dialog,4)).toBeDisabled();
  await expect(tile(dialog,4)).toHaveAttribute('aria-pressed','true');
  await type.selectOption('other');
  await expect(tile(dialog,4)).toBeEnabled();
  await expect(tile(dialog,4)).toHaveAttribute('aria-pressed','true');
  await type.selectOption('training');
  await click(dialog,'Clear periods');
  await click(dialog,'Save absence');
  await expect(dialog.getByRole('alert')).toContainText('Select at least one permitted period');
  await click(dialog,'Select All');
  const prompts=[];
  page.on('dialog',async d=>{
    prompts.push(d.message());
    if(prompts.length===1) await d.dismiss(); else await d.accept();
  });
  await click(dialog,'Save absence');
  expect(prompts[0]).toContain('Periods removed from the original report · P4.');
  expect(prompts[0]).not.toContain('Private duty note');
  await expect(dialog.getByRole('alert')).toContainText('Nothing saved');
  await expect(tile(dialog,4)).toHaveAttribute('aria-pressed','true');
  expect(writes).toHaveLength(0);
  await click(dialog,'Save absence');
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([{alias:'tan',date:day,id:expect.any(String),typeId:'training',periods:[3]}]);
});
