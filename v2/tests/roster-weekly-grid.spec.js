import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function localTimetable(page) {
  await page.setViewportSize({width:360,height:740});
  await page.route('**/*', route => {
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://roster.test') return route.abort();
    if (pathname === '/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-timetable.css"><main></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
}

async function week(page, role, readOnly = false, unlinked = false) {
  await localTimetable(page);
  await page.evaluate(async ({role,readOnly,unlinked})=>{
    const {timetable} = await import('./roster-timetable.js');
    const {panel} = await import('./suite-calendar-ui.js');
    const make = (date,subject) => ({
      date,staff:[{id:date,name:'Casey'}],
      lessons:[{periods:'11-12',teachers:[date],subject,className:'4A · G1',venue:'Hall'}],
    });
    const day=make('2027-01-05','Tuesday class');
    const user={role,email:'teacher@gsps.edu.sg'};
    window.reads=[];
    const ctx={user,periodStarts:{11:'12:40',12:'13:10'},data:{
      onDuty:{[day.date]:[user.email]}, days:{
        '2027-01-04':make('2027-01-04','Private draft'),
        '2027-01-11':make('2027-01-11','Next week'),
      }},
      async readTimetable(date) {
        window.reads.push(date);
        if(date==='2027-01-04') return {day:make(date,'Published lesson')};
        if(date==='2027-01-06') return {day:make('2027-01-11','Wrong date')};
        if(date==='2027-01-07') throw Error('Unavailable');
        return {day:null};
      },
    };
    if (unlinked) {
      day.staplerDate=day.date;
      ctx.teacherPattern=async () => ({active:true,days:[make(day.date,'Original lesson')]});
    } else if (role==='pattern') {
      day.staplerDate=day.date;
      ctx.teacherPattern=async () => ({active:true,week:'even',days:[
        {...make(day.date,'Original lesson'),week:'even'},
        {...make('2027-01-12','Odd lesson'),week:'odd'},
      ]});
    }
    timetable({ui:panel(document.querySelector('main'),user.email),day,ctx,readOnly});
  },{role,readOnly,unlinked});
  await page.getByLabel('Teacher',{exact:true}).fill('Casey');
  if (role==='pattern' || unlinked) return;
  const toggle=page.getByRole('button',{name:'Weekly timetable'});
  await toggle.click();
  const table=page.getByRole('table',{name:'Teacher: Casey',exact:true});
  await expect(table).toBeVisible();
  return {table,toggle};
}

for (const readOnly of [true,false]) {
  test('Teacher week respects publication boundaries for '+(readOnly?'staff':'duty officers'),async ({page})=>{
    const {table,toggle}=await week(page,'user',readOnly);
    await expect(table.locator('tbody tr')).toHaveCount(5);
    await expect(table.getByText('Unavailable',{exact:true})).toHaveCount(3);
    await expect(table).toContainText('Published lesson');
    await expect(table).not.toContainText(/Private draft|Wrong date|Next week/);
    await expect(table.locator('tbody tr').nth(1).locator('td').nth(11).locator('div > *'))
      .toHaveText(['Tuesday class','4A','Hall','G1']);
    await expect(table.locator('thead tr').first().locator('th').nth(12).locator('span'))
      .toHaveText(['12:40','13:10']);
    await expect(table.locator('thead tr').last().locator('th').last()).toHaveText('P16');
    expect(await page.evaluate(()=>window.reads)).toEqual(['2027-01-04','2027-01-06','2027-01-07','2027-01-08']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
    await toggle.click();
    await expect(table).toHaveCount(0);
    await expect(page.locator('.timetable-grid')).toBeVisible();
  });
}

test('An administrator sees the authorised working week, without assumed parity',async ({page})=>{
  const {table}=await week(page,'admin');
  await expect(table).toContainText('Private draft');
  await expect(table).not.toContainText('Next week');
  expect(await page.evaluate(()=>window.reads)).toEqual([]);
});

for (const role of ['user','admin']) test('An applied day keeps the dated week without assuming parity for '+role,async({page})=>{
  await week(page,role,role==='user',true);
  const tables=page.locator('.roster-weekly table');
  await expect(tables).toHaveCount(2);
  const compared=tables.first().locator('tbody tr');
  await expect(compared).toHaveCount(2);
  await expect(compared.first()).toContainText('Tuesday class');
  await expect(compared.last()).toContainText('Original lesson');
  const dated=tables.last();
  await expect(dated).toHaveAccessibleName('Teacher: Casey · Calendar week');
  await expect(dated.locator('tbody tr')).toHaveCount(5);
  await expect(dated).toContainText(role==='admin'?'Private draft':'Published lesson');
  await expect(dated).not.toContainText(/Wrong date|Next week|Original lesson/);
  await expect(dated.getByText('Unavailable',{exact:true})).toHaveCount(3);
  if (role==='user') await expect(dated).not.toContainText('Private draft');
  await expect(page.locator('main')).not.toContainText(/Odd week|Even week|Weekly Excel/);
  await expect(dated.locator('thead tr').last().locator('th').last()).toHaveText('P16');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

test('Teacher sees the applied day above the original and both weeks automatically',async ({page})=>{
  await week(page,'pattern');
  const tables=page.locator('.roster-weekly table');
  await expect(tables).toHaveCount(3);
  const comparison=tables.first().locator('tbody tr');
  await expect(comparison).toHaveCount(2);
  await expect(comparison.first()).toContainText('Tuesday class');
  await expect(comparison.last()).toContainText('Original lesson');
  await expect(comparison.first().getByText('Changed',{exact:true})).toHaveCount(2);
  const panes=page.locator('.roster-weekly-scroll');
  await panes.first().evaluate(target=>target.scrollLeft=360);
  await expect.poll(()=>panes.evaluateAll(nodes=>nodes.map(n=>n.scrollLeft))).toEqual([360,360,360]);
  await expect(tables.nth(1)).toContainText('Odd lesson');
  await expect(tables.nth(2)).toContainText('Original lesson');
  await expect(tables.nth(2)).not.toContainText('Tuesday class');
  for (const i of [1,2]) await expect(tables.nth(i).locator('tbody tr')).toHaveCount(5);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

for (const [type,selected,counterpart] of [['Class','4A','G1'],['TG','4A · G1','4A']]) {
  test(type+' shows both weekly patterns, correct counterpart, and separate suspension',async ({page})=>{
    await week(page,'pattern');
    await page.getByRole('button',{name:type+' timetables'}).click();
    const search=page.getByLabel(type,{exact:true});
    await search.fill(selected.slice(-1));
    await search.press('Enter');
    await expect(search).toHaveValue(selected,{timeout:5000});
    const sheets=page.locator('.roster-weekly table');
    await expect(sheets).toHaveCount(3);
    const compared=sheets.first().locator('tbody tr');
    await expect(compared.first()).toContainText('Tuesday class');
    await expect(compared.last()).toContainText('Original lesson');
    await expect(sheets.nth(1)).toContainText('Odd lesson');
    await expect(sheets.nth(1)).toContainText('Casey');
    await expect(sheets.nth(1)).toContainText(counterpart);
    await expect(sheets.nth(2)).not.toContainText('Tuesday class');
    await page.getByLabel('Venue',{exact:true}).uncheck();
    await expect(sheets.nth(2)).toContainText('Original lesson');
    await expect(sheets.nth(2)).not.toContainText('Hall');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
  });
}

test('Weekly PDF and Excel preserve separate parities, hidden fields, and the last period', async ({page})=>{
  await week(page,'pattern');
  await page.evaluate(()=>{window.print=()=>{window.printed=document.querySelector('#rosterPrint').textContent;};});
  await page.getByLabel('Venue',{exact:true}).uncheck();
  await page.getByLabel('Last period to show').selectOption('11');
  await page.getByRole('button',{name:'Save baseline PDF / Print',exact:true}).click({timeout:5000});
  const printed=await page.evaluate(()=>window.printed);
  expect(printed).toContain('Odd lesson');
  expect(printed).toContain('Original lesson');
  expect(printed).not.toMatch(/Tuesday class|Hall|P12/);
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export baseline Excel',exact:true}).click();
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await download).path());
  expect(book.worksheets.map(s=>s.name)).toEqual(['Odd week','Even week']);
  const values=book.worksheets.map(s=>JSON.stringify(s.getSheetValues()));
  expect(values[0]).toContain('Odd lesson');
  expect(values[1]).toContain('Original lesson');
  expect(values.join('')).not.toMatch(/Tuesday class|Hall|P12|Private draft/);
  expect(values[1]).toContain('Unavailable');
});

test('A baseline only class stays selectable. An admin can export all weeks in one read.',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {timetable}=await import('./roster-timetable.js');
    const {panel}=await import('./suite-calendar-ui.js');
    const date='2027-01-05';
    const user={role:'admin',email:'demo@gsps.edu.sg'};
    const make=(cls,subject)=>({date,week:'single',staff:[{id:'A',name:'Alex',email:'PRIVATE'}],
      lessons:[{teachers:['A'],periods:'0,16',subject,className:cls,venue:'Gym'}]});
    const day={...make('1A','Science'),staplerDate:date};
    window.reads=[];
    const ctx={user,data:{},teacherPattern:async (when,name,type)=>{
      window.reads.push({when,name,type});
      if (type==='directory') return {names:{teacher:['Alex'],class:['2B'],tg:['2B · Red']}};
      const original=make('2B · Red','Original');
      original.lessons[0].periods='0,19';
      return {active:true,week:'single',days:[original]};
    }};
    timetable({ui:panel(document.querySelector('main'),user.email),day,ctx});
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Class timetables');
  await expect(page.locator('#nameOptions option[value="2B"]')).toHaveCount(1);
  await page.getByLabel('Class',{exact:true}).fill('2B');
  const compared=page.locator('.roster-weekly table').first().locator('tbody tr');
  await expect(compared.first()).toContainText('Suspended Tuesday');
  await expect(compared.first()).not.toContainText('Science');
  await expect(compared.last()).toContainText('Original');
  await expect(page.getByRole('button',{name:'Export Excel',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Last period to show')).toHaveValue('19');
  await expect(compared.last().locator('td').last()).toContainText('Original');
  await click('Export');
  await click('Show weekly exports');
  const exports=page.getByRole('button',{name:'Export baseline Excel',exact:true});
  await expect(exports).toHaveCount(3);
  const [file]=await Promise.all([page.waitForEvent('download'),exports.nth(1).click()]);
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  expect(book.worksheets.map(s=>s.name)).toEqual(['Single week']);
  const values=JSON.stringify(book.worksheets[0].getSheetValues());
  expect(values).toContain('Original');
  expect(values).toContain('Red');
  expect(values).toContain('P19');
  expect(values).not.toMatch(/Science|PRIVATE/);
  expect(await page.evaluate(()=>window.reads.map(r=>r.type))).toEqual(['directory','class','all']);
});

test('Class, TG and administrator exports distinguish available empty days from missing days',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {timetable}=await import('./roster-timetable.js');
    const {panel}=await import('./suite-calendar-ui.js');
    const user={role:'admin',email:'admin@gsps.edu.sg'};
    const days=[4,5,11,12].map(n=>({
      date:'2027-01-'+String(n).padStart(2,'0'),week:n<10?'odd':'even',
      staff:[{id:'a',name:'Alex'},{id:'b',name:'Bailey'}],
      lessons:[{teachers:['a'],subject:'Math',periods:'1',className:[4,11].includes(n)?'4A · Red':'5B · Green'}],
    }));
    const ctx={user,data:{},teacherPattern:async (date,name,type)=>{
      if (type==='directory') return {names:{teacher:['Alex','Bailey'],class:['4A','5B'],tg:['4A · Red','5B · Green']}};
      if (type==='all') return {week:'odd',days};
      return {week:'odd',days:days.map(day=>day.lessons[0].className==='4A · Red'?
        {...day,staff:[day.staff[0]]}:{...day,staff:[],lessons:[]})};
    }};
    window.print=()=>{
      window.printed=[...document.querySelectorAll('#rosterPrint table')].map(sheet=>({
        title:sheet.getAttribute('aria-label'),
        rows:[...sheet.tBodies[0].rows].map(row=>[...row.cells].map(cell=>cell.textContent)),
      }));
    };
    timetable({ui:panel(document.querySelector('main'),user.email),day:days[0],ctx});
  });
  const {default:ExcelJS}=await import('exceljs');
  const action=name=>page.getByRole('button',{name,exact:true});
  async function checkExports(name,index=0) {
    await action('Save baseline PDF / Print').nth(index).click();
    const pages=await page.evaluate(()=>window.printed);
    const [file]=await Promise.all([
      page.waitForEvent('download'),action('Export baseline Excel').nth(index).click(),
    ]);
    const book=new ExcelJS.Workbook();
    await book.xlsx.readFile(await file.path());
    for (const [week,tuesday] of [['Odd week','2027-01-05'],['Even week','2027-01-12']]) {
      const page=pages.find(p=>p.title.includes(name+' · '+week));
      expect(page.rows[1][0]).toContain(tuesday);
      expect(page.rows[1].slice(1)).toEqual(Array(17).fill(''));
      expect(page.rows[2]).toEqual(['Wednesday','Unavailable']);
      const sheet=book.getWorksheet(week);
      const lines=sheet.getSheetValues().filter(row=>row?.[1]===name);
      expect(lines).toHaveLength(5);
      expect(lines[1].slice(2,4)).toEqual(['Tuesday',tuesday]);
      expect(lines[1].slice(4)).toEqual(Array(17).fill(''));
      expect(lines[2][4]).toBe('Unavailable');
      if (name==='Bailey') {
        expect(page.rows[0].slice(1)).toEqual(Array(17).fill(''));
        expect(lines[0].slice(4)).toEqual(Array(17).fill(''));
      } else {
        expect(page.rows[0][2]).toContain('Math');
        expect(lines[0][5]).toContain('Math');
      }
    }
  }
  for (const [type,name] of [['Class','4A'],['TG','4A · Red']]) {
    await action(type+' timetables').click();
    await page.getByLabel(type,{exact:true}).fill(name);
    await expect(page.locator('.roster-weekly tbody tr:nth-child(2) td')).toHaveCount(34);
    await checkExports(name);
  }
  await action('Export').click();
  await action('Show weekly exports').click();
  await checkExports('Bailey');
  await checkExports('4A · Red',2);
});

test('Suspended changes survive hidden fields and ignore lesson order, class order and dated teacher aliases',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {timetable}=await import('./roster-timetable.js');
    const {panel}=await import('./suite-calendar-ui.js');
    const user={role:'admin',email:'demo@gsps.edu.sg'};
    const date='2027-01-05';
    function make(applied) {
      const a=applied?'x':'a',b=applied?'y':'b';
      const lesson=(periods,subject,fields={})=>({periods,subject,className:'4A · CL1',teachers:[a],venue:'Hall',...fields});
      const same=[
        lesson('2','Reading',{className:applied?'4A, 4B · CL1':'4B,4A · CL1',teachers:applied?[b,a]:[a,b]}),
        lesson('2','Writing',{teachers:[b]}),
      ];
      return {date,week:'single',staff:[{id:a,name:'Alex'},{id:b,name:'Bert'}],lessons:[
        lesson('1','Music',{venue:applied?'Field':'Hall'}),
        ...(applied?same.reverse():same),
        lesson('3','Science',{teachers:applied?[b]:[a]}),
        lesson('4','Math',{suspended:applied}),
        lesson('5',applied?'Reading':'Writing'),
        lesson(applied?'6':'7','Art'),
      ]};
    }
    const ctx={user,data:{},teacherPattern:async()=>({active:true,week:'single',days:[make(false)]})};
    timetable({ui:panel(document.querySelector('main'),user.email),day:{...make(true),staplerDate:date},ctx});
  });
  const changed=()=>page.locator('.roster-weekly table').first().locator('.weekly-change')
    .evaluateAll(nodes=>nodes.map(node=>node.parentElement.cellIndex-1));
  for (const [type,name] of [['Class','4A'],['TG','P4 · CL1']]) {
    await page.getByRole('button',{name:type+' timetables'}).click();
    await page.getByLabel(type,{exact:true}).fill(name);
    await expect.poll(changed).toEqual([1,3,4,5,6,7]);
    for (const label of ['Venue','Teachers','Subject']) {
      await page.getByLabel(label,{exact:true}).uncheck();
      await expect.poll(changed).toEqual([1,3,4,5,6,7]);
    }
    await expect(page.locator('.roster-weekly tbody').first()).not.toContainText(/Field|Hall|Alex|Bert|Reading|Writing/);
  }
});

test('A blank staff publication can show authorised weekly TGs while omitted dates remain unavailable',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {mount}=await import('./suite-roster.js');
    const user={role:'user',email:'reader@gsps.edu.sg'};
    const day={date:'2027-01-05',staff:[],lessons:[]};
    const make=(date,week,cls)=>({date,week,staff:[{id:'t',name:'Alex'}],lessons:[
      {subject:'Chinese',teachers:['t'],periods:'4',className:cls+' · CL1'},
    ]});
    window.reads=[];
    const ctx={user,data:{},teacherPattern:async(date,name,type)=>{
      window.reads.push([date,name,type]);
      if (type==='directory') return {names:{teacher:['Alex'],class:['4A','4B'],tg:['P4 · CL1']}};
      return {week:'odd',days:[{...day,week:'odd'},make('2027-01-04','odd','4A'),make('2027-01-11','even','4B')]};
    }};
    window.print=()=>{window.printed=document.querySelector('#rosterPrint').textContent;};
    history.replaceState(null,'','?date='+day.date+'#timetable');
    ctx.readTimetable=async date=>({day:date===day.date?day:null});
    ctx.status=()=>{};
    mount(document.querySelector('main'),ctx);
  });
  await page.getByRole('button',{name:'TG timetables'}).click();
  await expect(page.locator('#nameOptions option')).toHaveCount(1);
  await page.getByLabel('TG',{exact:true}).fill('P4 · CL1');
  const sheets=page.locator('.roster-weekly table');
  await expect(sheets).toHaveCount(2);
  await expect(sheets.first()).toContainText('4A');
  await expect(sheets.last()).toContainText('4B');
  await expect(sheets.first().locator('tbody tr').nth(1)).not.toContainText('Unavailable');
  await expect(sheets.last().locator('tbody tr').nth(1)).toContainText('Unavailable');
  await expect(page.getByRole('button',{name:'Export Excel',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Save baseline PDF / Print'}).click();
  expect(await page.evaluate(()=>window.printed)).toMatch(/P4 · CL1.*4A.*Unavailable.*P4 · CL1.*4B/s);
  const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export baseline Excel'}).click()]);
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  for (const [week,cls] of [['Odd week','4A'],['Even week','4B']]) {
    const sheet=book.getWorksheet(week);
    expect(sheet.getCell('A3').text).toBe('P4 · CL1');
    expect(sheet.getCell('H3').text).toContain(cls);
    expect(sheet.getCell('D5').text).toBe('Unavailable');
  }
  await page.getByRole('button',{name:'Export',exact:true}).click();
  await expect(page.getByRole('button',{name:'Show weekly exports'})).toHaveCount(0);
  await page.locator('input[type=date]').first().fill('2027-01-06');
  await expect(page.getByText('Timetable not yet available for this date.')).toBeVisible();
  await expect(page.locator('#nameSearch')).toHaveCount(0);
  expect(await page.evaluate(()=>window.reads)).toEqual([
    ['2027-01-05',undefined,'directory'],['2027-01-05','P4 · CL1','tg'],
  ]);
});

test('Working edits, visible fields and dated print stay separate from the original import',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {timetable}=await import('./roster-timetable.js');
    const {panel}=await import('./suite-calendar-ui.js');
    const date='2027-01-04',user={role:'admin',email:'example@gsps.edu.sg'};
    const make=changed=>({date,week:'single',staff:[{id:'a',name:'Casey'}],
      lessons:[{teachers:['a'],subject:changed?'Actual':'Math',periods:changed?'4':'0-1',
        className:changed?'6C · Orange':'4A · Blue',venue:changed?'Lab':'Hall'}]});
    const ctx={user,data:{},teacherPattern:async (date,name,type)=>{
      const source=make(false);
      if (type==='directory') return {names:{teacher:['Casey'],class:['4A'],tg:['4A · Blue']}};
      if (['6C','6C · Orange'].includes(name)) source.staff=source.lessons=[];
      return {week:'single',maxPeriod:19,patternSource:'Original import',comparisonSource:'Original import',days:[source]};
    }};
    window.print=()=>window.printed=document.querySelector('#rosterPrint').textContent;
    window.openAgain=()=>{
      const main=document.querySelector('main');
      main.replaceChildren();
      timetable({ui:panel(main,user.email),day:make(true),ctx:{...ctx}});
    };
    window.openAgain();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const first=page.locator('.roster-weekly').first();
  await page.getByLabel('Teacher',{exact:true}).fill('Casey');
  await expect(first).toContainText('Working timetable');
  await expect(first.locator('tbody tr').first()).toContainText('Actual');
  await expect(first.locator('tbody tr').last()).toContainText('Original import Monday');
  await expect(first.locator('tbody tr').last()).toContainText('Math');
  await expect(first.locator('.weekly-change')).toHaveCount(3);
  await expect(first.locator('thead tr').last().locator('th').last()).toHaveText('P19');
  await page.getByLabel('Group',{exact:true}).uncheck();
  await expect(first.locator('tbody')).not.toContainText(/Orange|Blue/);
  await expect(first.locator('tbody')).toContainText('6C');
  await click('Save PDF / Print');
  const dated=await page.evaluate(()=>window.printed);
  expect(dated).toMatch(/Working Teacher.*Actual.*Lab/s);
  expect(dated).toContain('P19');
  expect(dated).not.toMatch(/Math|Orange/);
  await click('Save baseline PDF / Print');
  const original=await page.evaluate(()=>window.printed);
  expect(original).toMatch(/Original import.*P19.*Math/s);
  expect(original).not.toMatch(/Actual|Blue/);
  await page.getByLabel('Last period to show').selectOption('10');
  await page.evaluate(()=>window.openAgain());
  await expect(page.getByLabel('Group',{exact:true})).not.toBeChecked();
  await expect(page.getByLabel('Last period to show')).toHaveValue('10');
  await expect(page.getByLabel('Teacher',{exact:true})).toHaveValue('');
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toMatch(/Casey|Actual|Orange/);
  for (const [type,name] of [['Class','6C'],['TG','6C · Orange'],['Class','4A']]) {
    await click(type+' timetables');
    await page.getByLabel(type,{exact:true}).fill(name);
    await expect(first.locator('.weekly-change')).toHaveCount(name==='4A'?2:1);
    await expect(first.locator('tbody')).not.toContainText('Unavailable');
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});

test('Published day starts, changed recess and co-teaching use the same field controls in print and Excel',async({page})=>{
  await localTimetable(page);
  await page.evaluate(async()=>{
    const {timetable}=await import('./roster-timetable.js');
    const {panel}=await import('./suite-calendar-ui.js');
    const date='2027-01-04',user={role:'user',email:'example@gsps.edu.sg'};
    const make=applied=>({date,week:'single',staff:[{id:'a',name:'Casey'},{id:'b',name:'Pat'}],
      ...(applied ? {staplerDate:date} : {dayStart:true}),
      classBreaks:[{className:'4A',periods:[applied?6:5]}],
      lessons:['a','b'].map(id=>({teachers:[id],subject:'Art',periods:'1',className:'4A;4B · Blue',venue:'Lab'}))});
    const ctx={user,data:{},teacherPattern:async(date,name,type)=>type==='directory'
      ? {names:{teacher:['Casey','Pat'],class:['4A','4B'],tg:['4A/4B · Blue']}}
      : {week:'single',active:true,patternSource:'Published week',comparisonSource:'Day start',days:[make(false)]}};
    window.print=()=>window.printed=document.querySelector('#rosterPrint').textContent;
    timetable({ui:panel(document.querySelector('main'),user.email),day:make(true),ctx,readOnly:true});
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Class timetables');
  await page.getByLabel('Class',{exact:true}).fill('4A');
  const compared=page.locator('.roster-weekly').first();
  await expect(compared.locator('.weekly-change')).toHaveCount(2);
  const current=compared.locator('tbody tr').first();
  await expect(current.getByText('Art',{exact:true})).toHaveCount(1);
  await expect(current).toContainText('Casey, Pat');
  await expect(current).toContainText('Classes: 4A;4B');
  await expect(current.locator('td').nth(6)).toContainText('Recess');
  await expect(compared.locator('tbody tr').last()).toContainText('Day start Monday');
  for (const field of ['Teachers in TG lessons','Shared classes'])
    await page.getByLabel(field,{exact:true}).uncheck();
  await expect(current).not.toContainText(/Casey|Pat|4B/);
  await click('Save PDF / Print');
  expect(await page.evaluate(()=>window.printed)).toMatch(/Published Class.*Art.*Recess/s);
  await click('Save published PDF / Print');
  const printed=await page.evaluate(()=>window.printed);
  expect(printed).toMatch(/Published week.*Day start Monday.*Art.*Recess/s);
  expect(printed).not.toMatch(/Casey|Pat|4B/);
  const [file]=await Promise.all([page.waitForEvent('download'),click('Export published Excel')]);
  const {default:ExcelJS}=await import('exceljs');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  const sheet=book.getWorksheet('Single week');
  expect(sheet.getCell('A1').text).toContain('Published week');
  expect(sheet.getCell('B3').text).toBe('Day start Monday');
  expect(sheet.getCell('E3').text).toBe('Art\nBlue\nLab');
  expect(sheet.getCell('I3').text).toBe('Recess');
  expect(sheet.getCell('J3').text).toBe('');
});
