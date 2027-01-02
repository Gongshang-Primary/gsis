import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';

async function open(page,role='admin',rosterTerms=[],unconfirmed=false) {
  await page.route('**/*',async route=>{
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://statistics.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta name="viewport" content="width=device-width">'+
      ['base','table','suite','roster-classic','suite-roster'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
      '<output></output><main id="content" class="roster-online"></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    const file = pathname==='/exceljs.min.js' ? '../node_modules/exceljs/dist/exceljs.min.js' : '../public'+pathname;
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL(file,import.meta.url))});
  });
  await page.goto('https://statistics.test/');
  await page.evaluate(async ({role,rosterTerms,unconfirmed})=>{
    const {panel} = await import('/suite-calendar-ui.js');
    const {statistics} = await import('/roster-tools.js');
    const user = {role,email:'test@example.com'};
    const staff = Array.from({length:42},(_,i)=>({id:'id'+i,name:'Teacher '+i,given:'3',entitlement:'8'}));
    const days={}, published={}, onDuty={};
    for (let i=1;i<=9;i++) {
      const date = '2027-01-0'+i;
      days[date]={staff,absences:[{staff:'id0',periods:'1-3',reason:'Private'}]};
      published[date]=i===1 ? staff.slice(1).map((p,n)=>({
        coverStaffId:p.id,cover:p.name,period:1,subject:'Art',className:'1A',charge:n?1:0,
      })) : [];
      if (i===1) onDuty[date]=[user.email];
    }
    if (unconfirmed==='duplicate') {
      const disputed=published['2027-01-01'][0];
      published['2027-01-01'].push({...disputed,id:'other',charge:1});
    } else if (unconfirmed) {
      published['2027-01-01'][0].accountingUnconfirmed=true;
      published['2027-01-02']=[{coverStaffId:'id2',cover:'Teacher 2',period:2,actualReviewRequired:true,reason:'Private'}];
    }
    const absenceCalendar=[
      {date:'2027-01-03',email:'private@example.test',periods:[0,1],reason:'Private'},
      {date:'2027-01-03',email:'private@example.test',start:'13:00',end:'14:00'},
    ];
    const ctx={user,rosterTerms,data:{days,published,onDuty,absenceCalendar},status:t=>document.querySelector('output').textContent=t};
    statistics(panel(document.querySelector('main'),user.email),ctx,'2027-01-09',{});
  },{role,rosterTerms,unconfirmed});
}

const click = (page,name)=>page.getByRole('button',{name,exact:true}).click();
async function download(page,choice) {
  await click(page,'Export Excel');
  const downloaded = page.waitForEvent('download');
  await click(page,choice);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await readFile(await (await downloaded).path()));
  return book.worksheets[0].getSheetValues();
}

test('unverified cover stays explicit on screen and in visible and full workbooks',async({page})=>{
  await open(page,'admin',[],true);
  await expect(page.getByText(/Absences count timetable entries only/)).toBeVisible();
  await expect(page.getByText('40 known cover periods')).toBeVisible();
  const first=page.getByRole('row').filter({has:page.getByRole('button',{name:'Teacher 1',exact:true})});
  await expect(first.getByText('Unavailable',{exact:true})).toHaveCount(3);
  await click(page,'Show chart');
  await expect(page.locator('section').getByRole('button',{name:/^Teacher (1|2)\b/})).toHaveCount(0);
  await expect(page.getByText('Bars 1 to 20 of 40')).toBeVisible();
  await expect(page.locator('section').getByRole('button',{name:/^Teacher 10\b/})).toHaveCount(1);
  const sheet=await download(page,'Export Visible');
  expect(sheet[1][2]).toMatch(/timetable/i);
  expect(sheet.find(r=>r?.[1]==='Teacher 1').slice(-3)).toEqual(Array(3).fill('Unavailable'));
  expect(sheet.find(r=>r?.[1]==='Teacher 2').slice(-3)).toEqual(['1 known','0 known','1 known']);
  // Export Visible uses the table's display values. Export All retains numbers.
  expect(sheet.find(r=>r?.[1]==='Teacher 3').slice(-3)).toEqual(['1','0','1']);
  const group=page.getByLabel('Group by');
  await group.selectOption('matrix');
  await page.getByLabel('Measure',{exact:true}).selectOption('charged');
  const matrix=await download(page,'Export All');
  expect(matrix.find(r=>r?.[1]==='Teacher 2').slice(2,5)).toEqual(['1 known',1,'Unavailable']);
  await group.selectOption('date');
  const daily=await download(page,'Export All');
  expect(daily[2].slice(-3)).toEqual(['40 known','0 known','40 known']);
  expect(daily[3].slice(-3)).toEqual(Array(3).fill('Unavailable'));
  await group.selectOption('activity');
  const activity=await download(page,'Export All');
  expect(JSON.stringify(activity)).toContain('Unverified cover');
  expect(JSON.stringify(activity)).not.toContain('Private');
});

test('Teacher filters update the chart, totals and Excel across row pages', async ({page})=>{
  await open(page);
  await expect(page.getByText('Rows 1 to 40 of 42')).toBeVisible();
  await click(page,'Next rows');
  await expect(page.locator('tbody tr:visible')).toHaveCount(2);
  await expect(page.locator('section')).toBeHidden();
  await click(page,'Show chart');
  await click(page,'Next bars');
  await expect(page.getByText('Bars 21 to 40 of 42')).toBeVisible();
  await click(page,'Filter Teacher');
  await page.getByLabel('Filter by condition').selectOption('Is equal to');
  await page.getByLabel('Condition value').fill('Teacher 1');
  await click(page,'OK');
  await expect(page.getByText('Bars 1 to 1 of 1')).toBeVisible();
  const totals = page.locator('div.toolbar').filter({has:page.getByRole('button',{name:'Hide chart'})});
  for (const expected of ['1 cover period','1 combined','0 R used']) await expect(totals).toContainText(expected);
  await page.locator('section').getByRole('button',{name:/Teacher 1/}).click();
  await expect(page.getByRole('dialog')).toContainText('Combined · Periods 1 · 1A · Art');
  await click(page,'Close');
  const filtered = await download(page,'Export Visible');
  expect(filtered.slice(2).map(row=>row[1])).toEqual(['Teacher 1']);
  const all = await download(page,'Export All');
  expect(all.slice(2)).toHaveLength(42);
  expect(JSON.stringify(all)).not.toContain('Private');
  await click(page,'Clear filters');
  await expect(page.getByText('Rows 1 to 40 of 42')).toBeVisible();
});

test('Date presets, cumulative, matrix and annual figures remain distinct',async ({page})=>{
  await open(page);
  const group = page.getByLabel('Group by');
  await group.selectOption('running');
  const cumulative = await download(page,'Export All');
  expect(cumulative.at(-1).slice(1)).toEqual(['2027-01-09','Hidden',9,27,0,41,1,40]);
  await group.selectOption('matrix');
  await click(page,'Later dates');
  await expect(page.getByRole('button',{name:/Filter 2027-01-09/})).toBeVisible();
  expect((await download(page,'Export All'))[1].slice(1)).toHaveLength(11);
  await group.selectOption('annual');
  await expect(page.getByText(/opening replaces earlier balances/)).toBeVisible();
  expect((await download(page,'Export All'))[2].slice(1,9)).toEqual([1,'Teacher 0','2027-01-09',3,0,3,8,37.5]);
  await group.selectOption('activity');
  await page.getByLabel('Relief figures').selectOption('completed');
  await expect(page.locator('output')).toContainText('Completion unavailable');
  await expect(page.getByText(/Completion unavailable\. Roster/).filter({visible:true})).toBeVisible();
  await expect(page.locator('option[value="semester"]')).toBeDisabled();
  await expect(page.locator('option[value="term"]')).toBeDisabled();
  await expect(page.locator('tbody tr:visible')).toHaveCount(9);
  await page.getByLabel('From date').fill('');
  await expect(page.locator('output')).toContainText('Choose both dates');
  await expect(page.locator('tbody tr')).toHaveCount(0);
  await page.getByLabel('Past ranges').selectOption('month');
  await expect(page.getByLabel('From date')).toHaveValue('2026-12-01');
  await expect(page.getByLabel('To date')).toHaveValue('2026-12-31');
  await expect(page.getByText(/No matching records/)).toBeVisible();
});

test('A phone duty officer can inspect one authorised day without seeing other dates in Excel',async ({page})=>{
  await page.setViewportSize({width:360,height:740});
  await open(page,'user');
  await expect(page.getByLabel('Group by').locator('option[value="annual"]')).toHaveCount(0);
  await expect(page.getByLabel('Group by').locator('option[value="reports"]')).toHaveCount(0);
  await page.getByLabel('Group by').selectOption('date');
  await click(page,'2027-01-01');
  await expect(page.getByRole('dialog')).toContainText('Teacher 0 · Timetable absence · Periods 1, 2, 3');
  await expect(page.getByRole('dialog')).not.toContainText('Private');
  await click(page,'Close');
  await click(page,'Show chart');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const rows = await download(page,'Export All');
  expect(rows.slice(2).map(r=>r[1])).toEqual(['2027-01-01']);
});

test('Released school presets use complete periods and display missing calendar coverage',async ({page})=>{
  await page.clock.setFixedTime(new Date('2027-01-09T02:00:00Z'));
  await open(page,'admin',[
    {term:3,from:'2026-06-29',to:'2026-09-04'},
    {term:4,from:'2026-09-14',to:'2026-11-20'},
    {term:1,from:'2027-01-04',to:'2027-03-12'},
  ]);
  await page.getByText(/Data coverage/).click();
  await expect(page.locator('details')).toContainText('9 hidden publications');
  await expect(page.locator('details')).toContainText('41 assigned periods');
  await page.getByLabel('Past ranges').selectOption('term');
  await expect(page.getByLabel('From date')).toHaveValue('2026-09-14');
  await expect(page.getByLabel('To date')).toHaveValue('2026-11-20');
  await expect(page.locator('details')).toContainText('0 of 68 calendar dates');
  const archive=page.getByRole('link',{name:'View earlier Google history (read only)'});
  await expect(archive).toHaveAttribute('href','https://roster.gsps.edu.sg/archive.html');
  await expect(page.locator('details')).toContainText('Statistics · SMC / Admin');
  await expect(page.locator('details')).toContainText('Do not assume zero activity');
  await page.getByLabel('Past ranges').selectOption('semester');
  await expect(page.getByLabel('From date')).toHaveValue('2026-06-29');
  await expect(page.getByLabel('To date')).toHaveValue('2026-11-20');
  await page.getByLabel('Group by').selectOption('annual');
  await expect(page.getByLabel('Past ranges')).toBeDisabled();
});

test('A disputed duplicate is absent from bars and all totals and both receipts remain reviewable',async({page})=>{
  await open(page,'admin',[],'duplicate');
  await page.getByText(/Data coverage/).click();
  await expect(page.locator('details')).toContainText('1 teacher period with conflicting claims');
  const first=page.getByRole('row').filter({has:page.getByRole('button',{name:'Teacher 1',exact:true})});
  await expect(first.getByText('Unavailable',{exact:true})).toHaveCount(3);
  await click(page,'Show chart');
  await expect(page.locator('section').getByRole('button',{name:/^Teacher 1\b/})).toHaveCount(0);
  await click(page,'Teacher 1');
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText(/Duplicate teacher period/)).toHaveCount(2);
  await click(page,'Close');
  await page.getByLabel('Group by').selectOption('activity');
  const activity=await download(page,'Export All');
  expect(activity.filter(row=>row?.[2]==='Teacher 1' && row?.at(-1)?.includes('Duplicate teacher period'))).toHaveLength(2);
});

test('The report dates workbook keeps totals separate from timetable entries with no account or note',async({page})=>{
  await open(page);
  await page.getByLabel('Group by').selectOption('reports');
  await expect(page.getByText(/Only dates with loaded calendar reports/)).toBeVisible();
  const table=await download(page,'Export All');
  expect(table[2].slice(1)).toEqual(['2027-01-03',2,1,'2 known',1,0,1]);
  expect(JSON.stringify(table)).not.toMatch(/private|13:00|14:00/i);
});
