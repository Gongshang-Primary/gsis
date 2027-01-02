import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

async function open(page,role='manager') {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://local.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/roster-classic.css"><main></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return readFile(new URL('../public'+url.pathname,import.meta.url))
      .then(body=>route.fulfill({contentType:url.pathname.endsWith('.js')?'text/javascript':'text/css',body}));
  });
  await page.goto('https://local.test/');
  await page.evaluate(async role=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const user={email:'test@gsps.edu.sg',role:'user'},date='2099-01-05';
    const lessons=[{id:'art',subject:'Art',className:'4A',teachers:['a'],periods:'1',venue:''}];
    const base={date,revision:3,version:1,initialised:true,canEdit:role!=='past',canApply:role==='manager',
      canViewPast:role==='past',lessons,startLessons:lessons,operational:lessons,
      staff:[{id:'a',name:'One'},{id:'b',name:'Two'}],history:[],requests:[]};
    window.snapshot=(revision,p)=>({date,version:1,revision,checkedAt:new Date(4070872800000+revision).toISOString(),
      records:[{staffId:'a',periods:[p]}]});
    window.liveData=snapshot(3,2);
    window.changedBaseline=()=>{
      base.operational=[];
      base.canCheckOriginalPlacement=true;
      window.liveData={...snapshot(3,1),records:[{staffId:'a',periods:[1,2]}]};
    };
    window.revoke=()=>{base.canApply=false;};
    window.refresh=()=>snapshot(4,4);
    const ctx={user,status(){},stapler:async input=>{
      if (input.action==='absences') return window.refresh(input);
      if (input.action==='acquire') base.lock={owner:user.email,expiresAt:Date.now()+120000};
      return {...base,currentAbsences:window.liveData,revision:window.liveData.revision,
        token:input.action==='acquire'?'private':undefined};
    }};
    sharedStapler({tools:document.querySelector('main')},ctx,date,()=>{});
  },role);
  await expect(page.getByRole('table',{name:'Teachers timetable'})).toBeVisible();
}
const cell=(page,p)=>page.locator('td[aria-label="One P'+p+'"]');
const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();

test('A manager can refresh reported periods without losing a move, selection or lock',async({page})=>{
  await open(page);
  await expect(cell(page,2)).toContainText('Reported absent');
  await expect(page.locator('[data-absence-marker]')).toHaveCount(1);
  await click(page,'Start editing');
  await cell(page,1).getByRole('button').click();
  await cell(page,3).click();
  await cell(page,3).getByRole('button').click();
  await click(page,'Refresh absences');
  await expect(cell(page,4)).toContainText('Reported absent');
  await expect(cell(page,2)).not.toContainText('Reported absent');
  await expect(cell(page,3).getByRole('button')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'Finish editing'})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Undo'})).toBeEnabled();
  await page.getByPlaceholder('Find a teacher').fill('Two');
  await expect(page.locator('[data-absence-marker]')).toHaveCount(0);
  await page.getByPlaceholder('Find a teacher').clear();
  await expect(cell(page,4)).toContainText('Reported absent');
});

test('Wrong dates, versions, older reports and failed checks cannot mark any period. Retry recovers.',async({page})=>{
  await open(page);
  for (const [i,change] of [{date:'2099-01-06'},{version:2},{revision:2},{checkedAt:'invalid'},null].entries()) {
    await page.evaluate(change=>{window.refresh=()=>{
      if (!change) throw Error('Private data');
      return {...window.snapshot(3,7),...change};
    };},change);
    await click(page,i?'Retry absences':'Refresh absences');
    await expect(page.locator('[data-absence-marker]')).toHaveCount(0);
    await expect(page.locator('body')).toContainText('Absences not verified');
    await expect(page.locator('body')).not.toContainText('Private data');
  }
  await page.evaluate(()=>{window.refresh=()=>window.snapshot(5,6);});
  await click(page,'Retry absences');
  await expect(cell(page,6)).toContainText('Reported absent');
});

test('A later plan read supersedes an outstanding absence check',async({page})=>{
  await open(page);
  await page.evaluate(()=>{window.refresh=()=>new Promise(resolve=>{window.finish=resolve;});});
  await click(page,'Refresh absences');
  await page.evaluate(()=>{window.liveData=window.snapshot(5,6);});
  await click(page,'Refresh plan');
  await expect(cell(page,6)).toContainText('Reported absent');
  await page.evaluate(()=>window.finish(window.snapshot(4,7)));
  await expect(cell(page,7)).not.toContainText('Reported absent');
  await expect(cell(page,6)).toContainText('Reported absent');
});

for (const role of ['sponsored','past']) test(role+' views hide absence controls and markers even on a malformed response',async({page})=>{
  await open(page,role);
  await expect(page.getByRole('button',{name:'Refresh absences'})).toHaveCount(0);
  await expect(page.locator('[data-absence-marker]')).toHaveCount(0);
});

test('Recovery JSON is identical after a manager refreshes reported absences',async({page})=>{
  await open(page);
  await page.getByText('Files',{exact:true}).click();
  async function download() {
    await click(page,'Download recovery JSON');
    const pending=page.waitForEvent('download');
    await click(page,'Download JSON');
    const file=await pending;
    return JSON.parse(await readFile(await file.path(),'utf8'));
  }
  const before=await download();
  await click(page,'Refresh absences');
  await expect(cell(page,4)).toContainText('Reported absent');
  const after=await download();
  expect(after).toEqual(before);
  expect(JSON.stringify(after)).not.toMatch(/currentAbsences|checkedAt|Reported absent/);
});

test('A revoked manager loses the reports and controls on a denied refresh',async({page})=>{
  await open(page);
  await expect(cell(page,2)).toContainText('Reported absent');
  await page.evaluate(()=>{
    window.refresh=()=>{
      window.revoke();
      throw Object.assign(Error('Removed'),{status:403});
    };
  });
  await click(page,'Refresh absences');
  await expect(page.getByRole('button',{name:'Refresh absences'})).toHaveCount(0);
  await expect(page.locator('[data-absence-marker]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('One · P2');
});

test('A changed placement updates its warning on move, refresh, undo and retry without saving',async({page})=>{
  await open(page);
  await click(page,'Start editing');
  const warning=page.locator('.ops-warning').filter({hasText:'Reassign new lessons'});
  await expect(warning).toHaveCount(0);
  await cell(page,1).getByRole('button').click();
  await cell(page,2).click();
  await expect(warning).toContainText('One · P2');
  await click(page,'Undo');
  await expect(warning).toHaveCount(0);
  await click(page,'Redo');
  await expect(warning).toContainText('One · P2');
  await click(page,'Refresh absences');
  await expect(warning).toHaveCount(0);
  await page.evaluate(()=>{window.refresh=()=>{throw Error('Private details');};});
  await click(page,'Refresh absences');
  await expect(page.locator('body')).toContainText('Current absences are unavailable');
  await page.evaluate(()=>{window.refresh=()=>window.snapshot(5,2);});
  await click(page,'Retry absences');
  await expect(warning).toContainText('One · P2');
  await expect(page.locator('body')).not.toContainText('Private details');
  await expect(page.getByRole('button',{name:'Undo'})).toBeEnabled();
});
test('A verified original lesson remains valid after a baseline edit but a new period is blocked',async({page})=>{
  await open(page);
  await page.evaluate(()=>window.changedBaseline());
  await click(page,'Start editing');
  await expect(cell(page,1)).toContainText('Reported absent');
  const warning=page.getByText(/Reassign new lessons for absent teachers/);
  await expect(warning).toBeHidden();
  await cell(page,1).getByRole('button').click();
  await cell(page,2).click();
  await expect(warning).toContainText('One · P2');
  await click(page,'Undo');
  await expect(warning).toBeHidden();
});
