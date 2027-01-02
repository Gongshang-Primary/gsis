import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {school,date} from './relief-eligibility-fixture.mjs';
import {suiteRequest} from '../server/suite.mjs';

for (const width of [1366,360]) test('Rehearse, compare and undo cover at '+width+'px without saving',async({page})=>{
  const cleanup=[],errors=[],calls=[];
  const f=school({after(fn){cleanup.push(fn);}});
  const service={suite:f.suite,ctx:{storage:{transactionSync:fn=>fn()}}};
  const original=f.read();
  const action=name=>page.getByRole('button',{name,exact:true});
  try {
    await page.setViewportSize({width,height:800});
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const req=route.request();
      const {origin,pathname}=new URL(req.url());
      if (origin!=='https://roster.test') {
        errors.push('External request');
        return route.abort();
      }
      if (req.method()!=='GET') {
        calls.push(pathname);
        if (pathname!=='/api/simulate') return route.abort();
        const reply=await suiteRequest(service,new Request(req.url(),{method:'POST',body:req.postData()}),
          {user:f.admin},'roster','simulate');
        return route.fulfill({status:reply.status,contentType:'application/json',body:await reply.text()});
      }
      if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+
        ['base','table','suite','roster-classic','roster-operations','suite-roster'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
        '<main></main>'});
      if (pathname==='/favicon.ico') return route.fulfill({status:204});
      return route.fulfill({body:await readFile(new URL('../public'+pathname,import.meta.url)),
        contentType:pathname.endsWith('.css')?'text/css':pathname.endsWith('.js')?'text/javascript':'image/svg+xml'});
    });
    await page.goto('https://roster.test/?date='+date+'#'+(width===360?'simulate':'Home'));
    await page.evaluate(async ctx=>{
      const {mount}=await import('./suite-roster.js');
      ctx.save=()=>{throw Error('Unexpected save');};
      ctx.status=()=>{};
      ctx.simulate=async input=>{
        const res=await fetch('./api/simulate',{method:'POST',body:JSON.stringify({...input,
          expectedRole:ctx.user.role,expectedActor:ctx.user.email,revision:ctx.revision})});
        const result=await res.json();
        if (!res.ok) throw Object.assign(Error(result.error),{status:res.status});
        return result;
      };
      mount(document.querySelector('main'),ctx);
    },f.state());
    if (width!==360) await page.getByText('Simulate allocation',{exact:true}).first().click();
    await expect(page.getByText('Simulation only',{exact:true})).toBeVisible();
    await expect(action('Assign SMC')).toHaveCount(0);
    await expect(action('Assign Relief')).toHaveCount(0);
    await action('Load simulation').click();
    const pick=p=>page.locator('.sim-periods button').nth(p);
    await expect(pick(2)).toContainText('Math 1A');
    await pick(2).click();
    await pick(14).click();
    await expect(page.getByText('2 selected · 1 within relief hours')).toBeVisible();
    await action('Add absence').click();
    const decisions=page.getByRole('table',{name:'Simulation decisions'});
    await expect(decisions).toContainText('Unfilled');
    await action('Next check · 16:00').click();
    await expect(decisions).toContainText('Teacher B');
    await expect(decisions).toContainText('priority');
    await expect(page.locator('.sim-page')).toContainText('1 new · 1 total');
    expect(await page.locator('.sim-page').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await action('Keep for comparison').click();
    await action('Cancel absence').click();
    await expect(decisions).toHaveCount(0);
    await expect(page.getByRole('table',{name:'Previous simulation'})).toContainText('Teacher B');
    await action('Undo last step').click();
    await expect(decisions).toContainText('Teacher B');
    await action('Reset rehearsal').click();
    await expect(page.getByText('No steps yet.')).toBeVisible();
    await action('Clear comparison').click();
    await expect(page.getByRole('table',{name:'Previous simulation'})).toHaveCount(0);
    expect(calls).toEqual(Array(6).fill('/api/simulate'));
    const team=page.locator('[data-sim-panel=team]');
    await team.locator('summary').click();
    await team.getByLabel('Simulated officer').selectOption('T3');
    await action('Add to simulation').click();
    await expect(action('Remove Teacher C')).toBeVisible();
    await pick(2).click();
    await page.getByLabel('Offer each period separately').check();
    await action('Add absence').click();
    await expect(decisions).toContainText('Unfilled');
    const peer=page.locator('[data-sim-panel=peer]');
    await peer.locator('summary').click();
    await peer.getByLabel(/Colleague for/).selectOption('T2');
    await action('Simulate request').click();
    await expect(peer).toContainText('Held until');
    await action('Next check · 16:00').click();
    await expect(decisions).toContainText('Held until');
    await action('View as Teacher B').click();
    await action('Simulate acceptance').click();
    await expect(peer).toContainText('Teacher A to Teacher B · accepted');
    await expect(peer).toContainText('Remaining R 5');
    await expect(decisions).toContainText('Accepted peer cover');
    await action('Next check · 16:30').click();
    await expect(page.getByText(/2099-01-04 16:30 SGT/).first()).toBeVisible();
    await expect(peer).toContainText('Remaining R 5');
    await expect(action('Remove Teacher C')).toBeVisible();
    expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
    expect(calls).toEqual(Array(13).fill('/api/simulate'));
    await action('Review simulated duty').click();
    const manual=page.locator('.sim-manual');
    await expect(manual).toContainText('Peer agreement Q1');
    await expect(manual).toContainText('Teacher B · R 5 → 6');
    await expect(manual).toContainText('After · R 4');
    await expect(action('Simulate no relief')).toHaveCount(0);
    expect(await page.locator('.sim-page').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await action('Simulate replacing Teacher B with Teacher C for P2').click();
    await expect(decisions).toContainText('Teacher C');
    await expect(page.getByText('Teacher B · R 5 → 6',{exact:true})).toBeVisible();
    await expect(page.getByText('Teacher C · R 5 → 4',{exact:true})).toBeVisible();
    await action('Review simulated duty').click();
    await action('Simulate holding open').click();
    await expect(decisions).toContainText('Manual blank');
    await action('Undo last step').click();
    await expect(decisions).toContainText('Teacher C');
    await action('Undo last step').click();
    await expect(decisions).toContainText('Accepted peer cover');
    expect(calls).toEqual(Array(19).fill('/api/simulate'));
    const panel=page.locator('[data-sim-panel=release]');
    await panel.getByText('Release and messages · Draft only',{exact:true}).click();
    await panel.getByLabel('View simulation as').selectOption('T3');
    await action('Preview release').click();
    await expect(panel.getByRole('table',{name:'Simulated recipients'})).toContainText('Teacher B');
    await action('Simulate release R1').click();
    await expect(panel).toContainText('N1 · Teacher B · queued');
    await action('Simulate receipt for N1').click();
    await expect(panel).toContainText('N1 · Teacher B · accepted');
    await panel.getByLabel('Next status for N1').selectOption('read');
    await action('Simulate receipt for N1').click();
    await expect(panel).toContainText('N1 · Teacher B · read');
    await action('View as Teacher B · N1').click();
    await expect(action('Simulate acknowledgment as Teacher B')).toBeVisible();
    await expect(panel).not.toContainText('Simulated receipts');
    await expect(panel.locator('.sim-day')).toContainText('Usual baseline');
    await expect(panel.locator('.sim-day')).toContainText('Math');
    await action('Simulate acknowledgment as Teacher B').click();
    await expect(panel).toContainText('Acknowledged 2099-01-04 16:30 SGT');
    expect(await page.locator('.sim-page').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await action('Undo last step').click();
    await expect(action('Simulate acknowledgment as Teacher B')).toBeVisible();
    expect(calls).toEqual(Array(27).fill('/api/simulate'));
    expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
    expect(errors).toEqual([]);
    expect(f.read()).toEqual(original);
  } finally {for (const fn of cleanup) fn();}
});
