// Separate from pass/fail CI timing. Use a fresh local database, without providers.
import { test, expect } from '@playwright/test';

const samples=Number(process.env.GSIS_SAMPLES || 5);
const median = xs => [...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
test('Measure all module entry screens through a local school Worker',async({browser,baseURL})=>{
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  expect(Number.isInteger(samples) && samples>=1 && samples<=15).toBe(true);
  const errors=[],offsite=[],report=[];
  for(const [device,width,height] of [['desktop',1366,880],['mobile',390,844]]) {
    const context=await browser.newContext({baseURL,viewport:{width,height},serviceWorkers:'block'});
    try {
      await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if (url.origin===baseURL || ['data:','blob:'].includes(url.protocol)) return route.continue();
        offsite.push(url.hostname);
        return route.abort();
      });
      await context.routeWebSocket(url=>url.origin!==baseURL.replace('http:', 'ws:'), socket=>{
        offsite.push(new URL(socket.url()).hostname);
        socket.close();
      });
      const page=await context.newPage();
      page.on('pageerror',e=>errors.push(String(e.message).slice(0,150)));
      page.on('response',r=>{if(r.status()>=400) errors.push(r.status()+' '+new URL(r.url()).pathname);});
      await page.goto('/v2/');
      await expect(page.locator('main a')).toHaveCount(9);
      const names=await page.locator('main a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')));
      const paths=['/v2/',...names,'/v2/manual/'];
      for(const path of paths){
        const module=path==='/v2/'?'workspace':path.split('/').filter(Boolean).at(-1);
        const measurements=[];
        for(let pass=0;pass<samples;pass++){
          const response=await page.goto(path,{waitUntil:'domcontentloaded'});
          expect(response.ok(),module).toBe(true);
          await page.waitForFunction(m=>{
            const has = selector => !!document.querySelector(selector)?.textContent?.trim();
            if(m==='workspace')return document.querySelectorAll('main a').length===9;
            if(m==='manual')return has('#article h1') && has('#contents');
            if(['deploy','contacts'].includes(m))
              return has('main h1') && has('#page') && !document.querySelector('#page').textContent.includes('Loading plans') && !!document.querySelector('#menu:enabled');
            if(m==='starlord')return !!document.querySelector('#activeGrid > :not(.loading-card)') && /^Updated/.test(document.querySelector('#feedStatus')?.textContent || '');
            if(m==='layout')return !!document.querySelector('.layout-viewport svg,iframe[title="School campus in 3D"]');
            if(m==='roster')return has('#content .absence-entry');
            return has('#content') && !/loading|connecting/i.test(document.querySelector('#connection')?.textContent||'');
          },module,{timeout:35000,polling:'raf'}).catch(error=>{throw new Error('Failed to load '+module, {cause:error})});
          const result=await page.evaluate(async()=>{
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            const resources=performance.getEntriesByType('resource');
            return {readyMs:Math.round(performance.now()),
              payload:resources.filter(r=>r.name.includes('/api/')).reduce((n,r)=>n+r.decodedBodySize,0),
              overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)};
          });
          measurements.push(result);
        }
        const times=measurements.map(m=>m.readyMs);
        const row={device,module,samples,firstMs:times[0],medianMs:median(times),maxMs:Math.max(...times),
          apiBytes:median(measurements.map(r=>r.payload)),overflow:Math.max(...measurements.map(m=>m.overflow))};
        report.push(row);
        console.log('ENTRY '+JSON.stringify(row));
      }
    } finally { await context.close(); }
  }
  expect(report).toHaveLength(22);
  expect(report.filter(row=>row.overflow>0)).toEqual([]);
  expect([...new Set(errors)]).toEqual([]);
  expect([...new Set(offsite)]).toEqual([]);
});
