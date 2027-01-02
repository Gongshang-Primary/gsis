import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const date='2027-01-04';
async function open(page,role,{applied=true,quota='4',available='0-16'}={}) {
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:360,height:760});
  await page.clock.install({time:new Date(date+'T08:00:00+08:00')});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'+
      '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/suite-roster.css">'+
      '<link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-classic.css">'+
      '<nav id="nav"></nav><main></main><output></output>'});
    if (!/^\/[\w.-]+\.(js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/?date='+date+'#checkAvailability');
  await page.evaluate(async({date,role,applied,quota,available})=>{
    const {mount}=await import('/suite-roster.js');
    const {emptyDay}=await import('/suite-roster-policy.js');
    const staff=[{id:'a',name:'Alex'},{id:'b',name:'Blair'}];
    const lessons=[
      {id:'one',subject:'Math',className:'1A',periods:'1',teachers:['a'],suspended:true},
      {id:'two',subject:'English',className:'1B',periods:'3',teachers:['b']},
    ];
    const baseline={date,staff:[{id:'old',name:'Alex'}],lessons:[
      {...lessons[0],teachers:['old'],suspended:false},
    ]};
    const day={...emptyDay(date),lessons,...(applied && {staplerDate:date}),
      staff:staff.map(p=>({...p,group:'EO',available,quota})),
      absences:[{id:'away',staff:'b',periods:'2',note:'Private absence'}]};
    const data={days:{[date]:day},absenceCalendar:[{
      date,email:'a@gsps.edu.sg',periods:[1],reason:'Private report',
    }]};
    if (role==='power') data.onDuty={[date]:['demo@gsps.edu.sg']};
    const published={date,staff,lessons,baseline,staplerDate:date};
    window.reads=[];
    window.state='ready';
    const ctx={
      user:{role,email:'demo@gsps.edu.sg'},data:role==='user'?{}:data,revision:1,
      periodStarts:{0:'07:05',1:'07:35',2:'08:20',16:'16:10'},
      absenceContacts:role!=='user'?[{id:'a',name:'Alex',email:'a@gsps.edu.sg'}]:[],
      status(text) {document.querySelector('output').textContent=text;},
      async readTimetable(target) {
        window.reads.push('published '+target);
        if (window.state==='failure') throw Error('Connection lost.');
        if (window.state==='hidden' || target!==date) return {day:null};
        if (window.state==='applied') return {day:published,appliedVersion:4,
          periodTimes:Array.from({length:17},(_,p)=>{
            const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
            return clock(430+30*p)+' to '+clock(460+30*p);
          })};
        if (window.state==='renamed') return {day:{...published,staff:[{id:'a',name:'Casey'},staff[1]]}};
        if (window.state==='wrong date') return {day:{...published,baseline:{...baseline,date:'2027-01-11'}}};
        return {day:published};
      },
      async teacherPattern(target,name,type) {
        window.reads.push(type+' '+target);
        return {active:true,days:[baseline]};
      },
      async refreshRoster() {
        window.reads.push('editor');
        if (window.state==='failure') return false;
        ctx.revision++;
        ctx.data.absenceCalendar=[];
        return true;
      },
    };
    mount(document.querySelector('main'),ctx);
  },{date,role,applied,quota,available});
  return errors;
}

const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();
async function choose(page) {
  const picker=page.getByLabel('Check teachers together');
  await picker.selectOption({label:'Alex'});
  await picker.selectOption({label:'Blair'});
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
}

test('Applied timetable shows the frozen school times before any relief release',async({page})=>{
  const errors=await open(page,'user');
  await page.evaluate(()=>{window.state='applied';});
  await click(page,'Refresh availability');
  await expect(page.getByText('Applied suspended timetable · v4 · Mon, 4 Jan 2027 · Applied STAPLER')).toBeVisible();
  await choose(page);
  const rows=page.locator('.availability-table tbody tr');
  await expect(rows.first()).toContainText('07:10 to 07:40');
  await expect(rows.last()).toContainText('15:10 to 15:40');
  await expect(page.locator('main')).toContainText('Applied lessons only.');
  await expect(page.locator('main')).not.toContainText(/Private|@gsps/);
  expect(errors).toEqual([]);
});

test('Published gaps never certify availability and compare only against the matching frozen date',async({page})=>{
  const errors=await open(page,'user');
  await expect(page.getByText('Published timetable · Mon, 4 Jan 2027 · Applied STAPLER')).toBeVisible();
  await choose(page);
  const rows=page.locator('.availability-table tbody tr');
  await expect(rows).toHaveCount(17);
  await expect(rows.first()).toContainText('07:05 to 07:35');
  await expect(rows.last()).toContainText('16:10 to 16:40');
  await expect(rows.nth(1)).toContainText('Shared lesson gap');
  await expect(rows.nth(3).locator('td').nth(1)).toContainText('Blair');
  await expect(page.locator('main')).toContainText('A timetable gap does not confirm availability');
  await expect(page.locator('main')).not.toContainText(/selected free|Private|@gsps|relief eligibility/i);
  await click(page,'Compare baseline');
  await expect(page.getByText('Baseline unavailable for Blair.')).toBeVisible();
  await expect(rows.nth(1).locator('td').last()).not.toContainText('Alex');
  await expect(rows.nth(3).locator('td').last()).toContainText('Alex');
  await click(page,'Hide baseline');
  await expect(rows.nth(1).locator('td')).toHaveCount(2);
  await page.evaluate(()=>{window.state='wrong date';});
  await click(page,'Refresh availability');
  await click(page,'Compare baseline');
  await expect(page.getByText('No verified baseline for this date.')).toBeVisible();
  await page.evaluate(()=>{window.state='renamed';});
  await click(page,'Refresh availability');
  await expect(page.locator('.teacher-chip')).toHaveCount(1);
  await expect(page.locator('.teacher-chip')).toContainText('Blair');
  await expect(page.locator('.availability-table')).not.toContainText(/Alex|Casey/);
  await page.locator('input[type=date]').first().fill('2027-01-05');
  await expect(page.getByText('Timetable not yet available for this date.')).toBeVisible();
  await expect(page.locator('.teacher-chip,.availability-table')).toHaveCount(0);
  expect(await page.evaluate(()=>window.reads)).toEqual(Array(3).fill('published '+date).concat('published 2027-01-05'));
  expect(errors).toEqual([]);
});

test('Staff can retry an expired read without retaining lessons after withdrawal',async({page})=>{
  const errors=await open(page,'user');
  await choose(page);
  await page.clock.fastForward(61000);
  await expect(page.getByText(/This view may be out of date/)).toBeVisible();
  await page.evaluate(()=>{window.state='failure';});
  await click(page,'Refresh availability');
  await expect(page.locator('main')).toContainText('Connection lost.');
  await expect(page.locator('.availability-table,.teacher-chip')).toHaveCount(0);
  await page.evaluate(()=>{window.state='hidden';});
  await click(page,'Try again');
  await expect(page.getByText('Timetable not yet available for this date.')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/Alex|Blair/);
  expect(await page.evaluate(()=>window.reads)).toEqual(Array(3).fill('published '+date));
  expect(errors).toEqual([]);
});

test('An upload with no working periods or weekly R distinguishes shared lesson gaps from permission to cover',async({page})=>{
  const errors=await open(page,'admin',{applied:false,quota:'',available:''});
  const inputs=page.getByRole('region',{name:'Relief inputs'});
  await expect(inputs).toContainText('No working periods listed · 2 of 2');
  await expect(inputs).toContainText('Weekly R unverified · 2 of 2');
  await expect(inputs).not.toContainText(/Alex|Blair|Private/);
  await choose(page);
  await expect(page.getByText('Eligible together for relief · 0 of 17 periods')).toBeVisible();
  await click(page,'Find meeting time');
  const rows=page.locator('.availability-table tbody tr');
  await expect(rows.nth(4)).not.toContainText('No recorded conflict for all');
  await click(page,'Show lesson gaps only');
  await expect(rows.nth(4)).toContainText('Shared lesson gap');
  await expect(rows.nth(3)).not.toContainText('Shared lesson gap');
  await expect(page.locator('main')).toContainText('A timetable gap does not confirm availability.');
  await expect(page.locator('main')).not.toContainText('No recorded conflict for all');
  await click(page,'Check all conflicts');
  await expect(rows.nth(4)).not.toContainText('Shared lesson gap');
  await click(page,'Check relief eligibility');
  await expect(inputs).toBeVisible();
  await click(page,'Review staff periods');
  await expect(page).toHaveURL(/date=2027-01-04#Staff$/);
  expect(await page.evaluate(()=>window.reads)).toEqual([]);
  expect(errors).toEqual([]);
});

test('A verified zero balance does not count as missing R',async({page})=>{
  const errors=await open(page,'power',{quota:'0',available:''});
  const inputs=page.getByRole('region',{name:'Relief inputs'});
  await expect(inputs).toContainText('No working periods listed · 2 of 2');
  await expect(inputs).not.toContainText('Weekly R unverified');
  await page.clock.fastForward(61000);
  await expect(inputs).toBeHidden();
  expect(errors).toEqual([]);
});

test('No shared relief eligibility still allows meeting gaps on the working timetable',async({page})=>{
  await page.setViewportSize({width:360,height:780});
  const errors=await open(page,'admin',{applied:false,quota:'0'});
  await choose(page);
  const source=page.getByText('Working timetable · Mon, 4 Jan 2027',{exact:true});
  await expect(source).toBeVisible();
  await expect(page.getByText('Eligible together for relief · 0 of 17 periods')).toBeVisible();
  await expect(page.locator('main')).toContainText('Insufficient R');
  await expect(page.locator('main')).not.toContainText('Applied STAPLER');
  await click(page,'Find meeting time');
  await expect(source).toBeVisible();
  await expect(page.locator('.teacher-chip')).toHaveCount(2);
  await expect(page.locator('.availability-table tbody tr').nth(4)).toContainText('No recorded conflict for all');
  await expect(page.getByRole('button',{name:'Compare baseline'})).toHaveCount(0);
  await click(page,'Check relief eligibility');
  await click(page,'All teachers');
  await expect(page.getByText(/Eligible together for relief/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('A manager compares working periods, reports and a suspension, then refreshes stale eligibility',async({page})=>{
  const errors=await open(page,'admin');
  const source=page.getByText('Working timetable · Mon, 4 Jan 2027 · Applied STAPLER');
  await expect(source).toBeVisible();
  await expect(page.locator('main')).toContainText('16:10 to 16:40');
  await choose(page);
  const summary=page.getByText(/Eligible together for relief/);
  await expect(summary).toContainText('of 17 periods');
  await expect(page.locator('main')).toContainText('Exclusions across all teachers');
  await expect(page.locator('main')).not.toContainText('quota-unverified');
  await click(page,'Find meeting time');
  await expect(source).toBeVisible();
  await expect(summary).toHaveCount(0);
  const rows=page.locator('.availability-table tbody tr');
  await expect(rows).toHaveCount(17);
  await expect(rows.nth(1).locator('td').nth(1)).toContainText('Alex');
  await expect(rows.nth(2).locator('td').nth(1)).toContainText('Blair');
  await expect(rows.nth(3).locator('td').nth(1)).toContainText('Blair');
  await expect(rows.nth(4)).toContainText('No recorded conflict for all');
  await expect(page.locator('.availability-table')).not.toContainText(/Private|absence|report|@gsps/);
  await click(page,'Compare baseline');
  await expect(page.getByText('Baseline unavailable for Blair.')).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(page.getByText(/This view may be out of date/)).toBeVisible();
  await expect(rows.nth(1)).toContainText('Shared lesson gap');
  await expect(page.locator('.availability-table')).not.toContainText('No recorded conflict');
  await click(page,'Check relief eligibility');
  await expect(summary).toHaveCount(0);
  await expect(page.getByText('Refresh to check relief eligibility.')).toBeVisible();
  await page.evaluate(()=>{window.state='failure';});
  await click(page,'Refresh availability');
  await expect(page.getByText(/Refresh failed/)).toBeVisible();
  await page.evaluate(()=>{window.state='ready';});
  await click(page,'Retry availability');
  await expect(page.locator('main')).toContainText('All selected eligible');
  await expect(summary).toBeVisible();
  await click(page,'Find meeting time');
  await expect(rows.nth(1)).toContainText('No recorded conflict for all');
  await expect(rows.nth(2).locator('td').nth(1)).toContainText('Blair');
  await click(page,'Clear selection');
  await expect(rows).toHaveCount(0);
  expect(await page.evaluate(()=>window.reads)).toEqual(['all '+date,'editor','editor']);
  expect(errors).toEqual([]);
});

test('A duty officer cannot open an unpublished baseline through the comparison',async({page})=>{
  const errors=await open(page,'power');
  await click(page,'Find meeting time');
  await choose(page);
  await page.evaluate(()=>{window.state='hidden';});
  await click(page,'Compare baseline');
  await expect(page.getByText('No verified baseline for this date.')).toBeVisible();
  await expect(page.getByText('No baseline lesson')).toHaveCount(0);
  await page.evaluate(()=>{window.state='ready';});
  await click(page,'Compare baseline');
  await expect(page.getByText('No baseline lesson')).toBeVisible();
  expect(await page.evaluate(()=>window.reads)).toEqual(['published '+date,'published '+date]);
  expect(errors).toEqual([]);
});
