import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {reviewRecessDay} from '../public/roster-rules.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const date='2099-01-05';
const venueImpact={date,version:3,count:0,edition:1,revision:0};
const forms=[{name:'4A',level:4},{name:'4B',level:4}];
const follow={id:'follow',from:date,to:date,levels:[4],periodsByLevel:{},followLevels:[4]};
const fixed={id:'fixed',from:date,to:date,levels:[4],periodsByLevel:{4:[8]}};
const rules={baseName:'Indoor',activations:[follow,fixed]};
const day={date,formClasses:forms,baselineRecess:{4:[6]}};
const proposed={...day,staplerDate:date,appliedRecess:{version:3,forms,defaults:{4:[6]},
  breaks:[{className:'4A',periods:[8],defaultPeriods:[6]},{className:'4B',periods:[6],defaultPeriods:[6]}]}};
const slots=source=>reviewRecessDay(rules,source,defaultPeriodStarts).slots;
const recessReview={before:slots(day),after:slots(proposed),overridden:['4B'],issues:[],priorIssues:[]};

async function open(page,role) {
  const writes=[];
  await page.exposeFunction('saveForTest',change=>{writes.push(change);});
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({role,date,recessReview,venueImpact})=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const user={email:'test@gsps.edu.sg',role:'user'};
    const operational=[{id:'art',subject:'Art',className:'4A',teachers:['a'],periods:'1',venue:''}];
    const lessons=[...operational,...['4A','4B'].map(className=>({id:'break'+className,
      subject:'Recess',recess:true,className,teachers:[],periods:className==='4A'?'8':'6',
      defaultPeriods:'6',venue:''}))];
    const state={date,revision:4,version:3,confirmedVersion:3,initialised:true,canEdit:role!=='guest',
      canApply:role==='manager',venueImpact:role==='manager' ? venueImpact : undefined,lessons,startLessons:operational,operational,
      staff:[{id:'a',name:'One'}],history:[],requests:[],recessReview,
      reliefImpact:{kept:6,reopened:2,ended:1,removedHolds:0,unfilled:3,releasedChanges:1},
      currentAbsences:{date,version:3,revision:4,records:[],checkedAt:new Date().toISOString()}};
    const ctx={user,revision:4,status(){},save:window.saveForTest,stapler:async({action})=>action==='acquire'
      ? {...state,token:'lease',lock:{owner:user.email,expiresAt:Date.now()+120000}} : state};
    sharedStapler({tools:document.querySelector('main div')},ctx,date,()=>{});
  },{role,date,recessReview,venueImpact});
  await expect(page.getByRole('table',{name:'Teachers timetable'})).toBeVisible();
  return writes;
}
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
const table=root=>root.getByRole('table',{name:'Recess supervision'});
async function checkReview(root) {
  const review=table(root);
  await expect(review).toBeVisible();
  const row=review.getByRole('row').filter({hasText:'4A'});
  await expect(row.getByRole('cell')).toHaveText(['P6, P8','P8 · Changed','Explicit periods, Applied STAPLER v3']);
  await expect(review.getByRole('row').filter({hasText:'4B'}).getByRole('cell'))
    .toHaveText(['P6, P8','P6, P8','Applied STAPLER v3, Explicit periods']);
  await expect(root).toContainText('Fixed periods still apply to 4B');
}

test('duty officer reviews the same recess changes on the Changes tab and before Apply',async({page})=>{
  const writes=await open(page,'manager');
  await click(page,'Start editing');
  await click(page,'Changes');
  await checkReview(page.locator('main'));
  await click(page,'Apply to Roster');
  const dialog=page.getByRole('dialog',{name:'Apply to Roster'});
  await checkReview(dialog);
  await expect(dialog).toContainText('6 kept · 2 reopened · 1 no longer needed · 0 decisions removed · 3 unfilled');
  await expect(dialog).toContainText('1 duty differs from the last release.');
  await expect(dialog).toContainText('Apply does not update issued duties.');
  await expect(dialog).toContainText('Reopened periods are available for Auto or manual assignment.');
  await click(dialog,'Cancel');
  expect(writes).toEqual([]);
  await click(page,'Apply to Roster');
  await click(dialog,'Apply to Roster');
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toEqual({applyStapler:{date,version:3,revision:4,token:'lease',venueReview:venueImpact}});
});

for (const role of ['sponsored','guest']) test(role+' cannot see officer recess evidence even in an overbroad response',async({page})=>{
  const writes=await open(page,role);
  if (role==='sponsored') {
    await click(page,'Start editing');
    await click(page,'Changes');
  } else await expect(page.getByRole('button',{name:'Changes'})).toHaveCount(0);
  await expect(table(page)).toHaveCount(0);
  await expect(page.getByText(/Relief after Apply/)).toHaveCount(0);
  await expect(page.getByText('Applied STAPLER v3',{exact:false})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Apply to Roster'})).toHaveCount(0);
  expect(writes).toEqual([]);
});
