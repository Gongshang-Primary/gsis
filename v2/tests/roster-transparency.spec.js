import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { quotaFixture, monday, tuesday, wednesday, owner, admin } from './roster-quota-fixture.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { defaultPolicy } from '../public/suite-roster-engine.js';
import { emptyDay } from '../public/suite-roster-policy.js';
import { publicationLabel } from '../public/roster-publication-label.js';

const root='https://roster.test/v2/roster/';
const next='2099-01-12';

async function open(page,user,tab,{failFirst=false,holdFirst,configure,onSave,history=true}={}) {
  const fixture=quotaFixture();
  const {suite,publish,data,sql}=fixture;
  let hidden,visible;
  if (history) {
    hidden=publish(monday,'8',false);
    visible=publish(monday,'7.5',true,'2');
    publish(tuesday,'0',true,'');
    publish(wednesday,'4',false);
    publish(next,'1');
  } else data.days[monday]=emptyDay(monday);
  data.policy=defaultPolicy();
  data.policy.employmentRestrictedPeriods={EO:[4,6]};
  data.days[monday].policy.employmentRestrictedPeriods={EO:[2]};
  configure?.(fixture);
  writeRoster(sql,data);
  const attempts=[],errors=[];
  page.on('close',fixture.close);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{ delete window.WebSocket; });
  await page.route('**/*',async route=>{
    const request=route.request(), url=new URL(request.url());
    if (!url.href.startsWith(root)) return route.abort();
    const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
    if (/^[\w.-]+\.(js|css|svg|html)$/.test(name))
      return route.fulfill({path:fileURLToPath(new URL('../public/'+name,import.meta.url))});
    if (name==='api/state') return route.fulfill({json:suite.run('roster','state',user)});
    if (name==='api/save' && onSave) {
      const body=request.postDataJSON();
      onSave(body);
      try {return route.fulfill({json:suite.run('roster','save',user,body)});}
      catch (e) {return route.fulfill({status:e.status||400,json:{error:e.message}});}
    }
    if (name!=='api/personal-quota') return route.abort();
    const body=request.postDataJSON();
    attempts.push(body);
    if (attempts.length===1 && failFirst) return route.fulfill({status:503,json:{error:'Try again.'}});
    const result=suite.run('roster','personal-quota',user,body);
    if (attempts.length===1 && holdFirst) await holdFirst.promise;
    return route.fulfill({json:result});
  });
  await page.goto(root+'?date='+monday+'#'+encodeURIComponent(tab));
  return {hidden,visible,attempts,errors,suite};
}

test('Apply R names the reviewed edition and stops a newer publication before changing staff',async({page})=>{
  const saves=[];
  let republish;
  const {errors}=await open(page,admin,'Relief calculations',{configure({deploy,data}){
    republish=deploy;
    data.days[monday].staff[0].quota='';
    data.days[monday].staff[1].available='';
  },onSave:body=>saves.push(body)});
  await expect(page.locator('main')).toContainText('Latest published Deploy · Private marker · edition 1');
  await page.getByRole('button',{name:'Apply R',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:/Apply R/});
  await expect(dialog).toContainText('edition 1 · Roster revision 0');
  await expect(dialog).toContainText('2 matched');
  await expect(dialog).toContainText('1 blank working schedule');
  await expect(dialog).toContainText('1 blank R');
  expect(saves).toEqual([]);
  republish();
  await dialog.getByRole('button',{name:'Confirm apply R'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Published Deploy changed');
  expect(saves.map(s=>s.quotaReview)).toEqual([{date:monday,revision:0,edition:'edition:1'}]);
  expect(errors).toEqual([]);
});

test('A dated review distinguishes zero R from blank for 96 teachers without authorising working periods',async({page})=>{
  const saves=[];
  await page.setViewportSize({width:390,height:844});
  const {errors,suite}=await open(page,admin,'Relief calculations',{history:false,configure({deploy,data,plan}){
    plan.teachers=Array.from({length:96},(_,i)=>({id:'row'+i,staffId:'staff'+i,ttbName:'Synthetic '+i,status:'Deploy'}));
    plan.ip.assignments=plan.teachers.map((t,i)=>({teacherId:t.id,subjectId:'EL',weeklyPeriods:i<37?10:48}));
    deploy();
    data.days[monday].staff=plan.teachers.map(p=>({id:p.staffId,name:p.ttbName,group:'EO',baseline:true,available:'',quota:''}));
  },onSave:body=>saves.push(body)});
  const click=()=>page.getByRole('button',{name:'Apply R',exact:true}).click();
  await click();
  const dialog=page.getByRole('dialog',{name:/Apply R/});
  await expect(dialog).toContainText('96 matched by staff ID · 0 unmatched');
  await expect(dialog).toContainText('37 positive · 59 zero · 0 unavailable');
  await expect(dialog).toContainText('96 blank R · 96 blank working schedules');
  await expect(dialog).toContainText('96 staff records will change');
  await expect(dialog.locator('tbody tr')).toHaveCount(96);
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(saves).toEqual([]);
  await click();
  await dialog.getByRole('button',{name:'Confirm apply R'}).click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  const day=suite.run('roster','state',admin).data.days[monday];
  expect(day.staff.filter(p=>p.quota==='0')).toHaveLength(59);
  expect(day.staff.filter(p=>Number(p.quota)>0)).toHaveLength(37);
  expect(day.staff.every(p=>p.available==='')).toBe(true);
  expect(errors).toEqual([]);
});

test('How relief works uses the school rules and retries an account bound calculation on a phone',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const {errors,attempts}=await open(page,owner,'Learn',{failFirst:true});
  const prompt=page.getByLabel('Explanation prompt');
  await expect(prompt).toHaveValue(/Current school rules.*2099-01-05/);
  await expect(prompt).toHaveValue(/EO P4, P6/);
  await expect(page.getByRole('button',{name:'Retry my calculations'})).toBeVisible();
  await page.getByRole('button',{name:'My calculations',exact:true}).click();
  await page.getByRole('button',{name:'Retry my calculations'}).click();
  await expect(page).toHaveURL(/#Learn$/);
  await expect(prompt).toBeVisible();
  const review=page.locator('details').filter({hasText:'My calculations'});
  await expect(review.getByRole('link',{name:'View earlier Google history (read only)'}))
    .toHaveAttribute('href','https://roster.gsps.edu.sg/archive.html');
  await expect(review).toContainText('choose My Calculations');
  await expect(review).toContainText('Current weekly relief quota · 45 R');
  await expect(review.locator('.school-equation math').last()).toHaveAttribute('aria-label',/ = 45$/);
  await expect(review).toContainText('Opening 7.5 R · 1 duty · 1 R charged');
  await expect(review).toContainText('Opening 0 R · 0 duties · 0 R charged');
  await expect(review).toContainText('Completion is unavailable');
  await expect(review).toContainText('3 dates across 2 weeks');
  await expect(review).not.toContainText(/Private marker|contact0|2099-01-07/);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual({expectedActor:owner.email,expectedRole:'user',date:monday,revision:0});
  await expect(page.getByRole('button',{name:'Apply R',exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(errors).toEqual([]);
});

test('Learn combines personal figures and current rules but copies only the explanation',async({page})=>{
  await page.setViewportSize({width:320,height:760});
  const {errors,attempts,hidden}=await open(page,owner,'Learn');
  const guide=page.locator('.roster-guide');
  const jumps=guide.getByRole('navigation');
  await jumps.getByRole('button',{name:'Business rules'}).click();
  await expect(guide.getByRole('heading',{name:'Business rules'})).toBeFocused();
  await jumps.getByRole('button',{name:'Read a log'}).click();
  await expect(guide.getByRole('heading',{name:'Understand an allocation log'})).toBeFocused();
  await jumps.getByRole('button',{name:'My calculations'}).click();
  await expect(guide).toContainText('Opening 7.5 R');
  await expect(guide).toContainText('Your workload uses about 21 of your 84 weekly periods.');
  await expect(guide).toContainText('This gives 45 R.');
  await guide.getByText('Formula and terms',{exact:true}).click();
  await expect(guide.getByText('Total teaching periods divided by eligible full time headcount')).toBeVisible();
  await expect(guide.getByText(/Calculations use full precision/)).toBeVisible();
  await expect(guide.locator('.school-equation math').last()).toBeVisible();
  await expect(guide).toContainText('PAL 3');
  await expect(guide).toContainText('FORM 2');
  const prompt=page.getByLabel('Explanation prompt');
  await expect(prompt).toHaveAttribute('readonly','');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
    value:{writeText:async text=>{window.copied=text;}},configurable:true,
  }));
  const copy=guide.getByRole('button',{name:'Copy prompt'});
  await copy.click();
  await expect(guide).toContainText('Prompt copied.');
  const text=await page.evaluate(()=>window.copied);
  expect(text).toBe(await prompt.inputValue());
  expect(text).toMatch(/EO P4, P6/);
  expect(text).toContain('Keep staff with more eligible periods available for other lessons.');
  for(const privateValue of [owner.email,hidden,'Private marker','Opening 7.5 R','contact0'])
    expect(text).not.toContain(privateValue);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await copy.click();
  await expect(guide).toContainText('Use Copy on the selected text.');
  expect(await prompt.evaluate(node=>node.value.slice(node.selectionStart,node.selectionEnd))).toBe(text);
  expect(attempts).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(errors).toEqual([]);
});

test('Learn keeps full precision at the quota boundary and explains alternatives',async({page})=>{
  const {errors}=await open(page,owner,'Learn',{configure({plan,sql,deploy,data}){
    plan.loads[0].EL='12';
    plan.teachers[0].manualOffload='0';
    sql.exec('DELETE FROM publications');
    deploy();
    data.quotaSettings.timetablePeriods=70;
  }});
  const guide=page.locator('.roster-guide');
  await expect(guide).toContainText('Your workload uses about 24 of your 84 weekly periods.');
  await expect(guide).toContainText('This gives 50 R.');
  await guide.getByText('Formula and terms',{exact:true}).click();
  await expect(guide.locator('.school-equation math').last()).toHaveAttribute('aria-label',/fᵢ × \(84 − 24\).* = 50$/);
  await guide.getByText('How preferences work',{exact:true}).click();
  await expect(guide.getByText(/Keep staff with more eligible periods available/).filter({visible:true})).toHaveCount(1);
  expect(errors).toEqual([]);
});

for (const tab of ['Learn','Relief calculations']) test('A late calculation cannot replace a newly selected week in '+tab,async({page})=>{
  const pending=Promise.withResolvers();
  const {errors,attempts}=await open(page,owner,tab,{holdFirst:pending});
  try {
    await expect.poll(()=>attempts.length).toBe(1);
    await page.getByLabel('Roster date').fill(next);
    await expect(page.getByText('Opening 1 R · 2 duties · 2 R charged')).toBeVisible();
    const done=page.waitForResponse(r=>r.url().endsWith('/api/personal-quota') && r.request().postDataJSON().date===monday);
    pending.resolve();
    await (await done).finished();
    await expect(page.locator('main')).not.toContainText('Opening 7.5 R');
    await expect(page.locator('main')).toContainText('Charges on the dates shown · 2 R');
    expect(errors).toEqual([]);
  } finally { pending.resolve(); }
});

test('Saved day rules and the same publication reference survive an earlier hidden release',async({page})=>{
  const {errors,hidden,visible,suite}=await open(page,admin,'Learn');
  await expect(page.getByLabel('Explanation prompt')).toHaveValue(/Saved day rules.*2099-01-05/);
  await expect(page.getByLabel('Explanation prompt')).toHaveValue(/EO P2/);
  await page.getByRole('button',{name:'Open allocation log'}).click();
  const label=publicationLabel(suite.run('roster','state',admin).allocationLogs.find(r=>r.id===visible));
  await expect(page.locator('main')).toContainText(label);
  await expect(page.locator('main')).not.toContainText(hidden);
  const ready=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download daily log',exact:true}).click();
  const file=await ready;
  expect(file.suggestedFilename()).toBe('2099 01Jan 05 - log.txt');
  const stream=await file.createReadStream();
  let text='';
  for await (const bytes of stream) text+=bytes.toString();
  expect(text).toContain(visible);
  expect(text).not.toContain(hidden);
  expect(text).not.toContain(tuesday);
  await page.getByRole('button',{name:'View log'}).click();
  await expect(page.getByRole('dialog')).toContainText(label);
  await page.goto(root+'?date='+monday+'#Archive');
  await page.reload();
  await expect(page.getByLabel('Publication',{exact:true}).locator('option:checked')).toHaveText(label);
  expect(errors).toEqual([]);
});
function blankStaff({data}) {
  Object.assign(data.days[monday],{
    staff:[0,1].map(i=>({name:'Private marker'+i,id:'contact'+i,baseline:true,group:'EO',quota:i?'0':'4',available:''})),
    lessons:[{id:'one',className:'1T',subject:'Math',teachers:['contact1'],periods:'3'}],
  });
}

test('phone working periods review retains hidden entries, handles restricted hours and keeps zero R',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const writes=[];
  const {errors}=await open(page,admin,'Staff',{history:false,configure:blankStaff,onSave:body=>writes.push(body)});
  await page.getByRole('button',{name:'Review working periods'}).click();
  const edit=page.getByRole('dialog',{name:/Working periods/});
  const first=page.getByLabel('Approved periods for Private marker0');
  await first.fill('1-3');
  await edit.getByText('Preview periods').click();
  await expect(edit.getByRole('alert')).toContainText('restricted periods P2');
  await first.fill('1,3-4');
  await edit.getByRole('searchbox').fill('marker1');
  await expect(first).toBeHidden();
  await page.getByLabel('Approved periods for Private marker1').fill('none');
  await expect(edit).toContainText('1 shown · 2 entered');
  expect(await edit.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await edit.getByText('Preview periods').click();
  const confirm=page.getByRole('dialog',{name:/Confirm working periods/});
  await expect(confirm).toContainText('1 working · 1 off duty · 0 unchanged');
  await expect(confirm).toContainText('P1, P3, P4');
  await confirm.getByText('Save working periods').click();
  expect(writes).toHaveLength(0);
  await confirm.getByRole('checkbox').check();
  await confirm.getByText('Save working periods').click();
  await expect(confirm).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(Object.keys(writes[0].data)).toEqual(['workingPeriods']);
  await page.reload();
  await expect(page.getByText('None confirmed',{exact:true})).toBeVisible();
  await page.getByText('Review working periods').click();
  await expect(edit).toContainText('0 blank schedules · 2 unchanged');
  await edit.locator('summary').click();
  await expect(edit.getByText('EO · R 0')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Staff workbook binds to the date and staff edition, rejects formulas and never overwrites local edits',async({page})=>{
  const writes=[];
  let publish;
  const {errors}=await open(page,admin,'Staff',{history:false,configure:f=>{blankStaff(f);publish=f.deploy;},onSave:body=>writes.push(body)});
  await page.getByText('Review working periods').click();
  const edit=page.getByRole('dialog',{name:/Working periods/});
  const downloading=page.waitForEvent('download');
  await edit.getByText('Download template').click();
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await downloading).path());
  const sheet=book.worksheets[0];
  expect(sheet.getCell('G2').numFmt).toBe('@');
  expect(sheet.getCell('A2').value).toBe(monday);
  expect(sheet.getCell('C2').value).toBe('contact0');
  const upload=async()=>edit.locator('input[type=file]').setInputFiles({name:'periods.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(await book.xlsx.writeBuffer())});
  sheet.getCell('G2').value={formula:'3+1',result:4};
  await upload();
  await expect(edit.getByRole('alert')).toContainText('plain values');
  sheet.getCell('G2').value='0,3-4';
  sheet.getCell('A3').value=tuesday;
  await upload();
  await expect(edit.getByRole('alert')).toContainText('same Roster date');
  sheet.getCell('A3').value=monday;
  sheet.getCell('F3').value='9';
  await upload();
  await expect(edit.getByRole('alert')).toContainText('Roster revision changed');
  sheet.getCell('F3').value='0';
  const first=page.getByLabel('Approved periods for Private marker0');
  await first.fill('5');
  await upload();
  await expect(edit.getByRole('alert')).toContainText('overlapping entries');
  await expect(first).toHaveValue('5');
  await first.clear();
  await upload();
  await expect(first).toHaveValue('0,3,4');
  await edit.getByText('Preview periods').click();
  const confirm=page.getByRole('dialog',{name:/Confirm working periods/});
  publish();
  await confirm.getByRole('checkbox').check();
  await confirm.getByText('Save working periods').click();
  await expect(confirm.getByRole('alert')).toContainText('Deploy changed');
  expect(writes).toHaveLength(1);
  await confirm.getByText('Back').click();
  await expect(first).toHaveValue('0,3,4');
  expect(errors).toEqual([]);
});
test('Staff distinguishes the policy default, confirmed day off, unknown source and a period override',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const saves=[];
  const {errors}=await open(page,admin,'Staff',{history:false,configure(f){
    blankStaff(f);
    const day=f.data.days[monday];
    rememberBaseline(f.sql,admin,{date:monday,week:'single',maxPeriod:16,staffIds:day.staff.map(p=>p.id)},f.data.days);
    day.staff.push({name:'Local only',id:'local',baseline:true,group:'EO',quota:'5',available:''});
  },onSave:body=>saves.push(body)});
  const staff=page.getByRole('row').filter({hasText:'Private marker0'});
  await expect(staff).toContainText('Policy default');
  await expect(page.getByRole('row').filter({hasText:'Local only'})).toContainText('Check eligibility');
  await page.getByRole('button',{name:'Review working periods'}).click();
  const review=page.getByRole('dialog',{name:/Working periods/});
  await expect(review).toContainText('2 use the relief policy default');
  await expect(review.getByText('Policy default',{exact:true})).toHaveCount(2);
  await page.screenshot({path:test.info().outputPath('regular-review.png')});
  await page.keyboard.press('Escape');
  const edit=page.getByRole('dialog',{name:'Edit teacher'});
  const change=async value=>{
    await staff.getByRole('button',{name:'Edit'}).click();
    await edit.getByLabel('Available periods',{exact:true}).fill(value);
    await edit.getByRole('button',{name:'Save changes'}).click();
  };
  await change('none');
  await expect(staff).toContainText('None confirmed');
  expect(saves[0].data.days[monday].staff[0]).toMatchObject({approvedFor:monday,available:''});
  await change('');
  await expect(edit.getByRole('alert')).toContainText('Enter NONE');
  await edit.getByRole('button',{name:'Cancel'}).click();
  expect(saves).toHaveLength(1);
  await change('DEFAULT');
  await expect(staff).toContainText('Policy default');
  expect(saves[1].data.days[monday].staff[0]).not.toHaveProperty('approvedFor');
  await change('1,4');
  await expect(staff).toContainText('1,4');
  await page.reload();
  await expect(staff).toContainText('1,4');
  expect(saves).toHaveLength(3);
  for(const body of saves) expect(JSON.stringify(body.data)).not.toContain('reliefDefaults');
  expect(errors).toEqual([]);
});
