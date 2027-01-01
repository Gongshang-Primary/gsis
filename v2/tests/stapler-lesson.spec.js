import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {Suite} from '../server/suite.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';

const first={id:'first',className:'4A/4B · Blue, Red',subject:'Art',venue:'Hall',teachers:['A'],periods:'1'};
const parked={id:'pit',className:'5B',groupOnly:true,subject:'Music',venue:'Room',teachers:['B'],pit:true,periods:''};
const marker={id:'break',className:'4C',subject:'Recess',teachers:[],recess:true,periods:'2'};
const rows=[first,parked,marker];

async function fixture(page) {
  await page.setViewportSize({width:360,height:760});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://planner.test' || route.request().method()!=='GET') {
      errors.push('Unexpected request');
      return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'+
        '<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (pathname==='/favicon.ico') return route.fulfill({status:204});
    if (!/^\/[\w.-]+\.(css|js)$/.test(pathname)) return route.abort();
    const body=await readFile(new URL('../public'+pathname,import.meta.url));
    return route.fulfill({body,contentType:pathname.endsWith('.js')?'text/javascript':'text/css'});
  });
  await page.goto('https://planner.test/');
  return errors;
}

async function open(page,index=-1,options={}) {
  const errors=await fixture(page);
  await page.evaluate(async({rows,index,options})=>{
    const {editLesson}=await import('./roster-stapler.js');
    const {modal}=await import('./ui.js');
    window.original=rows;
    window.changes=[];
    const update=(next,added=[])=>{
      window.added=added;
      return window.changes.push(next);
    };
    editLesson(modal,rows,new Map([['A','Ada'],['B','Bea']]),rows[index],update,['4D','4E'],options);
  },{rows,index,options});
  const d=page.getByRole('dialog');
  const field=label=>d.getByLabel(label,{exact:true});
  const click=name=>d.getByRole('button',{name,exact:true}).click();
  const toggle=name=>d.getByRole('checkbox',{name,exact:true});
  const submit=async(added=[])=>{
    await click('Update draft');
    await expect(d).toHaveCount(0);
    expect(errors).toEqual([]);
    const {original,changes}=await page.evaluate(()=>({original:window.original,changes:window.changes}));
    expect(original).toEqual(rows);
    expect(await page.evaluate(()=>window.added)).toEqual(added);
    expect(changes).toHaveLength(1);
    return changes[0];
  };
  return {d,field,click,toggle,submit};
}

test('Phone lesson editor searches labels and classes, adds custom names and preserves a team',async({page})=>{
  const {d,field,toggle,submit}=await open(page,0,{venues:[{name:'Lab'}],subjects:['PE']});
  const choices=label=>field(label).evaluate(input=>Array.from(input.list.options,x=>x.value));
  expect(await choices('Subject')).toEqual(['Art','Music','PE']);
  expect(await choices('Venue')).toEqual(['Hall','Lab','Room']);
  expect(await choices('Group')).toEqual(['5B','Blue, Red']);
  await expect(field('Class / TG')).toHaveValue(first.className);
  await expect(field('Group')).toHaveValue('Blue, Red');
  await field('Add teacher').selectOption('B');
  await field('Subject').fill('Drama');
  await field('Venue').fill('Stage');
  await field('Group').fill('Green');
  await d.locator('summary').click();
  expect(await d.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await expect(toggle('4A')).toBeChecked();
  await expect(toggle('4B')).toBeChecked();
  await expect(toggle('5B')).toHaveCount(0);
  await field('Find a class').fill('４b');
  await expect(toggle('4A')).toBeHidden();
  await toggle('4B').uncheck();
  await field('Find a class').fill('');
  await expect(toggle('4A')).toBeChecked();
  await toggle('4D').check();
  await field('Custom class').fill('Ｐ４Ｄ');
  await field('Custom class').press('Enter');
  await field('Custom class').fill('Choir');
  await field('Custom class').press('Enter');
  await expect(toggle('Choir')).toBeChecked();
  await expect(field('Class / TG')).toHaveValue('4A, 4D, Choir · Green');
  const changed=await submit();
  expect(changed[0]).toEqual({...first,className:'4A, 4D, Choir · Green',
    subject:'Drama',venue:'Stage',teachers:['A','B'],suspended:false});
  expect(changed.slice(1)).toEqual(rows.slice(1));
});

test('Teaching group with no class stays separate when the last class is unchecked and copied into the Pit',async({page})=>{
  const {d,field,toggle,submit}=await open(page);
  await field('Add teacher').selectOption('B');
  await field('Group').fill('5B');
  await expect(toggle('Teaching group only, no class')).toBeChecked();
  await d.locator('summary').click();
  await expect(toggle('5B')).toHaveCount(0);
  await toggle('4A').check();
  await expect(field('Class / TG')).toHaveValue('4A · 5B');
  await expect(toggle('Teaching group only, no class')).not.toBeChecked();
  await toggle('4A').uncheck();
  await expect(toggle('Teaching group only, no class')).toBeChecked();
  await field('Placement').selectOption('pit');
  await field('Copies in Card Pit').fill('2');
  const changed=await submit();
  expect(changed).toHaveLength(rows.length+2);
  for (const card of changed.slice(-2))
    expect(card).toMatchObject({pit:true,className:'5B',groupOnly:true,subject:'',teachers:['B'],periods:''});
  expect(changed.at(-1).id).not.toBe(changed.at(-2).id);
});

test('Pasted Class / TG updates the picker. Invalid or conflicting changes leave the draft intact',async({page})=>{
  const {d,field,toggle,click,submit}=await open(page);
  const error=d.getByRole('alert');
  await field('Periods').fill('1');
  await field('Class / TG').fill('4A,4B · Violet');
  await d.locator('summary').click();
  await expect(toggle('4B')).toBeChecked();
  await expect(field('Group')).toHaveValue('Violet');
  await click('Update draft');
  await expect(error).toContainText('Choose a teacher');
  await field('Add teacher').selectOption('A');
  await click('Update draft');
  await expect(error).toContainText('already has Art');
  await field('Periods').fill('2');
  await field('Class / TG').fill('4A, 4a');
  await click('Update draft');
  await expect(error).toContainText('distinct classes');
  await field('Class / TG').fill('4A, 4B · Red');
  await field('Custom class').fill('4C/4D');
  await click('Update draft');
  await expect(error).toContainText('one class');
  await field('Custom class').fill('4C');
  await click('Update draft');
  await expect(error).toContainText('recess');
  expect(await page.evaluate(()=>window.changes)).toEqual([]);
  await field('Periods').fill('3');
  const changed=await submit();
  expect(changed.at(-1)).toMatchObject({periods:'3',className:'4A, 4B, 4C · Red'});
});

test('A short plan uses explicit end times and rejects periods outside its own range for placed and parked cards',async({page})=>{
  const {d,field,click,submit}=await open(page,0,{starts:['07:30','08:00','08:40'],
    ends:['07:55','08:35','08:57'],endOfDayMinutes:550});
  await expect(d).toContainText('P1 08:00 to 08:35');
  await field('Periods').fill('3');
  for (const placement of ['place','pit']) {
    await field('Placement').selectOption(placement);
    await click('Update draft');
    await expect(d.getByRole('alert')).toContainText('0 to 2');
  }
  await field('Periods').fill('0,2');
  await expect(d).toContainText('P0 07:30 to 07:55 · P2 08:40 to 08:57');
  const changed=await submit();
  expect(changed[0]).toMatchObject({...first,pit:true,periods:'0,2'});
});

test('A standalone lesson may fill slots after P16 when custom times cover those slots',async({page})=>{
  const times=offset=>Array.from({length:40},(_,p)=>new Date((420+15*p+offset)*60000).toISOString().slice(11,16));
  const {d,field,submit}=await open(page,-1,{starts:times(0),ends:times(12),endOfDayMinutes:1020});
  await field('Add teacher').selectOption('B');
  await field('Class / TG').fill('4A');
  await field('Periods').fill('18,39');
  await expect(d).toContainText('P39 16:45 to 16:57');
  await field('Placement').selectOption('fill');
  const changed=await submit();
  expect(changed.slice(rows.length).map(row=>row.periods)).toEqual(['18','39']);
});

test('A manager registers only selected new names after checking aliases, empty forms and removed selections',async({page})=>{
  const {d,field,toggle,click,submit}=await open(page,0,{canConfigure:true});
  await d.locator('summary').click();
  for (const value of ['P4A','4D','Choir','chOIR','Removed']) {
    await field('Custom class').fill(value);
    await click('Add custom class');
  }
  await toggle('Removed').uncheck();
  await field('Custom class').fill('Band');
  const changed=await submit(['Choir','Band']);
  expect(changed[0].className).toEqual('4A, 4B, 4D, Choir, Band · Blue, Red');
});

test('A pasted group does not create a class. Manual labels do not create manager records',async({page})=>{
  const {d,field,toggle,click,submit}=await open(page,-1,{canConfigure:true});
  await field('Class / TG').fill('Drama');
  await toggle('Teaching group only, no class').check();
  await d.locator('summary').click();
  await expect(field('Group')).toHaveValue('Drama');
  await expect(toggle('Drama')).toHaveCount(0);
  await toggle('Teaching group only, no class').uncheck();
  await expect(toggle('Drama')).toBeChecked();
  await field('Add teacher').selectOption('B');
  await field('Periods').fill('6');
  await field('Class / TG').fill('4A / P4A · Red');
  await click('Update draft');
  await expect(d.getByRole('alert')).toContainText('each class once');
  await field('Class / TG').fill('Orchestra · Red');
  const changed=await submit();
  expect(changed.at(-1)).toMatchObject({className:'Orchestra · Red',teachers:['B']});
  expect(changed.at(-1)).not.toHaveProperty('groupOnly');
});

test('Manager preview, undo and save keep a new plan class beside existing forms without editing the school day',async({page})=>{
  const errors=await fixture(page);
  const db=new DatabaseSync(':memory:');
  try {
    const sql={exec(query,...args) {
      const rows=db.prepare(query).all(...args);
      rows.toArray=()=>rows.slice();
      return rows;
    }};
    const date='2099-01-05',user={role:'admin',email:'admin@gsps.edu.sg'};
    const suite=new Suite(sql,{ADMIN_EMAILS:user.email+',other@gsps.edu.sg'});
    db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
      subjects:[{id:'Drama',name:'Drama'}],venues:[{name:'Green Room',private:'private metadata'}],
    }));
    const day=emptyDay(date);
    day.staff=['Ada','Bea'].map(name=>({name,id:name,group:'EO',available:'0-16',quota:'5'}));
    day.lessons=[{id:'base',teachers:['Ada'],className:'4A',subject:'Math',periods:'0',venue:'Room'}];
    day.formClasses=['4A','4B'].map(name=>({name,level:4}));
    writeRoster(sql,{days:{[date]:day},runs:[],published:{}});
    const request=body=>suite.run('roster','stapler',user,{...body,date,expectedActor:user.email});
    const read=()=>request({action:'read'});
    await page.exposeFunction('staplerRequest',request);
    await page.evaluate(async({date,user})=>{
      const {sharedStapler}=await import('./roster-stapler.js');
      sharedStapler({tools:document.querySelector('main div')},
        {user,revision:0,stapler:window.staplerRequest,status(){}},date,()=>{});
    },{date,user});
    const d=page.getByRole('dialog');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await click('Copy these lessons once');
    const start=page.getByRole('dialog',{name:'Start from working day'});
    await start.getByLabel('After starting').selectOption('management');
    await start.getByRole('button',{name:'Start from working day'}).click();
    await page.getByText('Edit cards',{exact:true}).click();
    await click('Add lesson');
    const choices=label=>d.getByLabel(label,{exact:true}).evaluate(input=>Array.from(input.list.options,x=>x.value));
    expect(await choices('Subject')).toContain('Drama');
    expect(await choices('Venue')).toContain('Green Room');
    await d.getByLabel('Add teacher').selectOption({label:'Bea'});
    await d.getByLabel('Subject').fill('Music');
    await d.getByLabel('Periods',{exact:true}).fill('2');
    await d.locator('summary').click();
    await d.getByRole('checkbox',{name:'4B',exact:true}).check();
    await d.getByLabel('Custom class').fill('Choir');
    await click('Add custom class');
    await d.getByLabel('Group',{exact:true}).fill('Red');
    await click('Update draft');
    await expect(d).toHaveCount(0);
    await click('Undo');
    await expect(page.locator('main')).not.toContainText('Choir');
    await click('Redo');
    await click('Preview draft');
    await expect(page.getByRole('button',{name:'Save draft'})).toBeEnabled();
    expect(read().customClasses || []).toEqual([]);
    await click('Save draft');
    await expect(page.locator('main')).toContainText('Saved draft');
    const saved=read();
    expect(saved.customClasses).toEqual(['Choir']);
    expect(saved.emptyClasses).toContain('4B');
    expect(saved.lessons.at(-1)).toMatchObject({className:'4B, Choir · Red',subject:'Music',periods:'2'});
    expect(readRoster(sql).days[date]).toEqual(day);
    expect(errors).toEqual([]);
  } finally {db.close();}
});

test('Switching an existing lesson to group only and back restores classes while keeping typed group changes',async({page})=>{
  const {d,field,toggle,submit}=await open(page,0);
  const only=toggle('Teaching group only, no class');
  await only.check();
  await expect(field('Group')).toHaveValue('Blue, Red');
  await expect(field('Class / TG')).toHaveValue('Blue, Red');
  await field('Group').fill('Team');
  await only.uncheck();
  await expect(field('Class / TG')).toHaveValue('4A/4B · Team');
  await d.locator('summary').click();
  await expect(toggle('4A')).toBeChecked();
  await expect(toggle('4B')).toBeChecked();
  await only.check();
  await field('Class / TG').fill('Mixed');
  await expect(field('Group')).toHaveValue('Mixed');
  const changed=await submit();
  expect(changed[0]).toMatchObject({className:'Mixed',groupOnly:true});
});

test('An overlong paste is refused as a whole and a 500 character lesson stays complete',async({page})=>{
  const {field,d,submit}=await open(page,0);
  for (const [name,letter] of [['Subject','课'],['Venue','V'],['Group','G']]) {
    const input=field(name);
    await input.fill(letter.repeat(500));
    const accepted=await input.evaluate(node=>{
      node.setSelectionRange(490,500);
      const clipboardData=new DataTransfer();
      clipboardData.setData('text/plain','12345678901');
      return node.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true,bubbles:true}));
    });
    expect(accepted).toBe(false);
    await expect(d).toContainText(name+' accepts up to 500 characters');
    await expect(input).toHaveValue(letter.repeat(500));
    await input.fill(letter.repeat(500));
  }
  const [row]=await submit();
  expect(row).toMatchObject({subject:'课'.repeat(500),venue:'V'.repeat(500),className:'4A/4B · '+'G'.repeat(500)});
});

test('Bulk dialog rejects whole overlong pastes and converts a namesake TG without requiring another change',async({page})=>{
  const errors=await fixture(page);
  await page.evaluate(async()=>{
    const {bulkCards}=await import('./roster-stapler-cards.js');
    const {modal}=await import('./ui.js');
    const rows=[{id:'one',className:'4A',groupOnly:true,teachers:['T'],periods:'2',subject:'Art',venue:'Hall'}];
    window.changes=[];
    bulkCards(modal,rows,new Map([['T','One']]),next=>window.changes.push(next),['4A']);
  });
  const d=page.getByRole('dialog');
  const field=name=>d.getByLabel(name,{exact:true});
  await field('Teacher').selectOption('T');
  await field('Period').selectOption('2');
  await field('Action').selectOption('update');
  for (const label of ['New Subject','New Venue','New group']) {
    const input=field(label);
    await input.fill('课'.repeat(500));
    expect(await input.evaluate(node=>{
      node.setSelectionRange(490,500);
      const clipboardData=new DataTransfer();
      clipboardData.setData('text/plain','12345678901');
      return node.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true,bubbles:true}));
    })).toBe(false);
    await expect(d.getByRole('alert')).toContainText(label+' accepts up to 500 characters');
    await expect(input).toHaveValue('课'.repeat(500));
    await input.fill('');
  }
  await field('New Class / TG').fill('4A');
  await field('Clear group').check();
  await expect(d.getByRole('status')).toContainText('1 changed');
  await d.getByRole('button',{name:'Update draft'}).click();
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(()=>window.changes)).toEqual([
    [{id:'one',className:'4A',teachers:['T'],periods:'2',subject:'Art',venue:'Hall'}]
  ]);
  expect(errors).toEqual([]);
});

test('Class period dialog does not fill a row vacated during replacement',async({page})=>{
  const errors=await fixture(page);
  await page.evaluate(async()=>{
    const {editRange}=await import('./stapler-range.js');
    const {modal}=await import('./ui.js');
    const rows=[{id:'one',className:'4A',teachers:['A'],periods:'2',subject:'Art',venue:'Hall'}];
    window.changes=[];
    editRange(modal,rows,new Map([['A','One'],['B','Two']]),['4A','4B'],next=>window.changes.push(next),
      17,{axis:'class',period:2});
  });
  const d=page.getByRole('dialog');
  await d.getByLabel('Replace classes on all selected lessons').fill('4B');
  const create=d.getByLabel('Also fill empty periods');
  await create.check();
  await d.locator('select[aria-label="Teacher for new cards"]').selectOption('B');
  await expect(d.getByRole('status')).toContainText('Class already covered at P2');
  const apply=d.getByRole('button',{name:'Apply to periods'});
  await apply.click();
  await expect(d.getByRole('alert')).toContainText('No changes applied.');
  expect(await page.evaluate(()=>window.changes)).toEqual([]);
  await create.uncheck();
  await apply.click();
  await expect(d).toHaveCount(0);
  expect(await page.evaluate(()=>window.changes)).toEqual([
    [{id:'one',className:'4B',teachers:['A'],periods:'2',subject:'Art',venue:'Hall'}]
  ]);
  expect(errors).toEqual([]);
});
