import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

async function open(page, role = 'admin') {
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
  await page.evaluate(async role => {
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
    window.saves = [];
    const ctx = {
      user:{role,email:'example@gsps.edu.sg'},
      data:role==='admin' ? {days:{[date]:day},published:{[date]:rows},customInstructions:[exact]} : {},
      status(){},
      async save(data){ window.saves.push(structuredClone(data)); Object.assign(ctx.data,data); },
    };
    mount(document.querySelector('main'),ctx);
  },role);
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
