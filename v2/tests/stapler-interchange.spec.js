import legacy from '../../shared/roster-stapler.js';
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { nativePlan, restorePlan } from '../public/roster-stapler-native.js';
import { classicPlan } from '../public/roster-stapler-classic.js';

const context={date:'2027-01-04',staff:['One','Two','Three'].map((name,i)=>({id:'p'+i,name})),
  starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00')),
  lessons:[{id:'m',periods:'1-2',subject:'Math',className:'4A',venue:'Hall',teachers:['p0'],suspended:false}]};

async function open(page,file,options=context) {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://local.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main><output></output>'});
    if (!/^\/[\w.-]+\.js$/.test(url.pathname)) return route.abort();
    return readFile(new URL('../public'+url.pathname,import.meta.url))
      .then(body=>route.fulfill({contentType:'text/javascript',body}));
  });
  await page.goto('https://local.test/');
  await page.evaluate(async options=>{
    const {interchange}=await import('/roster-stapler-interchange.js'), {modal}=await import('/ui.js');
    const host=document.querySelector('main'), output=document.querySelector('output');
    interchange(host,{...options,dialog:modal,editing:true,isCurrent:()=>!host.dataset.stale,
      edit:(rows,setup)=>{
        if (setup) output.dataset.setup=JSON.stringify(setup);
        output.textContent=JSON.stringify(rows);
        return true;
      }});
  },options);
  await page.getByRole('button',{name:'Import JSON'}).click();
  await page.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
}

for (const pit of [false,true]) test('Import shows changed reset periods even when the recess position is unchanged · '+pit,async({page})=>{
  const recess={id:'r',recess:true,periods:'6',defaultPeriods:'5',subject:'Recess',
    className:'4A',venue:'',teachers:[],suspended:false,...(pit?{pit:true}:{})};
  const current={...context,lessons:[...context.lessons,recess],canConfigure:true};
  const file=nativePlan({...current,lessons:[...context.lessons,{...recess,defaultPeriods:'7'}]});
  await open(page,file,current);
  await expect(page.getByText('4A · Reset recesses · P5 → P7',{exact:true})).toBeVisible();
  await page.getByText('Review incoming lessons').click();
  const row=page.locator('ol li').filter({hasText:'Recess'});
  await expect(row).toContainText('Reset to P7');
  if (pit) await expect(row).toContainText('Card Pit');
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(page.locator('output')).toBeEmpty();
});

test('Import distinguishes a lost displaced lesson link from changed file identifiers',async({page})=>{
  const cover={...context.lessons[0],periods:'1',teachers:['p1'],coverFor:['p0'],
    coverRefs:[{period:1,displaced:'pit'}]};
  const parked={...context.lessons[0],id:'pit',periods:'1',subject:'Art',className:'4B',teachers:['p1'],pit:true};
  const current={...context,lessons:[cover,parked],canConfigure:true};
  const file=ref=>nativePlan({...current,lessons:[{...cover,id:'next',
    coverRefs:ref?[{period:1,displaced:'renumbered'}]:undefined},{...parked,id:'renumbered'}]});
  await open(page,file(true),current);
  await expect(page.getByText('Review incoming lessons')).toBeVisible();
  await expect(page.getByText('Relief links and recess defaults')).toHaveCount(0);
  await page.getByLabel('Recovery JSON').setInputFiles({name:'unlinked.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(file(false)))});
  await expect(page.getByText('Relief links and recess defaults')).toBeVisible();
  const warning=page.getByText(/Removed link · Two covering One/);
  await expect(warning).toContainText('P1');
  await expect(warning).toContainText('Math · 4A');
  await expect(warning).toContainText('Card Pit · Art · 4B');
  await expect(page.getByText(/without its link stays in Card Pit/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('renumbered');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const rows=JSON.parse(await page.locator('output').textContent());
  expect(rows.find(r=>r.coverFor).coverRefs).toBeUndefined();
  expect(rows.find(r=>r.subject==='Art').pit).toBe(true);
});

test('Import describes a new link to the original period without exposing file keys',async({page})=>{
  const original={...context.lessons[0],id:'private_key',periods:'1'};
  const cover={...original,id:'cover',periods:'4',teachers:['p1'],coverFor:['p0']};
  const current={...context,lessons:[original,cover],canConfigure:true};
  const linked={...cover,coverRefs:[{period:1,original:original.id}]};
  await open(page,nativePlan({...current,lessons:[original,linked]}),current);
  const addition=page.getByText(/New link · Two covering One/);
  await expect(addition).toContainText('P4 · Math · 4A');
  await expect(addition).toContainText('Original lesson · Math · 4A · Hall · P1');
  await expect(page.locator('body')).not.toContainText('private_key');
  await expect(page.getByRole('button',{name:'Replace draft'})).toBeDisabled();
});

test('Review relief locally, invalidate previous consent and reassign one period',async({page})=>{
  const file=classicPlan(context);
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private medical text',assignments:{1:'Two'}}];
  await open(page,file);
  const replace=page.getByRole('button',{name:'Replace draft'});
  const agree=page.getByRole('checkbox');
  await expect(page.getByText('Review existing relief',{exact:true})).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Private medical text');
  await expect(replace).toBeDisabled();
  const decision=page.getByRole('combobox').first();
  await decision.selectOption({label:'Remove cover and keep the original lesson'});
  await agree.check();
  await decision.selectOption({label:'Reassign'});
  await expect(agree).not.toBeChecked();
  await expect(replace).toBeDisabled();
  await page.getByRole('combobox').nth(1).selectOption({label:'Three'});
  await agree.check();
  await replace.click();
  const lessons=JSON.parse(await page.locator('output').textContent());
  expect(lessons.find(r=>r.periods==='1').teachers).toEqual(['p2']);
  expect(lessons.find(r=>r.periods==='1').coverFor).toEqual(['p0']);
  expect(lessons.find(r=>r.periods==='2').teachers).toEqual(['p0']);
});

test('Changed groups cannot replace the draft before separate card review',async({page})=>{
  const file=nativePlan(context);
  file.tiles[0].period=6;
  await open(page,file);
  const replace=page.getByRole('button',{name:'Replace draft'});
  await expect(replace).toBeDisabled();
  await page.getByRole('button',{name:'Review as separate cards'}).click();
  await page.getByRole('checkbox').check();
  await replace.click();
  expect(JSON.parse(await page.locator('output').textContent()).map(row=>row.periods)).toEqual(['6','2']);
});

test('Reassigned native cover preserves the original teacher and warns on export to Classic',async({page})=>{
  const {starts,date,staff}=context;
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({name,id:staffId})=>({name,staffId,cells:periods.map(()=>['','','',''])}));
  const base=legacy.create({date,id:'base',periods,teachers,formClasses:[],recesses:[]});
  const file=classicPlan(context);
  delete file.v2Groups;
  file.stateType='relief';
  file.reliefAbsences=[{teacher:'One',periods:[1],reason:'Private medical text',assignments:{1:'Two'}}];
  const plan=legacy.importLegacy(base,file,{people:staff});
  const tileId=plan.tiles.find(t=>t.importedRelief).id;
  const moved=legacy.apply(plan,{type:'edit',tileId,patch:{teacherId:'p2'}});
  const linked={...context,canConfigure:true,lessons:[{...context.lessons[0],teachers:['p2'],coverFor:['p0']}]};
  await open(page,moved,linked);
  await expect(page.getByText('Already converted · Cover · Three')).toBeVisible();
  await page.getByRole('combobox').selectOption({label:'Convert cover to a lesson for Three'});
  await page.getByText('Review incoming lessons').click();
  await expect(page.getByText(/Original team · One/)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Private medical text');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const lessons=JSON.parse(await page.locator('output').textContent());
  expect(lessons.find(r=>r.periods==='1')).toMatchObject({teachers:['p2'],coverFor:['p0']});
  await page.getByRole('button',{name:'Export Classic 4.3 JSON'}).click();
  await expect(page.getByText(/Classic drops original teacher links/)).toBeVisible();
});

test('Sponsored editors cannot import new custom classes',async({page})=>{
  await open(page,nativePlan({...context,customClasses:['Band']}));
  await expect(page.getByRole('alert')).toContainText('Only a plan manager');
  await expect(page.getByRole('button',{name:'Replace draft'})).toBeDisabled();
  await expect(page.locator('output')).toBeEmpty();
});

test('Importing just empty classes keeps current lessons',async({page})=>{
  await open(page,nativePlan({...context,lessons:[],customClasses:['Band']}),{...context,canConfigure:true});
  await expect(page.getByText(/only class names/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  expect(JSON.parse(await page.locator('output').textContent())).toEqual(context.lessons);
});

test('A regular class cannot silently become a custom class during import',async({page})=>{
  await open(page,nativePlan(context),{...context,customClasses:['4A'],canConfigure:true});
  await expect(page.getByRole('alert')).toContainText('regular class');
  await expect(page.getByRole('button',{name:'Replace draft'})).toBeDisabled();
});

test('Review displaced periods and missing staff before a partial day can replace the draft',async({page})=>{
  const file=nativePlan({...context,staff:context.staff.slice(0,1)});
  await open(page,file,{...context,lessons:[...context.lessons,
    {id:'extra',teachers:['p1'],className:'5B',subject:'Art',venue:'Studio',periods:'0,3'}]});
  await expect(page.getByText(/No matching teacher entry in this file for Two/)).toBeVisible();
  await expect(page.getByText('P0, P3 · Two · Art · 5B · Studio')).toBeVisible();
  await expect(page.getByRole('button',{name:'Replace draft'})).toBeDisabled();
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(page.locator('output')).toBeEmpty();
});

test('Group suspension can download V2 recovery and warns before Classic export',async({page})=>{
  const className='4A,4B · Blue';
  const lessons=[{...context.lessons[0],className,pit:true},
    {id:'mat',className,mat:'class',subject:'Assembly',venue:'',periods:'1-2',teachers:[],suspended:true}];
  await open(page,nativePlan(context),{...context,lessons});
  await page.getByRole('button',{name:'Cancel'}).click();
  await page.getByRole('button',{name:'Download recovery JSON'}).click();
  await expect(page.getByText(/Only V2 restores group/)).toBeVisible();
  const event=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download JSON'}).click();
  const saved=JSON.parse(await readFile(await (await event).path(),'utf8'));
  expect(restorePlan(saved,context).lessons).toEqual(lessons);
  await page.getByRole('button',{name:'Export Classic 4.3 JSON'}).click();
  await expect(page.getByText(/Classic cannot retain suspension markers/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Download Classic JSON'})).toHaveCount(0);
});

function recovery({changedTime=true,active=true}={}) {
  const name='Extra',staff=[...context.staff,{id:'private_teacher',name}];
  const starts=changedTime ? context.starts.map(t=>t.replace(/0$/,'5')) : context.starts;
  const card={...context.lessons[0],teachers:[active?'private_teacher':'p0']};
  const plan=nativePlan({...context,staff,starts,lessons:[card],customClasses:['Band']});
  return {schema:2,plan:{...plan,status:'confirmed',notes:'Private notes',approver:'Private identity'},
    pendingOperations:[{action:'confirm'}],absences:[{reason:'Private absence'}]};
}

test('Manager chooses compatible setup explicitly and reviews the changed time and new staff',async({page})=>{
  await open(page,recovery(),{...context,canConfigure:true});
  const scope=page.getByLabel('Import scope'), agree=page.getByRole('checkbox');
  await expect(page.getByText('Review native setup')).toBeVisible();
  await expect(page.getByText('Extra',{exact:true})).toBeVisible();
  await expect(page.getByText('Band',{exact:true})).toBeVisible();
  await page.getByText('Period changes · 17').click();
  await expect(page.getByText(/P0 07:00 to 07:30 → 07:05 to 07:35/)).toBeVisible();
  await expect(agree).toBeDisabled();
  await scope.selectOption('lessons');
  await expect(page.getByRole('alert')).toContainText('period times differ');
  await expect(agree).toBeDisabled();
  await scope.selectOption('setup');
  await expect(page.getByRole('alert')).toBeEmpty();
  await expect(page.locator('body')).not.toContainText('Private');
  await agree.check();
  await scope.selectOption('lessons');
  await expect(agree).not.toBeChecked();
  await expect(agree).toBeDisabled();
  await scope.selectOption('setup');
  await agree.check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const output=page.locator('output'), setup=JSON.parse(await output.getAttribute('data-setup'));
  expect(Object.keys(setup).sort()).toEqual(['customClasses','emptyClasses','endOfDayMinutes','ends','guests','starts']);
  expect(setup.customClasses).toEqual(['Band']);
  expect(setup.starts[0]).toBe('07:05');
  expect(setup.ends).toEqual([...setup.starts.slice(1),'15:35']);
  expect(setup.endOfDayMinutes).toBe(935);
  expect(setup.guests).toEqual([{id:expect.stringMatching(/^guest_[\da-f-]{36}$/),name:'Extra'}]);
  expect(JSON.parse(await output.textContent())[0].teachers).toEqual([setup.guests[0].id]);
  expect(await output.innerHTML()).not.toMatch(/private|confirm|absence/i);
});

test('Lessons with current staff leave an unused teacher in the file and retain earlier pending setup',async({page})=>{
  const classImport={customClasses:['Music'],emptyClasses:['4C'],guests:[{id:'p2',name:'Three'}]};
  await open(page,recovery({changedTime:false,active:false}),{...context,canConfigure:true,...classImport,classImport});
  await page.getByLabel('Import scope').selectOption('lessons');
  await expect(page.getByText(/unmatched teachers without cards/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const output=page.locator('output');
  expect(JSON.parse(await output.getAttribute('data-setup'))).toEqual({...classImport,customClasses:['Music','Band']});
  expect(JSON.parse(await output.textContent())).toEqual(context.lessons);
});

test('A newer revision or cancelled setup review cannot replace a draft',async({page})=>{
  await open(page,recovery(),{...context,canConfigure:true});
  await page.getByLabel('Import scope').selectOption('setup');
  await page.getByRole('checkbox').check();
  await page.locator('main').evaluate(host=>host.dataset.stale='1');
  await page.getByRole('button',{name:'Replace draft'}).click();
  await expect(page.getByRole('alert')).toContainText('no longer current');
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(page.locator('output')).toBeEmpty();
  await expect(page.locator('output')).not.toHaveAttribute('data-setup');
});

test('A sponsored editor cannot import missing staff and a parked recess is named for review',async({page})=>{
  const file=recovery({changedTime:false});
  await open(page,file);
  await expect(page.getByLabel('Import scope')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('No unique current match for Extra');
  await expect(page.getByRole('checkbox')).toBeDisabled();
  const recess={id:'break',recess:true,className:'4A',subject:'Recess',venue:'',teachers:[],periods:'3',defaultPeriods:'3',suspended:false};
  const plan=nativePlan({...context,lessons:[...context.lessons,recess]});
  const parked=legacy.apply(plan,{type:'pit',tileId:plan.tiles.find(t=>t.kind==='recess').id});
  await page.getByLabel('Recovery JSON').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(parked))});
  await expect(page.getByText(/Recess stays in Card Pit for 4A/)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const rows=JSON.parse(await page.locator('output').textContent());
  expect(rows.find(row=>row.recess)).toEqual({...recess,pit:true});
});

test('Stored form levels from native JSON are reviewed with custom names before replacing the draft',async({page})=>{
  const {starts,date,staff}=context;
  const periods=starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({name,id:staffId})=>({name,staffId,cells:periods.map(()=>['','','',''])}));
  teachers[0].cells[1]=['Math','4A','Hall',''];
  const formLevels=['4A','Orchid'].map(name=>({name,level:4}));
  const source=legacy.create({id:'legacy',date,periods,teachers,endOfDayMinutes:930,
    formClasses:formLevels.map(f=>({...f,id:f.name,traditional:true})),recesses:[{level:4,startMinutes:540,endMinutes:600}]});
  await open(page,source,{...context,canConfigure:true,customClasses:['4 Dance']});
  await expect(page.getByText(/Planning form levels/)).toContainText('4A (P4), Orchid (P4)');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Replace draft'}).click();
  const setup=JSON.parse(await page.locator('output').getAttribute('data-setup'));
  expect(setup.formLevels).toEqual(formLevels);
  expect(setup.customClasses).toEqual(['4 Dance']);
  expect(setup.emptyClasses).toEqual(['4A','Orchid']);
  expect(JSON.parse(await page.locator('output').textContent()).filter(r=>r.recess)).toHaveLength(2);
});
