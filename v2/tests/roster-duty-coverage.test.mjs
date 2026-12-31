import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { dutyCoverage } from '../public/roster-duty-coverage.js';

const a='example.a@gsps.edu.sg', b='example.b@gsps.edu.sg';
const contacts=[
  {name:'Amal',email:a,id:'private ID'}, {name:'Bo',email:b}, {name:'Unlisted',email:'other@gsps.edu.sg'},
];
const from='2024-02-28', to='2024-03-06';
const roster={
  [from]:[b,a], '2024-02-29':[a,b], '2024-03-01':[a],
  '2024-03-02':[b], '2024-03-04':[a,b], [to]:[b],
};

test('Historical duty runs count selected dates only and preserve each handover',()=>{
  const before=structuredClone(roster);
  assert.deepEqual(dutyCoverage(roster,contacts,from,to,{weekdays:true,exclude:'2024-03-01'}),{
    selected:5,covered:4,uncovered:1,
    runs:[
      {start:from,end:'2024-03-04',count:3,officers:['Amal','Bo']},
      {start:'2024-03-05',end:'2024-03-05',count:1,officers:[]},
      {start:to,end:to,count:1,officers:['Bo']},
    ],
  });
  const all=dutyCoverage(roster,contacts,from,to);
  assert.equal(all.selected,8);
  assert.equal(all.covered,6);
  assert.equal(all.uncovered,2);
  assert.equal(all.runs.length,7);
  assert.deepEqual(roster,before);
});

test('Unassigned dates remain visible, with no assumption about holidays or weekends',()=>{
  const all=dutyCoverage(undefined,[],'2024-01-01','2024-12-31');
  assert.equal(all.selected,366);
  assert.equal(all.uncovered,366);
  assert.equal(all.runs.length,1);
  assert.equal(dutyCoverage({[from]:[]},[],from,from).uncovered,1);
  assert.throws(()=>dutyCoverage(roster,contacts,from,to,{exclude:'2024-02-30'}),/dates/);
  assert.throws(()=>dutyCoverage(roster,contacts,from,from,{exclude:from}),/No dates/);
  assert.throws(()=>dutyCoverage(roster,contacts,'2024-01-01','2025-01-01'),/366/);
});

test('Group by duty accounts and use only verified display names from the supplied contacts',()=>{
  const source={[from]:[a],'2024-02-29':[b],'2024-03-01':['unknown@gsps.edu.sg']};
  const result=dutyCoverage(source,[...contacts,{name:'Duplicate',email:b}],from,'2024-03-01');
  assert.deepEqual(result.runs.map(r=>r.officers),[['Amal'],[b],['unknown@gsps.edu.sg']]);
  assert.doesNotMatch(JSON.stringify(result),/private ID|Unlisted|Duplicate/);
});

test('Only Admin and Power can review SMC duty coverage. Filtering never saves a duty change',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:800}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const html=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
    .replace('<script type="module" src="./suite.js"></script>','');
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',
      body:html});
    if (!/^\/[\w.-]+\.(?:js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  const open=async role=>{
    await page.goto('https://roster.test/?date='+from+'#smcDuty');
    await page.evaluate(async ({role,roster,contacts,email})=>{
      const {mount}=await import('/suite-roster.js');
      window.saves=0;
      window.fixture={user:{role,email},data:{onDuty:roster},absenceContacts:contacts,
        status(){},async save(){window.saves++;}};
      mount(document.querySelector('main'),window.fixture);
    },{role,roster,contacts,email:a});
  };
  const review=page.getByRole('button',{name:'Review coverage',exact:true});
  const dialog=page.getByRole('dialog',{name:'SMC duty coverage'});
  await open('user');
  assert.equal(await review.count(),0);
  await page.evaluate(async()=>{
    const {reviewDutyCoverage}=await import('/roster-duty-coverage.js');
    reviewDutyCoverage(window.fixture,'2024-02-28');
    reviewDutyCoverage({...window.fixture,user:{role:'admin'},offline:true},'2024-02-28');
  });
  assert.equal(await dialog.count(),0);
  for (const role of ['admin','power']) {
    await page.setViewportSize({width:role==='admin' ? 390 : 320,height:800});
    await open(role);
    await review.click();
    const start=dialog.getByLabel('Start date',{exact:true}),end=dialog.getByLabel('End date',{exact:true});
    const totals=dialog.getByRole('status'), skip=dialog.getByLabel('Skip dates');
    assert.equal(await start.inputValue(),'2024-01-01');
    assert.equal(await end.inputValue(),'2024-12-31');
    assert.equal(await totals.innerText(),'366 selected · 6 covered · 360 uncovered');
    await start.fill(from);
    await end.fill(to);
    await dialog.getByLabel('Weekdays only').check();
    await skip.fill('2024-03-01');
    assert.equal(await totals.innerText(),'5 selected · 4 covered · 1 uncovered');
    const rows=dialog.locator('tbody tr');
    assert.equal(await rows.count(),3);
    assert.deepEqual(await rows.first().locator('td').allTextContents(),[from,'2024-03-04','3','Amal, Bo']);
    assert.match(await rows.nth(1).innerText(),/Uncovered/);
    assert.doesNotMatch(await dialog.innerText(),/private ID|Unlisted|@gsps/);
    assert.equal(await dialog.getByRole('button').count(),1);
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth));
    assert.ok(await dialog.getByRole('region').evaluate(node=>node.scrollWidth<=node.clientWidth));
    await skip.fill('2024-02-31');
    assert.match(await dialog.getByRole('alert').innerText(),/dates within/);
    assert.equal(await rows.count(),0);
    await skip.fill('');
    assert.equal(await totals.innerText(),'6 selected · 5 covered · 1 uncovered');
    await dialog.getByRole('button',{name:'Close'}).click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.saves),0);
    assert.deepEqual(await page.evaluate(()=>window.fixture.data.onDuty),roster);
  }
  assert.deepEqual(errors,[]);
});
