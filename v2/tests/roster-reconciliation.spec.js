import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { suiteRequest } from '../server/suite.mjs';
import { fixture, actor, date, absent } from './reconciliation-school.mjs';

const click=(scope,name)=>scope.getByRole('button',{name,exact:true}).click();
const dialog=page=>page.getByRole('dialog',{name:'Review combined absence'});
const tile=(scope,p)=>scope.locator('[data-period="'+p+'"]');
const report=async(page,periods)=>{
  for (const p of periods) await tile(page,p).click();
  await click(page,"I'm not available during the above selected periods");
  await click(page,'Review combined absence');
  await expect(dialog(page)).toBeVisible();
};

// No provider, session or real school data. The browser uses the actual API,
// scoped Suite, receipt store, timetable and transaction for every report.
async function open(page,width) {
  let close;
  const f=fixture({after:fn=>{close=fn;}});
  const user=actor('a'), writes=[],errors=[];
  const school={suite:f.suite,ctx:{storage:{transactionSync:fn=>{
    f.sql.exec('BEGIN');
    try { const answer=fn(); f.sql.exec('COMMIT'); return answer; }
    catch(e) { f.sql.exec('ROLLBACK'); throw e; }
  }}}};
  f.submit(absent([1,2],{generalNote:'Original note'}));
  f.submit(absent([5,6]),'admin');
  await page.setViewportSize({width,height:810});
  await page.addInitScript(()=>{delete window.WebSocket;});
  page.on('pageerror',error=>errors.push(error.message));
  page.once('close',close);
  await page.route('**/*',async route=>{
    const request=route.request(), url=new URL(request.url());
    if (url.origin!=='https://roster.test') return route.abort();
    const path=url.pathname;
    if (path==='/v2/api/session') return route.fulfill({json:{...user,enabled:true}});
    if (path.startsWith('/v2/roster/api/')) {
      const action=path.split('/').at(-1);
      const response=await suiteRequest(school,new Request(request.url(),{
        method:request.method(),body:request.postData() || undefined}),{user},'roster',action);
      if (action==='report') {
        writes.push(request.postDataJSON());
        if (width===390 && writes.length===1 && response.ok) return route.abort('failed');
      }
      return route.fulfill({status:response.status,json:await response.json()});
    }
    const file=path==='/v2/roster/' ? 'roster.html' : path.match(/^\/v2\/roster\/([\w.-]+\.(?:js|css))$/)?.[1];
    if (file) return route.fulfill({path:fileURLToPath(new URL('../public/'+file,import.meta.url))});
    return route.abort();
  });
  await page.goto('https://roster.test/v2/roster/?date='+date+'#Report');
  await expect(page.getByRole('heading',{name:'Report Absence',exact:true})).toBeVisible();
  await page.getByLabel('Start date',{exact:true}).fill(date);
  return {f,writes,errors};
}

for (const width of [390,1366]) test('combine two reports, verify receipt and remove only the added contribution at '+width,async({page})=>{
  const {f,writes,errors}=await open(page,width);
  await report(page,[2,3,4,5]);
  const review=dialog(page);
  await expect(review.getByRole('row',{name:/Before/})).toContainText('P1, P2, P5, P6');
  await expect(review.getByRole('row',{name:/Added/})).toContainText('P3, P4');
  await expect(review.getByRole('row',{name:/After/})).toContainText('P1, P2, P3, P4, P5, P6');
  expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(writes.length).toBe(0);
  await click(review,'Continue to instructions');
  await click(page,'Submit absence');
  await expect(page.getByText('Saved · receipt 3',{exact:true}).first()).toBeVisible();
  expect(writes.length).toBe(width===390 ? 2 : 1);
  expect(new Set(writes.map(w=>w.requestId)).size).toBe(1);
  expect(f.rows()).toHaveLength(3);
  expect(f.away()[0].periods).toEqual([1,2,3,4,5,6]);
  const added=page.getByRole('table',{name:'Absence calendar'}).getByRole('row').filter({hasText:'P2, P3, P4, P5'});
  await click(added,'Cancel absence');
  await click(page.getByRole('dialog',{name:'Cancel absence'}),'Cancel absence');
  await expect(review.getByRole('row',{name:/Released/})).toContainText('P3, P4');
  await click(review,'Confirm cancellation');
  await expect(added).toHaveCount(0);
  expect(f.rows()).toHaveLength(2);
  expect(f.rows()[0].generalNote).toBe('Original note');
  expect(f.away()[0].periods).toEqual([1,2,5,6]);
  expect(errors).toEqual([]);
});

test('covered subset is acknowledged without a write and a stale bridge cannot overwrite another report',async({page})=>{
  const {f,writes,errors}=await open(page,360);
  await report(page,[2]);
  await expect(dialog(page)).toContainText('Already covered');
  await click(dialog(page),'Close');
  expect(writes).toEqual([]);
  await report(page,[3,4,5]);
  await click(dialog(page),'Continue to instructions');
  f.submit(absent([3]));
  await click(page,'Submit absence');
  await expect(page.getByRole('alert').filter({hasText:'Review the combined absence again'})).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(f.away()[0].periods).toEqual([1,2,3,5,6]);
  expect(errors).toEqual([]);
});
