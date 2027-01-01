import {test,expect} from '@playwright/test';
import ExcelJS from 'exceljs';
import {fileURLToPath} from 'node:url';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function open(page,{count=3}={}) {
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test' || route.request().method()!=='GET') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+
      ['base','table','suite','roster-classic','roster-operations','suite-roster','roster-timetable'].map(file=>
        '<link rel="stylesheet" href="/'+file+'.css">').join('')+'<main></main>'});
    if (!/^\/[\w.-]+\.(js|css|svg)$/.test(pathname)) return route.abort();
    const path=pathname==='/exceljs.min.js'?'../node_modules/exceljs/dist/exceljs.min.js':'../public'+pathname;
    return route.fulfill({path:fileURLToPath(new URL(path,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async count=>{
    const {catalogue}=await import('/roster-baselines.js');
    const slots=['odd','even'].flatMap(week=>[1,2,3,4,5].map(weekday=>({week,weekday,runs:[]})));
    slots[0].runs=[[0,0,1,'=Math','4A;4B','Hall','4A'],[1,0,1,'=Math','4A;4B','Hall','4A']];
    slots[3].runs=[[0,3,5,'Art','4A','Studio','']];
    slots[5].runs=[[0,8,9,'Science','4A','Lab','Blue']];
    slots[9].runs=[[0,38,39,'Language','4B','Stage','CL1']];
    const sourcePattern={version:1,layoutMode:'odd-even',teacherCount:count,maxPeriod:39,slots,
      timing:{startMinutes:420,periodMinutes:20,endOfDayMinutes:810}};
    const names=Array.from({length:count},(_,i)=>'Teacher '+(i+1));
    const item={name:'Term 1',id:'item',start:'2027-01-04',originalStart:'2027-01-04',finish:'2027-01-04',week:'odd',
      teachers:count,pruned:false,sourceSlots:10,revision:0,sources:[{date:'2027-01-04',week:'odd',count:2}]};
    window.requests=[];
    window.print=()=>{window.printed=document.querySelector('#rosterPrint').outerHTML;};
    const ctx={revision:1,user:{role:'admin',email:'teacher@example.com'},
      savedBaselines:async({action='list',id,revision,showPruned,...values}={})=>{
        if (action==='list') return {items:!item.pruned || showPruned?[{...item}]:[]};
        if (id!==item.id || revision!==item.revision) throw Error('Stale timetable.');
        window.requests.push(action);
        if (action==='source') return {item,names,sourcePattern,baselineRecess:{4:[6]},
          formClasses:[{name:'4A',level:4},{name:'4B',level:4},{name:'4C',level:4}]};
        if (action==='save') Object.assign(item,values);
        else if (['prune','restore'].includes(action)) item.pruned=action==='prune';
        else throw Error('Unexpected operation.');
        item.revision++;
        return {item:{...item}};
      }};
    catalogue(document.querySelector('main'),ctx,'2027-01-18',()=>{});
  },count);
  await expect(button(page,'View complete source')).toBeVisible();
  expect(await page.evaluate(()=>window.requests)).toEqual([]);
  await button(page,'View complete source').click();
  const dialog=page.getByRole('dialog',{name:'Complete source · Term 1'});
  await expect(dialog.locator('.roster-weekly')).toHaveCount(2);
  return {dialog,errors,grids:dialog.locator('.roster-weekly'),view:dialog.getByLabel('Source view'),
    names:dialog.getByLabel('Source name'),last:dialog.getByLabel('Last source period')};
}

async function workbook(page,action) {
  const [file]=await Promise.all([page.waitForEvent('download'),button(page,action).click()]);
  expect(file.suggestedFilename()).toMatch(/^GSiS Complete source (Teacher|Class|TG)\.xlsx$/);
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  return book.worksheets;
}

test('Complete source displays undated original labels, class groups and verified recess at phone width',async({page})=>{
  await page.setViewportSize({width:360,height:760});
  const {dialog,errors,grids,view,names,last}=await open(page);
  await expect(grids.first()).toContainText('=Math');
  await expect(grids.last()).toContainText('Language');
  await expect(dialog).not.toContainText(/Unavailable|2027-/);
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBeTruthy();
  await names.selectOption('Teacher 3');
  await expect(grids.locator('tbody tr')).toHaveCount(10);
  await expect(grids.locator('tbody td:not(:empty)')).toHaveCount(0);
  await view.selectOption('class');
  await expect(grids.first()).toContainText('Teacher 1, Teacher 2');
  await expect(grids.first()).toContainText('Classes: 4A;4B');
  await expect(grids.first()).toContainText('Recess');
  await dialog.getByLabel('Teachers in TG lessons').uncheck();
  await expect(grids.first()).not.toContainText('Teacher 2');
  await expect(grids.first()).toContainText('Teacher 1');
  await names.selectOption('4C');
  await expect(grids.first().getByText('Recess')).toHaveCount(5);
  await view.selectOption('tg');
  await names.selectOption('P4 · CL1');
  await expect(grids.last()).toContainText('Language');
  await expect(grids.last()).toContainText('4B');
  await expect(grids.last()).not.toContainText('Recess');
  await last.selectOption('16');
  await expect(grids.last()).not.toContainText('Language');
  await dialog.getByLabel('Filter names').fill('none');
  await expect(dialog.getByText(/No matching names/)).toBeVisible();
  await dialog.getByLabel('Filter names').fill('Blue');
  await expect(names).toHaveValue('4A · Blue');
  await expect(grids.last()).toContainText('Science');
  await button(dialog,'Close').click();
  expect(await page.evaluate(()=>window.requests)).toEqual(['source']);
  expect(errors).toEqual([]);
});

test('Source Excel freezes labels and exports each entity and parity on its own sheet',async({page})=>{
  const {dialog,errors,view,last}=await open(page);
  const teacher=await workbook(page,'Export source Excel');
  expect(teacher.map(sheet=>sheet.name)).toEqual(['1 Odd Teacher 1','2 Even Teacher 1']);
  const odd=teacher[0],even=teacher[1];
  expect(odd.getCell('A1').text).toContain('Complete source · Term 1');
  expect(odd.getCell('A1').text).toContain('20 minutes per period');
  expect(odd.views[0]).toMatchObject({state:'frozen',xSplit:1,ySplit:2});
  expect(odd.pageSetup.printArea).toBe('A1:AO7');
  expect(odd.getCell('B3').value).toBe('=Math\n4A;4B\nHall\n4A');
  expect(odd.getCell('B3').formula).toBeUndefined();
  expect(odd.getCell('AO2').text).toBe('P39 · 20:00 to 20:20');
  expect(odd.getCell('AO7').text).toBe('');
  expect(even.getCell('AO7').text).toContain('Language');
  await view.selectOption('class');
  await last.selectOption('6');
  await dialog.getByLabel('Teachers',{exact:true}).uncheck();
  await dialog.getByText('Export all classes · 3').click();
  const classes=await workbook(page,'Export all classes Excel');
  expect(classes).toHaveLength(6);
  expect(classes[0].columnCount).toBe(8);
  expect(classes[0].getCell('B3').text).toContain('=Math');
  expect(classes[4].getCell('H3').text).toBe('Recess');
  expect(JSON.stringify(classes.map(s=>s.getSheetValues()))).not.toMatch(/Teacher 1|Teacher 2|Language|Unavailable/);
  await view.selectOption('tg');
  await last.selectOption('39');
  await dialog.getByText('Export all TGs · 3').click();
  const groups=await workbook(page,'Export all TGs Excel');
  expect(groups).toHaveLength(6);
  expect(JSON.stringify(groups.map(s=>s.getSheetValues()))).toContain('Language');
  expect(await page.evaluate(()=>window.requests)).toEqual(['source']);
  expect(errors).toEqual([]);
});

for (const [last,count] of [[16,2],[39,6]]) test('Complete source print keeps P0 to P'+last+' on '+count+' A4 pages',async({page},info)=>{
  const {dialog,errors}=await open(page);
  await dialog.getByLabel('Last source period').selectOption(String(last));
  await button(dialog,'Save source PDF / Print').click();
  await page.evaluate(()=>{
    document.body.insertAdjacentHTML('beforeend',window.printed);
    document.body.classList.add('printing-roster');
  });
  await page.emulateMedia({media:'print'});
  const grids=page.locator('#rosterPrint .roster-weekly');
  await expect(grids).toHaveCount(count);
  await expect(grids.first().locator('thead')).toContainText('P0');
  await expect(grids.last().locator('thead')).toContainText('P'+last);
  if (last===39) await expect(grids.last().locator('tbody tr').last().locator('td').last()).toContainText('Language');
  else await expect(grids.last()).not.toContainText(/Language|P39/);
  const pdf=await page.pdf({path:info.outputPath('source.pdf'),preferCSSPageSize:true});
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(count);
  expect(errors).toEqual([]);
});

test('Bulk source batches preserve blank teachers and edits never duplicate the archive',async({page})=>{
  const {dialog,errors}=await open(page,{count:26});
  await dialog.getByText('Export all teachers · 26').click();
  await dialog.getByLabel('Export batch').selectOption('25');
  const sheets=await workbook(page,'Export source batch Excel');
  expect(sheets.map(s=>s.name)).toEqual(['1 Odd Teacher 26','2 Even Teacher 26']);
  expect(sheets[0].getCell('A3').text).toBe('Monday');
  expect(sheets[0].getCell('B3').text).toBe('');
  await button(dialog,'Close').click();
  await page.getByLabel('Name · Term 1').fill('Renamed');
  await button(page,'Save dates/name').click();
  await button(page,'Prune').click();
  await page.getByLabel('Show pruned timetables').check();
  await button(page,'Restore').click();
  await button(page,'View complete source').click();
  await expect(page.getByRole('dialog',{name:'Complete source · Renamed'})).toContainText('Language');
  expect(await page.evaluate(()=>window.requests)).toEqual(['source','save','prune','restore','source']);
  expect(errors).toEqual([]);
});
