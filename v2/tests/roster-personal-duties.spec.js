import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { ownDuties } from '../server/wa.mjs';
import { personalFixture, user, monday, saturday } from './roster-personal-fixture.mjs';

const shell = readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace('<script type="module" src="./suite.js"></script>','');
const tables = page => page.locator('.ops-duty-table');

async function open(page, waDuties, rollover=false, exchange={}) {
  await page.setViewportSize({width:390,height:820});
  if (rollover) await page.clock.install({time:new Date('2027-01-03T23:59:00+08:00')});
  else await page.clock.setFixedTime(new Date(saturday + 'T10:00:00+08:00'));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://roster.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:shell});
    if (!/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/?date='+monday+'#Duties');
  await page.evaluate(async ({user,waDuties,exchange})=>{
    const {mount}=await import('./suite-roster.js');
    window.sent=[];
    mount(document.querySelector('main'),{data:{}, user, revision:0, exchange, waDuties,
      periodStarts:{0:'07:00',1:'07:30',2:'08:00'}, status(text){window.notice=text;},
      async save(data){window.sent.push(data);},
      async whatsapp(action,body) {
        window.sent.push({action,body});
        return {acknowledged:true,publication:body.publication};
      }});
  },{user,waDuties,exchange});
}

for (const screen of ['Duties','Lesson cover']) test(screen+' expires a cover request at the first bell without losing an open reply',async({page})=>{
  const expiresAt=Date.parse(monday+'T08:00:00+08:00');
  const request={id:'incoming',label:'P2 to P3 · Math',time:'08:00 to 09:00',venue:'Hall',from:'Colleague',to:'Me',
    incoming:true,status:'pending',expiresAt,reserveUntil:Date.parse(monday+'T06:00:00+08:00'),reliefCharge:2};
  const outgoing={...request,id:'outgoing',incoming:false,mine:true,from:'Me',to:'Another teacher'};
  await open(page,{},true,{[monday]:{requests:[request,outgoing]}});
  if(screen==='Lesson cover') await page.getByRole('button',{name:'Lesson cover',exact:true}).click();
  const button=name=>page.getByRole('button',{name,exact:true});
  await expect(button('Withdraw')).toBeVisible();
  await expect(page.getByText(/Reply before .*08:00.*SGT/).first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.notice)).toMatch(/1 (request needs|awaiting) your reply/);
  await button('Accept').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('2 R');
  await expect(dialog).toContainText('08:00');
  await expect(dialog).toContainText(/Held from Auto until .*06:00/);
  await page.clock.fastForward(request.reserveUntil-await page.evaluate(()=>Date.now()));
  await expect(dialog).toContainText('No hold on Auto');
  await expect(dialog.getByRole('button',{name:'Accept'})).toBeEnabled();
  await expect(page.getByText(/No hold on Auto/)).toHaveCount(3);
  await dialog.getByRole('button',{name:'Cancel'}).click();
  await button('Decline').click();
  await dialog.getByLabel('Reason for declining').fill('Keep my draft');
  if (screen==='Duties') await page.clock.fastForward(expiresAt-await page.evaluate(()=>Date.now())+1);
  else {
    await page.clock.setSystemTime(new Date(expiresAt));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  }
  await expect(dialog).toContainText('expired');
  await expect(dialog.getByLabel('Reason for declining')).toHaveValue('Keep my draft');
  await expect(dialog.getByRole('button',{name:'Decline'})).toBeDisabled();
  await dialog.getByRole('button',{name:'Cancel'}).click();
  for(const name of ['Accept','Decline','Withdraw']) await expect(button(name)).toHaveCount(0);
  await expect(page.getByText('expired',{exact:true})).toHaveCount(2);
  await expect.poll(()=>page.evaluate(()=>window.notice)).not.toMatch(/1 (request needs|awaiting) your reply/);
  expect(await page.evaluate(()=>window.sent)).toEqual([]);
});

// Run the legacy duty renderer with its own date, period and lesson helpers.
// Stub only the surrounding page and unrelated requests and notice controls.
function legacyTables(releases) {
  const source=readFileSync(new URL('../../roster-update/public/roster-operations-ui.js',import.meta.url),'utf8');
  const helpers=source.split('\n').filter(line=>
    /^ (const (esc=v|dateFormat=)|function (dateText|lessonHtml|periodHtml)\()/.test(line));
  const duties=source.slice(source.indexOf(' function drawDuties('),source.indexOf(' function drawAdhoc('));
  const draw=runInNewContext([...helpers,duties,'drawDuties'].join('\n'),{
    ownId:()=>1, notifications:()=>'', drawAcknowledgements(){}, drawTeacherOverlay(){},
  });
  const myDuties=Object.entries(releases).flatMap(([date,release])=>release.periods.map(row=>{
    const [timeStart,timeEnd]=release.periodTimes[row.period].split(' to ');
    return {...row,date,timeStart,timeEnd,staffId:1,status:'published'};
  }));
  const nodes={};
  draw({ctx:{},data:{today:saturday,myDuties,mutualRequests:[]}},
    {querySelector:key=>nodes[key]??={},querySelectorAll:()=>[]});
  return ['today','upcoming','past'].map(key=>nodes['[data-duty-'+key+']'].innerHTML);
}

test('Staff open the saved reason only for the selected duty without acknowledging the release',async({page})=>{
  const decision='Automatic selection | Remaining R 6\nRun by Test Allocator';
  const rows=[{period:3,subject:'Art',className:'3A',assignedBy:'Auto allocation',decision},
    {period:2,subject:'Music',className:'2A',assignedBy:'Officer',decision:'Manual override by <b>Test Officer</b>'}];
  await open(page,{[monday]:{publication:'next',periods:rows,publicationAction:'Published by Test Publisher'}});
  const table=tables(page);
  const art=table.getByRole('row').filter({hasText:'Art'});
  await art.getByText('Why this duty?').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Run by Test Allocator');
  await expect(dialog).toContainText('Published by Test Publisher');
  await expect(dialog).not.toContainText('Test Officer');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'View '+monday+' as a table'}).click();
  await page.getByText('Why this duty?').first().click();
  await expect(page.getByText('Manual override by <b>Test Officer</b>')).toBeVisible();
  await expect(dialog.locator('b')).toHaveCount(0);
  expect(await page.evaluate(()=>window.sent)).toEqual([]);
});

test('Classic date groups and all five duty columns retain their order, times, lesson lines and instructions',async({page})=>{
  const row={period:0,subject:'Art',className:'TG Blue',venue:'Studio',assignedBy:'Officer',
    instruction:'Read <b>Chapter 1</b>.\nSMC · Collect paper.'};
  const day=publication=>({publication,periods:[row],periodTimes:{0:'07:00 to 07:30',16:'23:50 to 24:00'}});
  const releases={
    '2027-01-05':day('later'), '2026-12-31':day('earlier'), [monday]:day('next'),
    '2027-01-01':day('yesterday'), [saturday]:{...day('today'),periods:[
      {...row,period:16,className:'4A',subject:'English',venue:'Library',assignedBy:'Auto allocation'},row,
    ]},
  };
  const reference=legacyTables(releases);
  await open(page,releases);
  await expect(page.getByRole('heading',{name:'Today · 2 Jan 2027 (Sat)'})).toBeVisible();
  const grid=tables(page);
  await expect(grid).toHaveCount(3);
  const {actual,expected}=await grid.evaluateAll((tables,reference)=>{
    const read=table=>[...table.rows].filter(row=>row.cells.length===5).map(row=>
      [...row.cells].map(cell=>[cell.textContent,cell.querySelectorAll('strong,small,span,br').length]));
    return {actual:tables.map(read),expected:reference.map(html=>
      read(new DOMParser().parseFromString(html,'text/html').querySelector('table')))};
  },reference);
  expect(actual).toEqual(expected);
  await expect(grid.first().locator('tbody b')).toHaveCount(0);
  await expect(grid.first().getByRole('button',{name:'Acknowledge my duties'})).toHaveCount(1);
  await expect(grid.nth(1).locator('tbody')).toHaveCount(2);
  expect(await page.evaluate(()=>window.sent)).toEqual([]);
});

test('Only the signed in published assignment reaches the duty table. A receipt covers its exact publication',async({page})=>{
  const fixture=personalFixture();
  let releases, id;
  try {
    const result=fixture.publish({stapler:true});
    id=result.id;
    releases=ownDuties(fixture.sql,result.data,user.email);
  } finally { fixture.db.close(); }
  await open(page,releases);
  const table=page.getByRole('table',{name:'Upcoming'});
  await expect(table).toContainText('Relief Art');
  await expect(table).toContainText('4B / Studio');
  await expect(table).not.toContainText(/Private|Never visible|Another teacher|medical|@/i);
  await expect(table).toContainText('No instructions recorded.');
  await expect(table.getByText('Not recorded',{exact:true})).toBeVisible();
  await table.getByRole('button',{name:'Acknowledge my duties'}).click();
  const modal=page.getByRole('dialog');
  await expect(modal).toContainText('P3 · 4B · Relief Art · Studio');
  await modal.getByRole('button',{name:'Acknowledge',exact:true}).click();
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(()=>window.sent)).toEqual([{action:'ack',body:{date:monday,publication:id}}]);
});

test('Hidden publication never supplies table rows, instructions or receipt controls',async({page})=>{
  const fixture=personalFixture();
  try {
    const {data}=fixture.publish({visible:false});
    await open(page,ownDuties(fixture.sql,data,user.email));
  } finally { fixture.db.close(); }
  await expect(tables(page)).toHaveCount(0);
  await expect(page.locator('main')).toContainText('No published upcoming duties.');
  await expect(page.locator('main')).not.toContainText(/Relief Art|Studio|Acknowledge my duties/);
});

test('Unverified and changed hours stay distinct. Long instructions and warnings remain readable on phones',async({page})=>{
  const note='First line\n'+'x'.repeat(7980)+'\nLast line';
  await open(page,{
    [monday]:{publication:'legacy',legacyAccount:true,periods:[{period:0},{period:19}]},
    [saturday]:{publication:'active',periodTimes:{1:'07:40 to 08:15'},earlierHours:{1:'07:30 to 08:00'},
      periods:[{period:1,subject:'Reading',className:'4A + TG Blue',venue:'Library',assignedBy:'Peer arrangement',
        combined:true,instruction:note}]},
  });
  const current=tables(page).first(), future=tables(page).last();
  await expect(future).toContainText('07:00 to 07:30 · Current reference only');
  await expect(future).toContainText('Time not recorded');
  await expect(future).toContainText('Subject not recorded');
  await expect(future).toContainText('Class or TG not recorded');
  await expect(future).toContainText('Venue not recorded');
  await expect(future).toContainText('The original account was not recorded.');
  await expect(current).toContainText('Now 07:40 to 08:15 · Earlier 07:30 to 08:00');
  await expect(current).toContainText('Published hours differ from current bell times.');
  await expect(current).toContainText('4A + TG Blue / Library');
  await expect(current).toContainText('Peer arrangement · Combined');
  await expect(current).not.toContainText(/Peer approved|Acknowledged/);
  expect(await current.locator('.ops-text').textContent()).toBe(note);
  for (const width of [320,390,1366]) {
    await page.setViewportSize({width,height:810});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    const limits=await current.evaluate(table=>{
      const host=table.parentElement, note=table.querySelector('.ops-text');
      host.scrollLeft=host.scrollWidth;
      const button=table.querySelector('button').getBoundingClientRect();
      return {left:button.left,right:button.right,scroll:host.scrollLeft,wrap:note.scrollWidth<=note.clientWidth+1};
    });
    expect(limits.wrap).toBe(true);
    expect(limits.left).toBeGreaterThanOrEqual(0);
    expect(limits.right).toBeLessThanOrEqual(width);
    if (width<=390) expect(limits.scroll).toBeGreaterThan(0);
  }
});

test('Midnight moves a duty from Upcoming to Today and keeps the open receipt for its original publication',async({page})=>{
  const day=(publication,subject)=>({publication,periodTimes:{1:'07:30 to 08:00'},
    periods:[{period:1,subject,className:'4A',venue:'Studio'}]});
  await open(page,{'2027-01-03':day('sunday','Art'),[monday]:day('monday','Math')},true);
  const today=page.getByRole('table',{name:/^Today/});
  await expect(today).toContainText('Art');
  await expect(page.getByRole('table',{name:'Upcoming'})).toContainText('Math');
  await today.getByRole('button',{name:'Acknowledge my duties'}).click();
  const modal=page.getByRole('dialog');
  await expect(modal).toContainText('Art');
  await page.clock.fastForward(65000);
  await expect(modal).toContainText('2027-01-03');
  await expect(modal).not.toContainText('Math');
  await expect(page.locator('.ops-duty-section').filter({hasText:'Today ·'})).toContainText('Math');
  await expect(page.locator('.ops-duty-section').filter({hasText:'Past duties'})).toContainText('Art');
  expect(await page.evaluate(()=>window.sent)).toEqual([]);
  await modal.getByRole('button',{name:'Acknowledge',exact:true}).click();
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(()=>window.sent.map(r=>r.body))).toEqual([{date:'2027-01-03',publication:'sunday'}]);
  await expect(today).toContainText('Math');
  await expect(page.getByRole('table',{name:'Past duties'})).toContainText('Art');
  await expect(page.getByRole('table',{name:'Upcoming'})).toHaveCount(0);
});
test('A revised peer agreement lists only the remaining periods without offering a new acceptance',async({page})=>{
  const row={id:'synthetic',label:'P2 to P4 · 4A · Art',from:'A',to:'B',incoming:true,
    status:'replaced',retainedPeriods:[2,4]};
  await open(page,{},true,{[monday]:{requests:[row]}});
  await expect(page.getByText('Agreement partly replaced · Remaining periods P2, P4')).toBeVisible();
  await expect(page.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Decline',exact:true})).toHaveCount(0);
});
