import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { run, emptyDay } from '../public/suite-roster-policy.js';
import { allocationView, recordScheduledAllocation } from '../server/roster-allocation-log.mjs';

async function open(page, { released = false, evidence = true, reopened = false, replaced = false, scheduled } = {}) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://allocation.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType:'text/html',
      body:'<!doctype html><meta name="viewport" content="width=device-width">' +
        ['base','suite','suite-roster','roster-operations','roster-planner'].map(name =>
          '<link rel="stylesheet" href="/' + name + '.css">').join('') + '<main></main>',
    });
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public' + url.pathname, import.meta.url))});
  });
  await page.goto('https://allocation.test/?date=2099-01-05#assignRelief');
  await page.evaluate(async ({released,evidence,reopened,replaced,scheduled}) => {
    if (scheduled) {
      const {mount}=await import('/suite-roster.js');
      mount(document.querySelector('main'),{...scheduled,status(){}});
      return;
    }
    const {planner} = await import('/roster-planner.js');
    const {display,emptyDay,schedule} = await import('/suite-roster-policy.js');
    const day=emptyDay('2099-01-05');
    day.staff=['A','B','C'].map(id=>({id,name:'Teacher '+id,group:'EO',quota:'6',available:'0-16'}));
    day.lessons=[{id:'lesson',subject:'Math',className:'1P',teachers:['A'],periods:'2,4'}];
    day.absences=[{id:'absence',staff:'A',periods:'2,4'}];
    const [first,second]=display(day);
    const row={id:first.id,lesson:'P2 · 1P · Math',text:'Selected Teacher B · Remaining R 6'};
    const trail=[
      {revision:1,heading:'Automatic allocation · Alex Tan | revision 1',reference:'Run '+crypto.randomUUID(),rows:[
        row,{id:second.id,lesson:'P4 · 1P · Math',text:'Selected Teacher C · Remaining R 4'}]},
      {revision:2,heading:'Manual override by Ryan | revision 2',rows:[{...row,text:'Teacher B → Teacher C'}]},
      {revision:3,publication:true,heading:'Published by Admin | revision 3',rows:[{...row,text:'Teacher C · smc'}]},
      {revision:null,heading:'Limited evidence.',rows:[{...row,text:'Operator unknown'}]},
    ];
    if (reopened) {
      day.manualNoCover=[second.id];
      day.noCoverReasons={[second.id]:'Class has supervision'};
      const skip={id:second.id,lesson:'P4 · 1P · Math',text:'No relief'};
      trail.splice(0,trail.length,
        {revision:1,heading:'Automatic allocation · revision 1',rows:[row]},
        {revision:2,heading:'Fill gaps · revision 2',rows:[{...row,text:'Reopened · Unfilled',retained:false}]},
        {revision:3,heading:'Manual override by Ryan · revision 3',rows:[skip]},
        {revision:4,heading:'Fill gaps · revision 4',rows:[
          {...row,text:'Unfilled',unchanged:true},{...skip,retained:true},
        ]});
    } else if (released) {
      day.absences=[];
      trail.push({revision:4,heading:'Cover released by Admin',rows:[{...row,text:'Released Teacher C'}]});
    } else day.assignments=[{demandId:first.id,staffId:'C',origin:'smc'},
      {demandId:second.id,staffId:'C',origin:'automatic'}];
    if (replaced) {
      day.lessons[0].subject='Drama';
      trail.push({revision:4,heading:'Lesson changed by Admin',rows:[
        {id:first.id,lesson:'P2 · 1P · Drama',reset:true,unchanged:true,text:'Earlier decisions no longer apply.'},
      ]});
    }
    if (evidence && !released) {
      const {mount}=await import('/suite-roster.js');
      mount(document.querySelector('main'),{
        user:{role:'admin',email:'admin@example.org'},data:{days:{[day.date]:day}},
        allocationTrail:{[day.date]:trail},status(){},
      });
      return;
    }
    planner({
      ui:{tools:document.querySelector('main'),render(){}}, day, rows:display(day), schedule:schedule(day),
      state:{id:'A',period:2,date:day.date}, assign:()=>{}, allocationTrail:evidence ? trail : undefined,
    });
  },{released,evidence,reopened,replaced,scheduled});
}

test('A replacement lesson starts without attribution and preserves the prior lesson in Day history',async({page})=>{
  await open(page,{replaced:true});
  const detail=page.locator('.ops-selected-relief');
  await expect(detail).toContainText('Drama');
  await expect(detail).toContainText('No verified decision');
  await detail.getByRole('button',{name:'Decision history'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Earlier decisions no longer apply');
  await expect(dialog).not.toContainText('Ryan');
  await expect(dialog).not.toContainText('Math');
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'Day history'}).click();
  await expect(dialog).toContainText('Ryan');
  await expect(dialog).toContainText('Lesson changed by Admin');
});

test('Latest decision follows a reopened duty and preserves manual No relief through another retry',async ({page})=>{
  await open(page,{reopened:true});
  const detail=page.locator('.ops-selected-relief');
  await expect(detail).toContainText('Unassigned');
  await expect(detail).toContainText('Latest decision · Fill gaps · revision 2');
  await page.locator('.ops-day-period').filter({hasText:'P4'}).click();
  await expect(detail).toContainText('No relief');
  await expect(detail).toContainText('Latest decision · Manual override by Ryan · revision 3');
});

test('A phone reviewer can follow the selected lesson without mixing other periods or undated evidence',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  await open(page);
  await expect(page.locator('.ops-selected-relief')).toContainText('Latest decision · Manual override by Ryan');
  await page.getByRole('button',{name:'Decision history'}).click();
  const modal=page.getByRole('dialog');
  await expect(modal).toContainText('P2 · 1P · Math');
  await expect(modal.locator('ol li')).toHaveText([/Alex Tan.*Remaining R 6/,/Ryan.*Teacher B → Teacher C/,/Admin.*Teacher C/]);
  await expect(modal).not.toContainText('Remaining R 4');
  await expect(modal.locator('ul')).toContainText('Operator unknown');
  expect(await modal.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await page.getByRole('button',{name:'Close'}).click();
  await page.locator('.ops-day-period').filter({hasText:'P4'}).click();
  await page.getByRole('button',{name:'Decision history'}).click();
  await expect(modal).toContainText('Remaining R 4');
  await expect(modal).not.toContainText('Ryan');
});

test('Day history survives a released absence without a remaining assignment card',async ({page})=>{
  await open(page,{released:true});
  await expect(page.getByRole('button',{name:'Decision history'})).toHaveCount(0);
  await page.getByRole('button',{name:'Day history'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Released Teacher C');
  await dialog.getByText('Review 2 periods').click();
  await expect(dialog.getByText(/Remaining R 4/)).toBeVisible();
});

test('Absent review data never enables a draft history or implies provenance',async ({page})=>{
  await open(page,{evidence:false});
  await expect(page.getByRole('button',{name:/Decision history|Day history/})).toHaveCount(0);
  await expect(page.locator('.ops-assignment-provenance')).toHaveCount(0);
});

test('On a phone, a dated editor sees the recorded rules and only checks for the selected period',async({page})=>{
  const db=new DatabaseSync(':memory:');
  try {
    const sql={exec:(query,...args)=>db.prepare(query).all(...args)};
    const source=emptyDay('2099-01-05');
    source.staff=['A','B','C'].map(id=>({id,name:'Teacher '+id,group:'EO',quota:'6',available:id==='B'?'4':'0-16'}));
    source.lessons=[{id:'lesson',subject:'Math',className:'1P',teachers:['A'],periods:'2,4'}];
    source.absences=[{id:'absence',staff:'A',periods:'2,4',note:'Private note'}];
    const {day,report}=run(source,'scheduled','auto','2099-01-04T05:00:00Z');
    recordScheduledAllocation(sql,day,report,1,Date.now(),source);
    day.policy.layers[2].maxTotal=14;
    const user={email:'duty@example.org',role:'user'};
    const data={days:{[day.date]:day},runs:[report],onDuty:{[day.date]:[user.email]}};
    await page.setViewportSize({width:360,height:780});
    await open(page,{scheduled:{user,data,...allocationView(sql,data,user)}});
    await page.getByRole('button',{name:'Decision history'}).click();
    const dialog=page.getByRole('dialog');
    await expect(dialog).toContainText('Scheduler');
    await expect(dialog).toContainText('P2 · 1P · Math');
    await expect(dialog).toContainText('Rotation in this run starts at the rank saved for this date or zero');
    await expect(dialog).toContainText('8 total');
    await expect(dialog).toContainText('2 schedule conflicts');
    await expect(dialog).not.toContainText(/14 total|P4|Teacher [AB]|Private note|absent|unavailable/i);
    expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    await dialog.getByRole('button',{name:'Close'}).click();
    await page.locator('.ops-day-period').filter({hasText:'P4'}).click();
    await page.getByRole('button',{name:'Decision history'}).click();
    await expect(dialog).toContainText('1 rejected for this period');
    await expect(dialog).not.toContainText('2 schedule conflicts');
  } finally { db.close(); }
});
