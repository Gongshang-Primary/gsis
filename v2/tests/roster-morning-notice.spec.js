import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {school,date,at} from './roster-morning-school.mjs';

import {fileURLToPath} from 'node:url';
const assets=fileURLToPath(new URL('../public/',import.meta.url));
const shell=readFileSync(assets+'roster.html','utf8').replace('<script type="module" src="./suite.js"></script>','');
const button=(where,name)=>where.getByRole('button',{name,exact:true});
const table=loc=>loc.locator('table.ops-daily-overlay');
const normalLink=(job)=>{
 const link=new URL(job.fields.private_timetable_url);
 expect(link.pathname).toBe('/v2/roster/');
 expect(link.searchParams.get('date')).toBe(date);
 link.host='roster.test';
 return link.href;
};

async function withSchool(page,width,body){
 const original=Date.now;
 const fixed=fn=>{try{Date.now=()=>at();return fn();}finally{Date.now=original;}};
 const s=fixed(()=>school());
 const calls=[],blocked=[],errors=[];
 try{
  fixed(()=>{s.apply(s.move);s.absence();});
  expect(s.jobs()).toHaveLength(0);
  const {release}=await fixed(()=>s.preview());
  fixed(()=>s.publish(release));
  const jobs=s.jobs();
  expect(jobs.map(j=>j.recipient.id).sort()).toEqual(['both','cover','move']);
  await page.setViewportSize({width,height:800});
  await page.clock.setFixedTime(new Date(at()));
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(), url=new URL(req.url());
   if(url.origin!=='https://roster.test'||req.method()!=='GET'){
    blocked.push([req.method(),url.origin,url.pathname]);return route.abort();
   }
   if(url.pathname==='/v2/roster/')return route.fulfill({contentType:'text/html',body:shell});
   const file=url.pathname.match(/^\/v2\/(?:roster\/)?([\w.-]+\.(?:js|css|png|svg))$/)?.[1];
   if(!file)return route.abort();
   return route.fulfill({path:assets+file});
  });
  let id;
  const state=()=>fixed(()=>s.service.suite.run('roster','state',{role:'user',email:id+'@gsps.edu.sg'}));
  await page.exposeFunction('readOwn',(day,teacher,type,publication)=>{
   calls.push({op:'read',id,day,teacher,type,publication});
   if(day!==date||teacher||type!=='mine')throw Error('Expected private dated read');
   return fixed(()=>s.daily(id,{type,teacher,publication}));
  });
  await page.exposeFunction('ackNow',(op,cmd)=>{
   calls.push({op,id,cmd});
   if(op!=='ack'||cmd.date!==date)throw Error('Unexpected mutation');
   return fixed(()=>s.call(op,cmd,id));
  });
  const open=async(who,linkOf=who)=>{
   id=who;
   const link=normalLink(jobs.find(j=>j.recipient.id===linkOf));
   expect(new URL(link).searchParams.get('publication')).toBe(release.id);
   await page.goto(link);
   await page.evaluate(async ctx=>{
    const {mount}=await import('./suite-roster.js');
    ctx.whatsapp=(...args)=>window.ackNow(...args);
    ctx.teacherPattern=(...args)=>window.readOwn(...args);
    ctx.status=text=>{document.querySelector('#status').textContent=text};
    ctx.save=()=>{throw Error('Unexpected roster save')};
    window.fixtureContext=ctx;
    mount(document.querySelector('main'),ctx);
   },state());
  };
  const receipts=()=>s.sql.exec('SELECT staff,publication FROM wa_ack ORDER BY staff').map(r=>({...r}));
  await body({s,open,calls,receipts,state,release,fixed});
  expect(errors).toEqual([]);
  expect(blocked).toEqual([]);
 }finally{s.db.close();}
}
async function grid(container,width,id){
 const g=table(container);
 await expect(g).toBeVisible();
 const details=await g.evaluate(grid=>{
  const host=grid.parentElement;
  host.scrollLeft=host.scrollWidth;
  const rows=[...grid.tBodies[0].rows];
  return {screen:document.documentElement.scrollWidth,aligned:[...grid.rows[0].cells].every((header,i)=>rows.every(row=>
   Math.abs(header.getBoundingClientRect().x-row.cells[i].getBoundingClientRect().x)<1)),
   rows:rows.map(row=>[...row.querySelectorAll('td')].map(cell=>cell.innerText))};
 });
 expect(details.screen).toBeLessThanOrEqual(width+1);
 expect(details.aligned).toBe(true);
 expect(details.rows).toHaveLength(2);
 const [actual,baseline]=details.rows;
 expect(actual).toHaveLength(17);
 if(id==='move'){
  expect(actual[7]).toContain('Art');
  expect(baseline[6]).toContain('Art');
  expect(actual[6]).not.toContain('Art');
  expect(baseline[7]).not.toContain('Art');
  await expect(container).not.toContainText(/Drama|Math|Health|Music|Science|Private reason|Private instruction/);
 }else if(id==='both'){
  expect(actual[3]).toContain('Drama');
  expect(baseline[2]).toContain('Drama');
  expect(actual[4]).toContain('Math');
  expect(baseline[4]).not.toContain('Math');
  await expect(container).not.toContainText(/Art 3A|Health|Music|Science|Private reason|Private instruction/);
 }
}
for(const [id,width] of [['move',360],['both',360],['both',1366],['move',1366]])test('Dated '+id+' timetable link and single receipt at '+width+'px',async({page})=>{
 await withSchool(page,width,async({s,open,calls,receipts,state,release})=>{
  await open(id);
  const main=page.locator('main');
  await expect(main.getByRole('heading',{name:/Your timetable · 4 Jan 2027/})).toBeVisible();
  await grid(main,width,id);
  await expect(main).not.toContainText('No outstanding updates.');
  const review=button(page,'Review timetable update');
  await expect(review).toHaveCount(1);
  expect(receipts()).toEqual([]);
  await review.click();
  const modal=page.getByRole('dialog');
  await grid(modal,width,id);
  if(id==='both')await expect(modal).toContainText('Assigned by');
  expect(await modal.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1);
  expect(receipts()).toEqual([]);
  await button(modal,'Acknowledge').click();
  await expect(modal).toHaveCount(0);
  await expect(button(page,'Timetable update · Acknowledged')).toBeVisible();
  expect(calls.filter(c=>c.op==='ack')).toEqual([{op:'ack',id,cmd:{date,publication:release.id}}]);
  expect(calls.filter(c=>c.op==='read').every(c=>c.publication===release.id)).toBe(true);
  expect(receipts()).toEqual([{staff:id,publication:release.id}]);
  expect(state().waDuties[date].acknowledged).toBe(true);
  await open(id);
  await expect(button(page,'Timetable update · Acknowledged')).toBeVisible();
  await expect(main).toContainText('No outstanding updates.');
  expect(receipts()).toHaveLength(1);
  expect(s.jobs()).toHaveLength(3);
 });
});
test('Same date notice cannot expose another teacher’s timetable or receipt',async({page})=>{
 await withSchool(page,360,async({open,calls,receipts})=>{
  await open('still','move');
  await expect(page.locator('main')).toContainText('cannot be verified for your account');
  await expect(table(page)).toHaveCount(0);
  await expect(button(page,'Review timetable update')).toHaveCount(0);
  expect(calls).toEqual([]);expect(receipts()).toEqual([]);
 });
});
test('Link keeps released timetable if STAPLER has moved on',async({page})=>{
 await withSchool(page,360,async({s,fixed,open,receipts})=>{
  fixed(()=>s.apply(l=>l.subject==='Art'?{...l,periods:'9'}:l));
  await open('move');
  await grid(page.locator('main'),360,'move');
  expect(receipts()).toEqual([]);
 });
});
test('Relief only link opens own published duty and offers existing acknowledgement',async({page})=>{
 await withSchool(page,360,async({open,receipts,release})=>{
  await open('cover');
  await button(page,'Acknowledge my duties').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Math');
  await button(dialog,'Acknowledge').click();
  await expect(dialog).toHaveCount(0);
  expect(receipts()).toEqual([{staff:'cover',publication:release.id}]);
 });
});
test('A missing release grid blocks acknowledgement until a verified retry',async({page})=>{
 await withSchool(page,360,async({open,calls,receipts})=>{
  await open('move');
  await expect(table(page.locator('main'))).toBeVisible();
  await page.evaluate(()=>{
   const ctx=window.fixtureContext,original=ctx.teacherPattern;
   let broken=true;
   ctx.teacherPattern=(...args)=>{
    if(broken){broken=false;throw Error('Local read unavailable')}
    return original(...args);
   };
  });
  await button(page,'Review timetable update').click();
  const modal=page.getByRole('dialog');
  await expect(button(modal,'Acknowledge')).toBeDisabled();
  await button(modal,'Retry timetable').click();
  await grid(modal,360,'move');
  await expect(button(modal,'Acknowledge')).toBeEnabled();
  await button(modal,'Cancel').click();
  expect(calls.filter(c=>c.op==='ack')).toEqual([]);
  expect(receipts()).toEqual([]);
 });
});
test('A second actual publication with a new period while reviewing refuses the old receipt',async({page})=>{
 await withSchool(page,360,async({s,open,receipts,fixed})=>{
  await open('move');
  await button(page,'Review timetable update').click();
  const modal=page.getByRole('dialog');
  await grid(modal,360,'move');
  s.sql.exec("UPDATE wa_jobs SET status='accepted',payload=NULL WHERE status='queued'");
  fixed(()=>s.apply(l=>l.subject==='Art'?{...l,periods:'9'}:l));
  const next=await fixed(()=>s.preview());
  fixed(()=>s.publish(next.release));
  await button(modal,'Acknowledge').click();
  await expect(modal.getByRole('alert')).toContainText(/refresh|review|changed/i);
  expect(receipts()).toEqual([]);
 });
});
