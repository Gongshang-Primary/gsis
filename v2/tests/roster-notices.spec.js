import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

async function open(page, role = 'admin', longNames = false) {
  // Exercise the suite page with its normal styles and no network or login.
  const html = await readFile(new URL('../public/roster.html', import.meta.url), 'utf8');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://notices.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType:'text/html', body:html.replace(/<script[^>]+><\/script>/g, ''),
    });
    if (!/^\/[\w.-]+\.(js|css|svg)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname, import.meta.url))});
  });
  await page.goto('https://notices.test/?date=2099-01-05#Custom%20Notifications');
  await page.evaluate(async ({role,longNames}) => {
    const { mount } = await import('/suite-roster.js');
    const { emptyDay, display } = await import('/suite-roster-policy.js');
    const date = '2099-01-05', day = emptyDay(date);
    day.staff = ['a','b'].map(id=>({id,name:'Teacher '+id,group:'EO',quota:'4',available:'0-16'}));
    day.lessons = [{id:'m',teachers:['a'],subject:'Math',className:'4A, 5B · Blue',periods:'1'}];
    day.absences = [{id:'away',staff:'a',periods:'1'}];
    day.assignments = [{demandId:display(day)[0].id,staffId:'b',origin:'manual'}];
    const rows = [
      {id:'shared',period:1,className:'4A, 5B · Blue, 4C · Red',coverStaffId:'b',
        members:[{className:'4A, 5B · Blue'},{className:'4C · Red'}]},
      {id:'tg',period:2,className:'5B',groupOnly:true,coverStaffId:'x'},
      {id:'unassigned',period:3,className:'6C · '+ 'X'.repeat(100)},
    ];
    const exact = {id:'old',text:'Earlier instruction',enabled:true,periods:[],levels:[],classes:['4A, 5B · Blue']};
    if (longNames) rows.push({id:'long',coverStaffId:'x',period:3,className:'4'+'B'.repeat(105)+' · '+'A'.repeat(420)});
    window.saves = [];
    const ctx = {
      user:{role,email:'example@gsps.edu.sg'},
      data:role==='admin' ? {days:{[date]:day,'2099-01-06':{
        ...emptyDay('2099-01-06'), lessons:[{className:'6C · BLUE',periods:'2'}],
      }},published:{[date]:rows,'2099-01-07':[{period:3,className:'Blue',groupOnly:true}]},customInstructions:[exact]} : {},
      status(){},
      async save(data){ window.saves.push(structuredClone(data)); Object.assign(ctx.data,data); },
    };
    mount(document.querySelector('main'),ctx);
  },{role,longNames});
}

test('The phone preview distinguishes class and group even when both are called 5B',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  await open(page);
  await page.getByRole('button',{name:'Add directions'}).click();
  const dialog = page.getByRole('dialog',{name:'Relief directions'});
  const preview = dialog.getByRole('status');
  const choose = (field,value)=>dialog.getByRole('combobox',{name:'Add from this date · '+field}).selectOption(value);
  const classes = dialog.getByRole('textbox',{name:'Classes'});
  const groups = dialog.getByRole('textbox',{name:'Teaching groups'});
  const level = name=>dialog.getByRole('group',{name:'Primary levels'}).getByRole('checkbox',{name,exact:true});
  await expect(preview).toContainText('Draft · 1');
  await expect(preview).toContainText('Published · 2');
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await choose('Teaching groups','5B');
  await expect(preview).toContainText('Draft · 0');
  await expect(preview).toContainText('Published · 1 · P2 TG 5B');
  await choose('Classes','5B');
  await expect(preview).toContainText('Published · 0');
  await groups.fill('');
  await expect(preview).toContainText('Published · 1 · P1');
  await level('P4').check();
  await expect(preview).toContainText('Published · 0');
  await level('P4').uncheck();
  await level('P5').check();
  await choose('Teaching groups','Red');
  await expect(preview).toContainText('Published · 0');
  await groups.fill('');
  await choose('Teaching groups','Blue');
  await choose('Classes','5B');
  await expect(classes).toHaveValue('5B');
  await expect(preview).toContainText('Draft · 1');
  await expect(preview).toContainText('Published · 1 · P1');
  await expect(preview).not.toContainText('Teacher');
  await dialog.getByRole('group',{name:'Periods'}).getByRole('checkbox',{name:'P1',exact:true}).check();
  await dialog.getByLabel('Instructions for relief teachers').fill('Meet in the library');
  await dialog.getByLabel('Apply on future publications').check();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
  await dialog.getByRole('button',{name:'Save directions'}).click();
  await expect(dialog).toHaveCount(0);
  const [save] = await page.evaluate(()=>window.saves);
  expect(Object.keys(save)).toEqual(['customInstructions']);
  expect(save.customInstructions[1]).toMatchObject({
    classes:['5B'],groups:['Blue'],levels:[5],periods:[1],enabled:true,text:'Meet in the library',
  });
});

test('A repeated teaching group shows the wider scope across dates and can be limited to one class',async({page})=>{
  await page.setViewportSize({width:320,height:720});
  await open(page);
  await page.getByRole('button',{name:'Add directions'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('textbox',{name:'Teaching groups'}).fill('Blue');
  const scope=dialog.getByRole('group',{name:'Teaching group scope'});
  await expect(scope).toContainText('4A, 5B, 6C');
  await expect(scope).toContainText('without a class');
  await expect(scope).not.toContainText('4C');
  await expect(scope).not.toContainText('Teacher');
  await dialog.getByLabel('Instructions for relief teachers').fill('Bring folders');
  await dialog.getByLabel('Apply on future publications').check();
  const save=dialog.getByRole('button',{name:'Save directions'});
  await save.click();
  expect(await page.evaluate(()=>window.saves)).toEqual([]);
  await expect(dialog.getByRole('alert')).toContainText('all matching classes');
  await scope.getByLabel('Include all matching classes').check();
  await dialog.getByRole('group',{name:'Periods'}).getByLabel('P1',{exact:true}).check();
  await expect(scope.getByLabel('Include all matching classes')).not.toBeChecked();
  await scope.getByRole('combobox',{name:'Limit to class'}).selectOption('6C');
  await expect(dialog.getByRole('textbox',{name:'Classes'})).toHaveValue('6C');
  await expect(dialog.getByRole('status')).toContainText('Published · 0');
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.saves[0].customInstructions[1])).toMatchObject({
    groups:['Blue'],classes:['6C'],periods:[1],enabled:true,
  });
});

test('A paused group rule needs no confirmation until activation discloses its scope',async({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Add directions'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('textbox',{name:'Teaching groups'}).fill('blue');
  await dialog.getByLabel('Instructions for relief teachers').fill('Bring folders');
  await dialog.getByRole('button',{name:'Save directions'}).click();
  await page.getByRole('button',{name:'Activate',exact:true}).click();
  await expect(dialog).toContainText('all matching classes');
  await expect(dialog).toContainText('4A, 5B, 6C');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(await page.evaluate(()=>window.saves.length)).toBe(1);
});

test('Confirm the broad scope, pause, activate and remove without publishing or notifying teachers',async({page})=>{
  await open(page);
  const click=(root,name)=>root.getByRole('button',{name,exact:true}).last().click();
  const dialog=page.getByRole('dialog');
  await click(page,'Add directions');
  await dialog.getByRole('textbox',{name:'Teaching groups'}).fill('Blue');
  await dialog.getByLabel('Instructions for relief teachers').fill('Meet in the hall');
  await dialog.getByLabel('Apply on future publications').check();
  await dialog.getByLabel('Include all matching classes').check();
  await click(dialog,'Save directions');
  await expect(dialog).toHaveCount(0);
  for (const action of ['Pause','Activate','Remove']) {
    await click(page,action);
    await click(dialog,action);
    await expect(dialog).toHaveCount(0);
  }
  const saved=await page.evaluate(()=>window.saves);
  expect(saved.map(s=>Object.keys(s))).toEqual(Array(4).fill(['customInstructions']));
  expect(saved.map(s=>s.customInstructions[1]?.enabled)).toEqual([true,false,true,undefined]);
  expect(saved[0].customInstructions[1]).toMatchObject({groups:['Blue'],classes:[]});
  expect(saved[3].customInstructions).toEqual([saved[0].customInstructions[0]]);
});

test('Long class and teaching group names fit the editor and activation review on a phone',async({page})=>{
  await page.setViewportSize({width:320,height:650});
  await open(page,'admin',true);
  const dialog=page.getByRole('dialog');
  const fits=()=>dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1);
  await page.getByRole('button',{name:'Add directions'}).click();
  await dialog.getByRole('combobox',{name:'Add from this date · Teaching groups'}).selectOption('A'.repeat(420));
  expect.soft(await fits()).toBe(true);
  await dialog.getByLabel('Instructions for relief teachers').fill('Bring folders');
  await dialog.getByRole('button',{name:'Save directions'}).click();
  await page.getByRole('button',{name:'Activate',exact:true}).click();
  await expect(dialog).toContainText('B'.repeat(105));
  expect(await fits()).toBe(true);
});

test('Editing an earlier rule preserves literal labels and prior scope',async ({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Relief directions'});
  await expect(dialog.getByRole('textbox',{name:'Exact Class / TG labels'})).toHaveValue('4A, 5B · Blue');
  await expect(dialog.getByRole('textbox',{name:'Teaching groups'})).toHaveCount(0);
  await expect(dialog.getByRole('status')).toContainText('Draft · 1');
  await expect(dialog.getByRole('status')).toContainText('Published · 0');
  await dialog.getByLabel('Instructions for relief teachers').fill('Changed instruction');
  await dialog.getByRole('button',{name:'Save directions'}).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.saves)).toEqual([{customInstructions:[
    {id:'old',text:'Changed instruction',enabled:true,periods:[],levels:[],classes:['4A, 5B · Blue']},
  ]}]);
});

test('An ordinary teacher following an admin link sees no direction controls',async ({page})=>{
  await open(page,'user');
  await expect(page.getByRole('button',{name:'Report Absence',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/Custom Notifications|Add directions/})).toHaveCount(0);
});
