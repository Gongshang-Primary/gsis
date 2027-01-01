import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { fileURLToPath } from 'node:url';

const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function openCatalogue(page,occupied=false,settings={}) {
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if(origin!=='https://roster.test') return route.abort();
    if(pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><main></main><output></output>'});
    if(!/^\/[\w.-]+\.(js|css|svg)$/.test(pathname)) return route.abort();
    const path=pathname==='/exceljs.min.js'?'../node_modules/exceljs/dist/exceljs.min.js':'../public'+pathname;
    return route.fulfill({path:fileURLToPath(new URL(path,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ({occupied,settings})=>{
    const {catalogue}=await import('/roster-baselines.js');
    const date='2027-01-04',today='2027-01-18';
    const staff=[{id:'a',name:'Teacher A',email:'PRIVATE'},{id:'b',name:'Teacher B'}];
    const days=[{date,week:'odd',lessons:[{teachers:['a'],periods:'0-1',subject:'=Math',className:'1A',venue:'Hall'}],...settings}];
    const item={name:'Term 1',id:'item',start:date,originalStart:date,finish:'2027-03-12',week:'odd',
      teachers:2,pruned:false,revision:0,sources:[{date,week:'odd',count:1}]};
    window.saves=[];
    const ctx={revision:1,quotaInputs:{revision:'edition:8',staff},data:{days:occupied?{[today]:{}}:{}},
      status:text=>document.querySelector('output').textContent=text,
      save:async value=>window.saves.push(value),
      savedBaselines:async({action='list',id,revision,showPruned,...values}={})=>{
        if (action==='list') return {items:!item.pruned || showPruned?[{...item}]:[]};
        if (id!==item.id || revision!==item.revision) throw Error('Stale timetable.');
        if (action==='export') return {item,days,staff};
        if (action==='save') Object.assign(item,values);
        else if (['prune','restore'].includes(action)) item.pruned=action==='prune';
        else throw Error('Unexpected operation.');
        item.revision++;
        return {item:{...item}};
      }};
    catalogue(document.querySelector('main'),ctx,today,()=>{});
  },{occupied,settings});
}

test('Saved timetable edits, Excel, prune and restore preserve original imported lessons',async({page})=>{
  await openCatalogue(page);
  await expect(page.getByRole('columnheader')).toHaveText(['Name','From','To','Teachers','Actions']);
  await expect(page.getByRole('cell',{name:'2',exact:true})).toHaveCount(1);
  await page.getByLabel('Name · Term 1').fill('Trial');
  await page.getByLabel('From · Term 1').fill('2027-01-11');
  await button(page,'Save dates/name').click();
  await expect(page.getByLabel('From · Trial')).toHaveValue('2027-01-11');
  const [file]=await Promise.all([page.waitForEvent('download'),button(page,'Excel').click()]);
  expect(file.suggestedFilename()).toBe('GSiS Baseline 2027-01-11 to 2027-03-12.xlsx');
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await file.path());
  expect(book.worksheets.map(s=>s.name)).toEqual(['Saved timetable','Lessons','Teachers']);
  expect(book.worksheets[0].getRow(3).values.slice(1)).toEqual(['Trial','2027-01-11','2027-03-12',2,'Saved']);
  expect(book.worksheets[1].getRow(3).values.slice(1)).toEqual(['2027-01-04','odd','P0 to P1','=Math','1A','Hall','Teacher A']);
  expect(JSON.stringify(book.worksheets.map(s=>s.getSheetValues()))).not.toContain('PRIVATE');
  await button(page,'Prune').click();
  await expect(page.getByText(/No saved timetables/)).toBeVisible();
  await page.getByLabel('Show pruned timetables').check();
  await expect(page.getByLabel('Name · Trial')).toBeDisabled();
  await expect(button(page,'Activate today')).toHaveCount(0);
  await button(page,'Restore').click();
  await expect(page.getByLabel('Name · Trial')).toBeEnabled();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('Activate today limits the reviewed import to today and preserves the original week',async({page})=>{
  await openCatalogue(page);
  await page.getByLabel('From · Term 1').fill('2027-01-11');
  await button(page,'Save dates/name').click();
  await expect(page.getByLabel('From · Term 1')).toHaveValue('2027-01-11');
  await button(page,'Activate today').click();
  await expect(page.getByLabel('Start date')).toBeDisabled();
  await expect(page.getByLabel('Through date')).toBeDisabled();
  await expect(page.getByLabel('First week')).toHaveValue('odd');
  await page.getByLabel(/I checked the dates/).check();
  await button(page,'Add timetable days').click();
  await expect.poll(()=>page.evaluate(()=>window.saves)).toEqual([{deployRevision:'edition:8',reuseBaseline:{
    requestId:expect.any(String),id:'item',sourceRevision:1,date:'2027-01-18',through:'2027-01-18',week:'odd',
    links:[{date:'2027-01-18',source:'2027-01-04'}]}}]);
});

test('Activate today leaves a previously saved date intact',async({page})=>{
  await openCatalogue(page,true);
  await button(page,'Activate today').click();
  await expect(page.getByLabel(/I checked the dates/)).toBeDisabled();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('View timetable uses original dates and filters lessons by the selected teacher',async({page})=>{
  await openCatalogue(page);
  await button(page,'View timetable').click();
  const dialog=page.locator('dialog[open]');
  await expect(dialog.getByLabel('Week beginning')).toHaveValue('2027-01-04');
  await expect(dialog).toContainText('=Math');
  await dialog.getByRole('combobox',{name:'Teacher',exact:true}).selectOption('Teacher B');
  await expect(dialog).not.toContainText('=Math');
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('Changing list filters keeps local edits, and pruning cannot discard them',async({page})=>{
  await openCatalogue(page);
  const name=page.getByLabel('Name · Term 1');
  await name.fill('Reviewed locally');
  await page.getByLabel('Show pruned timetables').check();
  await expect(name).toHaveValue('Reviewed locally');
  await expect(button(page,'Prune')).toBeDisabled();
  await expect(button(page,'Activate today')).toBeDisabled();
  await button(page,'Discard changes').click();
  await expect(name).toHaveValue('Term 1');
  await expect(button(page,'Prune')).toBeEnabled();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('Original baseline preview shows class and group with authorised teachers only',async({page})=>{
  await openCatalogue(page,false,{lessons:[
    {teachers:['a'],periods:'0-1',subject:'Music',className:'1A · G1',venue:'Hall'},
    {teachers:['b'],periods:'2',subject:'Math',className:'2B',venue:''},
  ]});
  await button(page,'View timetable').click();
  const dialog=page.locator('dialog[open]');
  for (const [type,name,value] of [['class','Class','1A'],['tg','TG','1A · G1']]) {
    await dialog.getByLabel('View by').selectOption(type);
    const picker=dialog.getByRole('combobox',{name,exact:true});
    await expect(picker).toHaveValue(value);
    if (type==='tg') await expect(picker.locator('option')).toHaveCount(1);
    await expect(dialog.getByRole('table')).toContainText('Teacher A');
    await expect(dialog.getByRole('table')).not.toContainText(/Teacher B|PRIVATE/);
    await expect(dialog.getByRole('table').locator('tbody tr')).toHaveCount(5);
    await expect(dialog.getByRole('table').locator('tbody tr').last()).toContainText('Unavailable');
  }
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('Review shows only the selected source settings and clears them on skip',async({page})=>{
  await openCatalogue(page,false,{formClasses:[{name:'4A',level:4,venue:'Apple'}],baselineRecess:{4:[6,7],5:[]}});
  await button(page,'Activate today').click();
  const dialog=page.locator('dialog[open]');
  await button(page,'Review form classes and recess').click();
  await expect(dialog).toContainText('4A (Apple)');
  await expect(dialog).toContainText('Primary 4 · P6 to P7');
  await expect(dialog).toContainText('Primary 5 · None');
  await expect(dialog).toContainText('Primary 6 · Not recorded');
  await dialog.getByLabel(/Mon 2027-01-18/).selectOption('');
  await expect(dialog).not.toContainText('Apple');
  await expect(button(page,'Review form classes and recess')).toBeDisabled();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('Weekly preview retains empty form classes without inventing missing timings',async({page})=>{
  await openCatalogue(page,false,{formClasses:[{name:'2B',level:2}]});
  await button(page,'View timetable').click();
  const dialog=page.locator('dialog[open]');
  await dialog.getByText('Recess and form classes for this week').click();
  await expect(dialog).toContainText('Primary 2 · Not recorded');
  await dialog.getByLabel('View by').selectOption('class');
  await dialog.getByRole('combobox',{name:'Class',exact:true}).selectOption('2B');
  await expect(dialog).not.toContainText('=Math');
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
});

test('A pending catalogue edit survives navigation, blocks other activations and stays local to one user',async({page})=>{
  await openCatalogue(page);
  await page.evaluate(async()=>{
    const {catalogue}=await import('/roster-baselines.js');
    const items=['Earlier','Later'].map((name,i)=>({id:'term'+i,revision:0,name,start:'2027-01-04',
      finish:'2027-03-12',teachers:2,pruned:false,sources:[]}));
    const ctx={user:{email:'first@gsps.edu.sg'},savedBaselines:async()=>({items})};
    window.remount=(date='2027-01-04',email='first@gsps.edu.sg')=>{
      const host=document.querySelector('main');
      host.replaceChildren();
      ctx.user={email};
      catalogue(host,ctx,date,()=>{});
    };
    window.remount();
  });
  const field=page.getByLabel('Name · Earlier');
  await field.fill('Local change');
  const activate=button(page,'Activate today');
  await expect(activate).toHaveCount(2);
  await expect(activate.last()).toBeDisabled();
  await page.evaluate(()=>window.remount());
  await expect(field).toHaveValue('Local change');
  await button(page,'Discard changes').click();
  await expect(activate.last()).toBeEnabled();
  await field.fill('Pending');
  await page.evaluate(()=>window.remount('2027-01-02','second@gsps.edu.sg'));
  await expect(field).toHaveValue('Earlier');
  await expect(activate.first()).toBeDisabled();
  await expect(activate.last()).toBeDisabled();
  await expect(page.getByText(/Weekends have no timetable/).first()).toBeVisible();
});

test('A lost catalogue response checks the saved revision and does not repeat the change',async({page})=>{
  await openCatalogue(page);
  await page.evaluate(async()=>{
    const {catalogue}=await import('/roster-baselines.js');
    const item={id:'term',revision:0,name:'First',start:'2027-01-04',finish:'2027-03-12',
      teachers:2,pruned:false,sources:[]};
    const host=document.querySelector('main');
    host.replaceChildren();
    let interrupted=true;
    catalogue(host,{savedBaselines:async({action,name})=>{
      if (action && action!=='list') {
        window.saves.push(action);
        item.name=name;
        item.revision++;
        throw Error('Lost response');
      }
      if (item.revision && interrupted) {
        interrupted=false;
        throw Error('Read interrupted');
      }
      return {items:[{...item}]};
    }},'2027-01-04',()=>{});
  });
  await page.getByLabel('Name · First').fill('Reviewed');
  await button(page,'Save dates/name').click();
  await expect(page.locator('main [role=status]')).toContainText('Could not verify the change');
  await button(page,'Save dates/name').click();
  await expect(page.locator('main [role=status]')).toContainText('Verified in Saved timetables');
  await expect(page.getByLabel('Name · Reviewed')).toHaveValue('Reviewed');
  expect(await page.evaluate(()=>window.saves)).toEqual(['save']);
});

test('Reuse starts on the saved override and keeps the next week anchored unless manually changed',async({page})=>{
  await openCatalogue(page);
  await page.evaluate(async()=>{
    const {reuseDialog}=await import('/roster-baselines.js');
    const item={name:'Term',start:'2027-01-04',originalStart:'2027-01-04',finish:'2027-01-25',
      id:'item',revision:0,week:'odd',weekParity:{'2027-01-11':'odd'},sources:[
        {date:'2027-01-04',week:'odd',count:1},{date:'2027-01-25',week:'even',count:1}]};
    const ctx={data:{},quotaInputs:{revision:1,staff:[{}]},savedBaselines:async()=>({items:[item]})};
    await reuseDialog(ctx,'2027-01-11',()=>{},document.querySelector('main'));
  });
  await expect(page.getByLabel('First week')).toHaveValue('odd');
  await page.getByLabel('Through date').fill('2027-01-18');
  await page.getByLabel('Through date').blur();
  const following=page.getByLabel('Week beginning 2027-01-18');
  await expect(following).toHaveValue('odd');
  await expect(page.getByLabel(/Mon 2027-01-18/)).toHaveValue('2027-01-04');
  await following.selectOption('even');
  await expect(page.getByLabel(/Mon 2027-01-18/)).toHaveValue('2027-01-25');
});

test('An interrupted reuse checks the original receipt and never adds the days twice',async({page})=>{
  await openCatalogue(page);
  await page.evaluate(async()=>{
    const {reuseDialog}=await import('/roster-baselines.js');
    const date='2027-01-04',source='2026-12-28',item={name:'Original',id:'source',revision:1,
      week:'single',start:source,finish:source,sources:[{date:source,week:'single',count:1}]};
    window.checks=[];
    const ctx={
      data:{days:{}},revision:1,quotaInputs:{revision:2,staff:[{}]},status:()=>{},
      async save(data) { window.saves.push(data); throw Error('Response lost'); },
      async savedBaselines(options) {
        window.checks.push(options);
        if (window.checks.length===1) throw Error('Read lost');
        return {verified:options.requestId===window.saves[0].reuseBaseline.requestId};
      },
      async refreshRoster() { this.data.days[date]={date};return true; },
    };
    await reuseDialog(ctx,date,()=>{},document.querySelector('main'),item);
  });
  await page.getByLabel(/I checked the dates/).check();
  await button(page,'Add timetable days').click();
  await expect(page.getByRole('alert')).toContainText('Save unverified');
  await expect(page.getByLabel(/I checked the dates/)).toBeDisabled();
  await button(page,'Check save').click();
  await expect(page.locator('dialog')).toHaveCount(0);
  const {checks,saves}=await page.evaluate(()=>({checks:window.checks,saves:window.saves}));
  expect(saves).toHaveLength(1);
  expect(checks).toHaveLength(2);
  expect(checks[0]).toEqual(checks[1]);
  expect(checks[0]).toEqual({action:'receipt',requestId:saves[0].reuseBaseline.requestId,
    sourceId:'source',sources:['2026-12-28'],dates:['2027-01-04']});
});
