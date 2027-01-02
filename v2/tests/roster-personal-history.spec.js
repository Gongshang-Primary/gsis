import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { historyFixture, lesson, rule, user, date, other } from './roster-personal-history-fixture.mjs';
import { suiteRequest } from '../server/suite.mjs';
import { ownDuties } from '../server/wa.mjs';

const stamp=Date.parse('2027-01-03T12:34:56Z');
const panel=page=>page.locator('details.ops-notification-history');
const expand=page=>panel(page).locator(':scope > summary').click();
const earlier=page=>panel(page).getByRole('button',{name:'Earlier publications'});
const items=page=>panel(page).locator('details');
const ui=page=>page.locator('main');

let f;
test.beforeEach(()=>{f=historyFixture();});
test.afterEach(()=>{f.db.close();});

// Use the real Roster page, client request and authenticated Suite.run read.
// Every request is intercepted locally. Never queue a provider operation.
async function open(page, intercept=()=>{}) {
  const requests=[],unexpected=[];
  const school={suite:f.suite,ctx:{storage:{transactionSync:fn=>fn()}}};
  await page.setViewportSize({width:390,height:810});
  await page.clock.setFixedTime(new Date('2027-01-04T08:00:00+08:00'));
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (url.origin!=='https://roster.test') return route.abort();
    const path=url.pathname;
    if (path==='/v2/api/session') return route.fulfill({json:{...user,enabled:true}});
    if (path==='/v2/roster/api/state') return route.fulfill({json:{
      data:{},user,revision:f.revision,waDuties:ownDuties(f.sql,f.data,user.email),exchange:{},
    }});
    const action=path.split('/').at(-1);
    if (['personal-history','timetable'].includes(action)) {
      const body=request.postDataJSON();
      if (action==='personal-history') {
        requests.push(body);
        const response=await intercept(requests.length,body);
        if (response) return route.fulfill(response);
      }
      const response=await suiteRequest(school,new Request(request.url(),{
        method:'POST',body:JSON.stringify(body)}),{user},'roster',action);
      return route.fulfill({status:response.status,json:await response.json()});
    }
    const file=path==='/v2/roster/' ? 'roster.html' : path.match(/^\/v2\/roster\/([\w.-]+\.(?:js|css))$/)?.[1];
    if (file) return route.fulfill({path:fileURLToPath(new URL('../public/'+file,import.meta.url))});
    if (path.includes('/api/')) unexpected.push(path);
    return route.abort();
  });
  await page.goto('https://roster.test/v2/roster/?date='+date+'#Duties');
  await expect(panel(page)).toBeVisible();
  return {requests,unexpected};
}

test('Updates precede the personal timetable even without duties. Empty history is scoped and loaded only on request',async({page})=>{
  const {requests,unexpected}=await open(page);
  await expect(ui(page)).toContainText(/Updates to acknowledge.*No outstanding updates.*My published duty history.*Your timetable/s);
  const archive=page.getByRole('link',{name:'View earlier Google history (read only)'});
  await expect(archive).toHaveAttribute('href','https://roster.gsps.edu.sg/archive.html');
  await expect(archive).toHaveAttribute('target','_blank');
  await expect(archive).toHaveAttribute('rel','noopener noreferrer');
  await expect(archive).toBeVisible();
  expect(requests).toEqual([]);
  await expand(page);
  await expect(panel(page)).toContainText('No verified duty publications to show.');
  await expect(panel(page)).toContainText('Earlier Google records and messages are separate.');
  await expect(panel(page)).not.toContainText(/No duties assigned|could not load/i);
  expect(requests).toEqual([{revision:0,expectedActor:user.email,expectedRole:user.role}]);
  expect(unexpected).toEqual([]);
});

test('A carried receipt stays with its publication. Only matched SMC directions and frozen hours are readable',async({page})=>{
  const rules=[rule('target','Prepare <b>Art</b> supplies',{periods:[0]}),rule('wrong','Private rule',{periods:[3]})];
  const old=f.publish([lesson(0,'English',{className:'Blue',groupOnly:true}),lesson(3,'Private lesson',{coverStaffId:other})],rules,{publishedAt:Date.now()-60000});
  const ack=await f.ack(old);
  const next=f.publish([lesson(0,'English',{className:'Blue',groupOnly:true})],rules,{publishedAt:ack.acknowledgedAt+1000});
  const {unexpected}=await open(page);
  await expect(ui(page)).toContainText('No outstanding updates.');
  await expand(page);
  await expect(items(page)).toHaveCount(2);
  const current=items(page).first(),prior=items(page).last();
  await expect(current.locator('summary')).toContainText('Earlier receipt carried forward');
  await expect(prior.locator('summary')).toContainText('Earlier published duty · Recorded duty receipt');
  for (const [detail,id] of [[current,next],[prior,old]]) {
    await detail.locator('summary').click();
    await expect(detail).toContainText('07:00 to 07:30 · English · TG Blue · Studio');
    await expect(detail).toContainText('Prepare <b>Art</b> supplies');
    await expect(detail).toContainText('Publication '+id);
    await expect(detail).toContainText('SGT');
  }
  await expect(panel(page).locator('b,button')).toHaveCount(0);
  await expect(panel(page)).not.toContainText(/Private|@|Unseen/);
  for (const width of [320,390,1366]) {
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toEqual(width);
  }
  expect(unexpected).toEqual([]);
});

test('History failure preserves current actions. Retry and earlier pages retain distinct periods and tied versions only once',async({page})=>{
  const versions=[];
  for (let i=0;i<61;i++) versions.unshift(f.publish([lesson(1,'Lesson '+i)],[],{publishedAt:stamp}));
  const {requests,unexpected}=await open(page,count=>count===1 || count===3 ?
    {status:503,json:{error:'Unable to load.'}} : undefined);
  await expect(ui(page)).toContainText(/Updates to acknowledge · 1.*My published duty history.*Your timetable/s);
  await expand(page);
  const retry=panel(page).getByRole('button',{name:'Retry'});
  await expect(retry).toBeVisible();
  await expect(page.getByRole('button',{name:'Acknowledge my duties'})).toBeVisible();
  await retry.click();
  await expect(items(page)).toHaveCount(30);
  await earlier(page).evaluate(b=>{b.click();b.click();});
  await expect(retry).toBeVisible();
  expect(requests.length).toBe(3);
  await retry.click();
  await expect(items(page)).toHaveCount(60);
  expect(requests[2]).toEqual(requests[3]);
  await earlier(page).click();
  await expect(items(page)).toHaveCount(61);
  await expect(earlier(page)).toHaveCount(0);
  expect(await items(page).evaluateAll(nodes=>nodes.map(n=>n.textContent.match(/Publication ([a-f0-9-]+)/)[1]))).toEqual(versions);
  await expect(panel(page)).toContainText('No recorded duty receipt');
  expect(unexpected).toEqual([]);
});

for (const operation of ['revoke','hide','revise']) test('A stale request clears earlier pages · '+operation,async({page})=>{
  for (let i=0;i<31;i++) f.publish([lesson(1,'Old entry '+i)]);
  await open(page,count=>{
    if (count!==2) return;
    if (operation==='revoke') return {status:403,json:{error:'Access changed.'}};
    if (operation==='hide') f.visible(false);
    if (operation==='revise') f.publish([lesson(1,'Later private duty')]);
  });
  await expand(page);
  await expect(items(page)).toHaveCount(30);
  await earlier(page).click();
  await expect(panel(page)).toContainText('Refresh Roster before reviewing earlier duties.');
  await expect(items(page)).toHaveCount(0);
  await expect(panel(page)).not.toContainText(/Old entry|Later private duty/);
});

test('A late response cannot populate a closed panel or replace a fresh read',async({page})=>{
  let finish;
  const paused=new Promise(resolve=>finish=resolve);
  const {requests}=await open(page,count=>count===1 ? paused : undefined);
  await expand(page);
  await expect(panel(page)).toContainText('Loading duty history');
  await expand(page);
  await expect(panel(page).locator('div')).toHaveCount(1);
  await expand(page);
  await expect(panel(page)).toContainText('No verified duty publications');
  const stale=page.waitForResponse(r=>r.url().endsWith('/personal-history'));
  finish({json:{revision:0,entries:[{publication:crypto.randomUUID(),period:1,date,subject:'Stale lesson',directions:[]}]}});
  await stale;
  await expect(panel(page)).not.toContainText('Stale lesson');
  expect(requests.length).toBe(2);
});

test('An in flight page belongs to the original account, role and revision only',async({page})=>{
  await open(page);
  const results=await page.evaluate(async()=>{
    const {personalHistoryPanel}=await import('./roster-personal-history.js');
    const messages=[];
    for (const change of ['owner','role','revision']) {
      let resolve, began;
      const started=new Promise(done=>began=done);
      const ctx={user:{email:'a@gsps.edu.sg',role:'user'},revision:5,
        personalHistory:()=>new Promise(done=>{resolve=done;began();})};
      const panel=personalHistoryPanel(ctx);
      document.body.append(panel);
      panel.open=true;
      await started;
      if (change==='owner') ctx.user.email='b@gsps.edu.sg';
      if (change==='role') ctx.user.role='power';
      if (change==='revision') ctx.revision++;
      resolve({revision:5,entries:[{publication:crypto.randomUUID(),date:'2027-01-04',
        subject:'Stale details',period:3,directions:[]}]});
      await Promise.resolve();
      messages.push(panel.textContent);
      panel.remove();
    }
    return messages;
  });
  for (const message of results) {
    expect(message).toContain('Refresh Roster before reviewing earlier duties.');
    expect(message).not.toContain('Stale details');
  }
});
