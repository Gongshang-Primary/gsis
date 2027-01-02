import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { currentDutiesLink } from '../server/wa-roster.mjs';

const shell=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace('<script type="module" src="./suite.js"></script>','');
const date='2099-01-05', old='2019-01-07';
const earlier='c696098a-a30b-4132-b646-34ec2ef6d972';
const latest='ab2ca78d-8764-48a3-bc14-2a7c186dbb2e';
const click=(root,name)=>root.getByRole('button',{name,exact:true}).click();
async function open(page,{partial=false,hidden=false,oldLink=false,overview=false,changed=false}={}) {
  await page.setViewportSize({width:360,height:760});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/v2/roster/') return route.fulfill({contentType:'text/html',body:shell});
    const file=url.pathname.match(/^\/v2\/roster\/([\w.-]+\.(?:js|css))$/)?.[1];
    if (!file) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public/'+file,import.meta.url))});
  });
  const url=new URL(currentDutiesLink(date,oldLink ? earlier : latest));
  url.hostname='roster.test';
  if (overview) url.search='';
  await page.goto(url.href);
  await page.evaluate(async({date,old,latest,partial,hidden,changed})=>{
    const {mount}=await import('./suite-roster.js');
    const today=new Date(Date.now()+480*60000).toISOString().slice(0,10);
    window.calls=[];
    const context={data:{},exchange:{},periodStarts:{2:'08:00',3:'08:30',4:'09:00'},
      user:{role:'user',email:'synthetic@gsps.edu.sg'},revision:5,
      waDuties:!partial || hidden ? {} : {[date]:{publication:latest,acknowledged:false,
        periods:[{period:3,subject:'Current Art',instruction:'Use current materials'}]}},
      waCancellations:hidden ? {} : {
        [date]:{publication:latest,removed:[{period:2,publishedAt:Date.parse('2027-01-02T00:10Z'),
          earlierAcknowledgedAt:Date.parse('2027-01-01T23:00Z')}]},
        [old]:{publication:'older',removed:[{period:4}]}},
      async teacherPattern(day,teacher,type,publication) {
        window.calls.push({day,teacher,type,publication});
        return {suspendedTimetable:true,publication:changed?'unexpected':day===today?'today':latest,day:{date:day,absent:[],
          lessons:[{subject:changed?'Unavailable lesson':day===today?'Today only':'Released timetable',periods:'2'}]}};
      },
      async whatsapp(action,body) {window.calls.push({action,body});return {acknowledged:true,publication:body.publication};},
      status(text) {document.querySelector('#status').textContent=text;},
    };
    window.swap=()=>{context.user.email='other@gsps.edu.sg';};
    mount(document.querySelector('main'),context);
  },{date,old,latest,partial,hidden,changed});
}

test('The exact published cancellation opens its own timetable without granting a new receipt',async({page})=>{
  await open(page);
  await expect(page.getByText('Relief cancelled · '+date+' · P2')).toBeVisible();
  await expect(page.getByText(/Earlier publication acknowledged/)).toBeVisible();
  await expect(page.getByText(/earlier receipt applies only/)).toBeVisible();
  await expect(page.getByText('Released timetable')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Your timetable · 5 Jan 2099 (Mon)'})).toBeVisible();
  await expect(page.getByText(/Today only|earlier roster/)).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Acknowledge my duties'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  expect(await page.evaluate(()=>window.calls)).toEqual([{day:date,teacher:undefined,type:'mine',publication:latest}]);
});

test('An older link warns before opening the current partial duty and only acknowledges that duty',async({page})=>{
  await open(page,{partial:true,oldLink:true});
  const warning=page.locator('main').getByText(/message links to an earlier roster/);
  await expect(warning).toBeVisible();
  await expect(page.getByRole('heading',{name:'Selected duties · '+date})).toBeVisible();
  await expect(page.getByText('Use current materials')).toBeVisible();
  await click(page,'Acknowledge my duties');
  const modal=page.getByRole('dialog');
  await expect(modal).toContainText('P3');
  await expect(modal).not.toContainText('P2');
  await click(modal,'View timetable');
  await expect(modal).toContainText('Released timetable');
  await expect(modal).toContainText('This shows the timetable at release');
  expect(await page.evaluate(()=>window.calls.map(item=>item.publication))).toEqual([latest,latest]);
  await click(modal,'Acknowledge');
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(()=>window.calls.filter(item=>item.action))).toEqual([
    {action:'ack',body:{date,publication:latest}}]);
  await expect(page.getByText('Relief cancelled · '+date+' · P2')).toBeVisible();
});

test('A hidden release cannot be distinguished from a notice for a different account',async({page})=>{
  await open(page,{hidden:true});
  await expect(page.getByText(/cannot be verified for your account/)).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/cancelled|Earlier publication|timetable ·|hidden|Current Art/i);
  expect(await page.evaluate(()=>window.calls)).toEqual([]);
});

test('A newer timetable cannot be spliced into a cancellation and an account change blocks acknowledgement',async({page})=>{
  await open(page,{partial:true,changed:true});
  await expect(page.getByText(/Refresh before comparing/)).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Unavailable lesson');
  await click(page,'Acknowledge my duties');
  const modal=page.getByRole('dialog');
  await page.evaluate(()=>window.swap());
  await click(modal,'Acknowledge');
  await expect(modal).toContainText('roster changed');
  expect(await page.evaluate(()=>window.calls.filter(item=>item.action))).toEqual([]);
});

test('The ordinary calendar still opens today and past cancellation evidence stays separate',async({page})=>{
  await open(page,{overview:true});
  await expect(page.getByText('Today only')).toBeVisible();
  await page.getByText('Past cancellations · 1').click();
  const oldCard=page.locator('.relief-cancelled').filter({hasText:old});
  await expect(oldCard).toContainText('P4');
  await expect(oldCard).not.toContainText(/acknowledged|receipt|saved/);
});
